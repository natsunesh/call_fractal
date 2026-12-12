import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { EventEmitter } from "node:events";
import express from "express";
import QRCode from "qrcode";
import { SettingsStore, THEMES, sanitizeCode, sanitizeHosts, sanitizePeerKey } from "./settings.js";
import { MessageStore, sanitizeMessage } from "./store.js";
import { createLogger } from "./logger.js";
import {
  DISCOVERY_PORT,
  discoverPeers,
  fetchJson,
  lanInterfaces,
  lanUrls,
  pingHost,
  startDiscoveryResponder,
} from "./network.js";
import {
  normalizeHostUrl,
  normalizeIp,
  safeEqual,
  safeText,
  clampInt,
} from "./util.js";

const IMPORTANCE = new Set(["normal", "important", "urgent"]);
const MAX_TEXT = 500;
const MAX_FROM = 40;
const RATE_WINDOW = 60_000;
const RATE_LIMIT = 30;

function listenOnce(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.off("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve(server.address().port);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(port, host);
  });
}

async function listenWithFallback(server, startPort, host, attempts = 12) {
  if (startPort === 0) return listenOnce(server, 0, host);
  let lastError = null;
  for (let offset = 0; offset < attempts; offset += 1) {
    const port = startPort + offset;
    if (port > 65535) break;
    try {
      return await listenOnce(server, port, host);
    } catch (error) {
      lastError = error;
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  throw lastError || new Error(`Не удалось занять порт ${startPort}`);
}

function placeholderHtml() {
  return `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Звоните фракталу</title>
  <body style="font-family:Segoe UI,sans-serif;background:#0a1118;color:#d9f7ea;display:grid;place-items:center;min-height:100vh;margin:0">
  <div style="max-width:520px;padding:32px;border:1px solid #1e3a2e;border-radius:16px;background:#0d1720">
  <h1 style="margin:0 0 12px">Интерфейс ещё не собран</h1>
  <p style="color:#89a99b;line-height:1.6">Выполните <code style="background:#13241c;padding:2px 6px;border-radius:6px">npm run build</code> и перезапустите приложение.</p>
  </div></body></html>`;
}

export async function startServers(options = {}) {
  const dataDir = path.resolve(options.dataDir || "./data");
  const distDir = path.resolve(options.distDir || "./dist");
  const version = options.version || "0.0.0";
  const isDev = Boolean(options.isDev);
  const onRestart = options.onRestart || null;
  const onFirewall = options.onFirewall || null;
  const onOpenPath = options.onOpenPath || null;

  fs.mkdirSync(dataDir, { recursive: true });
  const logger = createLogger(path.join(dataDir, "app.log"));
  const settingsStore = new SettingsStore(dataDir);
  let settings = settingsStore.data;
  const store = new MessageStore(dataDir, logger);
  const events = new EventEmitter();
  events.setMaxListeners(50);
  const online = new Map();
  const startedAt = Date.now();
  const rateBuckets = new Map();

  let publicPort = 0;
  let adminPort = 0;
  let urls = [];
  let selfUrl = "";

  // ── вспомогательные функции ────────────────────────────────────────────────

  function selfOrigins() {
    return new Set(urls);
  }

  function peerHosts() {
    const origins = selfOrigins();
    const seen = new Set();
    return settings.hosts.filter((host) => {
      if (!host?.url || origins.has(host.url) || seen.has(host.url)) return false;
      seen.add(host.url);
      return true;
    });
  }

  function publicHosts() {
    const list = urls.map((url) => ({ name: settings.name, url, self: true }));
    const seen = new Set(urls);
    for (const host of peerHosts()) {
      if (seen.has(host.url)) continue;
      seen.add(host.url);
      list.push({ name: host.name, url: host.url, self: false });
    }
    return list;
  }

  function publicSettings() {
    const { peerKey, ...rest } = settings;
    return rest;
  }

  function buildState() {
    const hosts = settings.hosts.map((host) => {
      const info = online.get(host.id);
      return {
        ...host,
        online: Boolean(info?.online),
        lastSeen: info?.lastSeen || null,
        version: info?.version || null,
      };
    });
    return {
      app: {
        name: "Звоните фракталу",
        version,
        isDev,
        platform: process.platform,
        dataDir,
        logFile: logger.file,
        startedAt,
      },
      settings: publicSettings(),
      messages: store.list(),
      hosts,
      self: {
        id: settings.id,
        name: settings.name,
        isMain: settings.isMain,
        urls,
        publicPort,
        adminPort,
        mainUrl: settings.mainUrl,
        discoveryPort: DISCOVERY_PORT,
        interfaces: lanInterfaces(),
      },
      stats: {
        pending: store.messages.length,
        onlineHosts: hosts.filter((host) => host.online).length,
      },
    };
  }

  function rateLimit(ip) {
    const now = Date.now();
    const key = ip || "unknown";
    const bucket = rateBuckets.get(key) || [];
    const fresh = bucket.filter((timestamp) => now - timestamp < RATE_WINDOW);
    if (fresh.length >= RATE_LIMIT) {
      rateBuckets.set(key, fresh);
      return false;
    }
    const last = fresh[fresh.length - 1] || 0;
    if (last && now - last < 350) {
      rateBuckets.set(key, fresh);
      return false;
    }
    fresh.push(now);
    rateBuckets.set(key, fresh);
    return true;
  }

  function accessAllowed(req) {
    if (!settings.accessCode) return true;
    return safeEqual(String(req.get("x-access-code") || ""), settings.accessCode);
  }

  function peerAllowed(req) {
    const key = String(req.get("x-peer-key") || "");
    return Boolean(key) && safeEqual(key, settings.peerKey);
  }

  function acceptMessage(message, { relay = false } = {}) {
    const added = store.add(message);
    if (added) {
      logger.info(
        `message ${message.id} from ${message.fromIp || "?"} importance=${message.importance} len=${message.text.length}`,
      );
      events.emit("message", message);
      events.emit("messages-changed");
      if (relay) void relayToPeers(message);
    }
    return added;
  }

  function buildIncomingMessage(body, fromIp, source = "lan") {
    const text = safeText(body?.text, MAX_TEXT);
    if (!text) {
      const error = new Error("Сообщение пустое");
      error.status = 400;
      throw error;
    }
    const id =
      typeof body?.id === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(body.id)
        ? body.id
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    const now = Date.now();
    const claimed = Number(body?.createdAt);
    // Не даём клиентам уводить сообщения в будущее/прошлое больше чем на сутки.
    const createdAt =
      Number.isFinite(claimed) && Math.abs(now - claimed) < 24 * 60 * 60 * 1000
        ? claimed
        : now;
    return sanitizeMessage({
      id,
      text,
      from: safeText(body?.from, MAX_FROM) || "Гость",
      fromIp,
      importance: IMPORTANCE.has(body?.importance) ? body.importance : "normal",
      createdAt,
      receivedAt: now,
      source,
    });
  }

  async function relayToPeers(message) {
    const targets = peerHosts();
    if (targets.length === 0) return;
    await Promise.allSettled(
      targets.map((host) =>
        fetchJson(`${host.url}/api/peer/messages`, {
          method: "POST",
          headers: { "X-Peer-Key": settings.peerKey },
          body: message,
          timeout: 3000,
        }),
      ),
    );
  }

  async function broadcastDone(ids) {
    const targets = peerHosts();
    if (targets.length === 0 || !Array.isArray(ids) || ids.length === 0) return;
    await Promise.allSettled(
      targets.map((host) =>
        fetchJson(`${host.url}/api/peer/done`, {
          method: "POST",
          headers: { "X-Peer-Key": settings.peerKey },
          body: { ids },
          timeout: 3000,
        }),
      ),
    );
  }

  function applyRemoteConfig(payload) {
    if (!payload || typeof payload !== "object") return false;
    const peerKey = sanitizePeerKey(payload.peerKey);
    if (!peerKey) return false;
    const mainUrl = normalizeHostUrl(payload.mainUrl);
    const mainId =
      typeof payload.mainId === "string" ? payload.mainId.slice(0, 64) : null;
    if (!mainUrl || !mainId) return false;

    const hosts = Array.isArray(payload.hosts)
      ? sanitizeHosts(payload.hosts, settings.id, null)
      : null;

    settings = settingsStore.update({
      peerKey,
      mainUrl,
      mainId,
      mainName: safeText(payload.mainName, 60),
      isMain: mainId === settings.id ? settings.isMain : false,
      theme: THEMES.includes(payload.theme) ? payload.theme : settings.theme,
      accessCode: typeof payload.accessCode === "string" ? payload.accessCode : settings.accessCode,
      ...(hosts ? { hosts } : {}),
    });

    if (
      mainId !== settings.id &&
      !settings.hosts.some((host) => host.id === mainId || host.url === mainUrl)
    ) {
      settings.hosts.unshift({
        id: mainId,
        name: settings.mainName || "Главный хост",
        url: mainUrl,
        addedAt: Date.now(),
      });
      settingsStore.save();
    }

    online.set(mainId, { online: true, lastSeen: Date.now() });
    events.emit("settings-changed", settings);
    events.emit("hosts-changed");
    return true;
  }

  async function pushConfigTo(host) {
    return fetchJson(`${host.url}/api/peer/config`, {
      method: "POST",
      headers: { "X-Peer-Key": settings.peerKey },
      body: {
        peerKey: settings.peerKey,
        mainUrl: selfUrl,
        mainId: settings.id,
        mainName: settings.name,
        theme: settings.theme,
        accessCode: settings.accessCode,
        hosts: settings.hosts,
      },
      timeout: 4000,
    });
  }

  async function pushConfigAll() {
    if (!settings.isMain) return;
    await Promise.allSettled(peerHosts().map((host) => pushConfigTo(host)));
  }

  async function joinHost(url) {
    return fetchJson(`${url}/api/peer/join`, {
      method: "POST",
      body: {
        peerKey: settings.peerKey,
        mainUrl: selfUrl,
        mainId: settings.id,
        mainName: settings.name,
      },
      timeout: 3500,
    });
  }

  let refreshing = false;
  async function refreshHosts() {
    if (refreshing) return;
    refreshing = true;
    let namesChanged = false;
    try {
      await Promise.all(
        settings.hosts.map(async (host) => {
          const info = await pingHost(host.url);
          const previous = online.get(host.id);
          if (info) {
            online.set(host.id, {
              online: true,
              lastSeen: Date.now(),
              version: info.version || null,
            });
            if (info.name && host.name !== info.name) {
              host.name = safeText(info.name, 60);
              namesChanged = true;
            }
          } else {
            online.set(host.id, {
              online: false,
              lastSeen: previous?.lastSeen || null,
            });
          }
        }),
      );
      if (namesChanged) settingsStore.save();
    } finally {
      refreshing = false;
      events.emit("hosts-changed");
    }
  }

  let syncing = false;
  async function syncFromHosts() {
    if (syncing) return;
    syncing = true;
    let added = 0;
    let removed = 0;
    try {
      for (const host of peerHosts()) {
        try {
          const result = await fetchJson(`${host.url}/api/peer/pending`, {
            headers: { "X-Peer-Key": settings.peerKey },
            timeout: 4000,
          });
          if (!result.ok || !result.data) continue;
          const merged = store.merge(result.data.messages, result.data.done);
          added += merged.added;
          removed += merged.removed;
        } catch {
          /* хост мог уйти в офлайн */
        }
      }
      if (added > 0 || removed > 0) {
        events.emit("messages-changed");
        if (added > 0) events.emit("sync", { added });
      }
    } finally {
      syncing = false;
    }
  }

  // ── публичный сервер (телефоны в локальной сети) ───────────────────────────

  const publicApp = express();
  publicApp.disable("x-powered-by");
  publicApp.use(express.json({ limit: "32kb" }));
  publicApp.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });

  publicApp.get("/api/health", (req, res) => {
    res.json({
      ok: true,
      app: "zovite-fraktalu",
      id: settings.id,
      name: settings.name,
      isMain: settings.isMain,
      version,
    });
  });

  publicApp.get("/api/config", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      app: "zovite-fraktalu",
      version,
      theme: settings.theme,
      accessRequired: Boolean(settings.accessCode),
      maxLength: MAX_TEXT,
      clientIp: normalizeIp(req.ip || req.socket.remoteAddress),
      hosts: publicHosts(),
    });
  });

  publicApp.post("/api/messages", (req, res) => {
    const ip = normalizeIp(req.ip || req.socket.remoteAddress);
    if (!rateLimit(ip)) {
      return res.status(429).json({ error: "rate", message: "Слишком часто. Подождите немного." });
    }
    if (!accessAllowed(req)) {
      return res.status(401).json({ error: "code", message: "Неверный код доступа" });
    }
    let message;
    try {
      message = buildIncomingMessage(req.body, ip, "lan");
    } catch (error) {
      return res.status(error.status || 400).json({ error: "bad_request", message: error.message });
    }
    if (!message) return res.status(400).json({ error: "bad_request" });
    const added = acceptMessage(message, { relay: true });
    res.json({
      ok: true,
      id: message.id,
      duplicate: !added,
      fromIp: message.fromIp,
      receivedAt: message.receivedAt,
    });
  });

  publicApp.post("/api/peer/join", (req, res) => {
    const peerKey = sanitizePeerKey(req.body?.peerKey);
    const mainUrl = normalizeHostUrl(req.body?.mainUrl);
    const mainId =
      typeof req.body?.mainId === "string" ? req.body.mainId.slice(0, 64) : null;
    if (!peerKey || !mainUrl || !mainId) {
      return res.status(400).json({ error: "bad_join" });
    }
    settings = settingsStore.update({
      peerKey,
      mainUrl,
      mainId,
      mainName: safeText(req.body?.mainName, 60),
      isMain: mainId === settings.id ? settings.isMain : false,
    });
    if (
      mainId !== settings.id &&
      !settings.hosts.some((host) => host.id === mainId || host.url === mainUrl)
    ) {
      settings.hosts.unshift({
        id: mainId,
        name: settings.mainName || "Главный хост",
        url: mainUrl,
        addedAt: Date.now(),
      });
      settingsStore.save();
    }
    online.set(mainId, { online: true, lastSeen: Date.now() });
    events.emit("settings-changed", settings);
    events.emit("hosts-changed");
    res.json({ ok: true, id: settings.id, name: settings.name, version });
  });

  const peerRouter = express.Router();
  peerRouter.use((req, res, next) => {
    if (!peerAllowed(req)) return res.status(403).json({ error: "peer_key" });
    next();
  });

  peerRouter.get("/info", (req, res) => {
    res.json({
      ok: true,
      app: "zovite-fraktalu",
      id: settings.id,
      name: settings.name,
      isMain: settings.isMain,
      version,
      publicPort,
    });
  });

  peerRouter.get("/pending", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      messages: store.list(),
      done: store.recentDoneIds(),
      id: settings.id,
    });
  });

  peerRouter.post("/messages", (req, res) => {
    const message = sanitizeMessage({
      ...req.body,
      source: "peer",
      receivedAt: Date.now(),
      fromIp: safeText(req.body?.fromIp, 60),
    });
    if (!message) return res.status(400).json({ error: "bad_message" });
    // Пересылаем дальше только если сообщение новое для этого хоста.
    // Это даёт полную доставку по цепочке A → main → C без бесконечных кругов.
    const added = acceptMessage(message, { relay: true });
    res.json({ ok: true, added });
  });

  peerRouter.post("/done", (req, res) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids
      : req.body?.id
        ? [req.body.id]
        : [];
    const clean = ids.filter((id) => typeof id === "string").slice(0, 500);
    const changed = store.doneMany(clean);
    if (changed > 0) {
      events.emit("messages-changed");
      // Догоняем остальные хосты, если они не были в прямой рассылке.
      // Получатели с changed = 0 дальше не пересылают — кругов не будет.
      void broadcastDone(clean);
    }
    res.json({ ok: true, changed });
  });

  peerRouter.post("/done-all", (req, res) => {
    const ids = store.clearAll();
    events.emit("messages-changed");
    res.json({ ok: true, ids });
  });

  peerRouter.post("/config", (req, res) => {
    const applied = applyRemoteConfig(req.body);
    res.status(applied ? 200 : 400).json({ ok: applied, id: settings.id });
  });

  publicApp.use("/api/peer", peerRouter);
  publicApp.use("/api", (req, res) => res.status(404).json({ error: "not_found" }));
  publicApp.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );
  publicApp.get("/", (req, res) => {
    const indexFile = path.join(distDir, "index.html");
    if (fs.existsSync(indexFile)) res.sendFile(indexFile);
    else res.status(503).type("html").send(placeholderHtml());
  });

  // ── админский сервер (только 127.0.0.1) ────────────────────────────────────

  const adminApp = express();
  adminApp.disable("x-powered-by");
  adminApp.use(express.json({ limit: "256kb" }));

  adminApp.get("/admin-api/state", (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(buildState());
  });

  adminApp.put("/admin-api/settings", (req, res) => {
    const body = req.body && typeof req.body === "object" ? req.body : {};
    const patch = {};

    if ("name" in body) {
      const name = safeText(body.name, 60);
      if (name) patch.name = name;
    }
    if ("theme" in body && THEMES.includes(body.theme)) patch.theme = body.theme;
    if ("accessCode" in body) patch.accessCode = sanitizeCode(String(body.accessCode || ""));
    if ("isMain" in body) patch.isMain = Boolean(body.isMain);
    if ("port" in body) patch.port = clampInt(body.port, 1024, 65000, settings.port);
    if ("adminPort" in body) {
      patch.adminPort = clampInt(body.adminPort, 1024, 65000, settings.adminPort);
    }
    if (body.notifications && typeof body.notifications === "object") {
      patch.notifications = {};
      for (const key of ["enabled", "sound", "repeatUrgent", "dnd"]) {
        if (key in body.notifications) patch.notifications[key] = Boolean(body.notifications[key]);
      }
    }
    if (body.system && typeof body.system === "object") {
      patch.system = {};
      for (const key of ["autostart", "startMinimized", "closeToTray", "preventSleep"]) {
        if (key in body.system) patch.system[key] = Boolean(body.system[key]);
      }
    }

    const previous = settings;
    settings = settingsStore.update(patch);
    const restartRequired =
      (patch.port !== undefined && patch.port !== publicPort) ||
      (patch.adminPort !== undefined && patch.adminPort !== adminPort);

    events.emit("settings-changed", settings);
    if (settings.isMain && (patch.theme || patch.accessCode !== undefined || patch.name || patch.isMain)) {
      void pushConfigAll();
    }
    if (previous.notifications?.dnd !== settings.notifications.dnd) {
      events.emit("dnd-changed", settings.notifications.dnd);
    }

    res.json({
      ok: true,
      settings: publicSettings(),
      restartRequired,
      ports: { public: publicPort, admin: adminPort },
    });
  });

  adminApp.post("/admin-api/messages/:id/done", (req, res) => {
    const changed = store.doneOne(req.params.id);
    events.emit("messages-changed");
    void broadcastDone([req.params.id]);
    res.json({ ok: true, changed });
  });

  adminApp.post("/admin-api/messages/done-all", (req, res) => {
    const ids = store.clearAll();
    events.emit("messages-changed");
    if (ids.length > 0) void broadcastDone(ids);
    res.json({ ok: true, count: ids.length });
  });

  adminApp.post("/admin-api/hosts", async (req, res) => {
    if (!settings.isMain) {
      return res.status(403).json({
        ok: false,
        error: "Настройками хостов управляет главный хост",
      });
    }
    const url = normalizeHostUrl(req.body?.url);
    if (!url) {
      return res.status(400).json({
        ok: false,
        error: "Введите адрес вида 192.168.1.10:8787",
      });
    }
    if (url === selfUrl || urls.includes(url)) {
      return res.status(400).json({ ok: false, error: "Этот ПК не нужно добавлять" });
    }
    const info = await pingHost(url);
    if (!info || info.app !== "zovite-fraktalu") {
      return res.status(400).json({
        ok: false,
        error: "Не удалось подключиться. Проверьте адрес, сеть и брандмауэр.",
      });
    }
    if (info.id === settings.id) {
      return res.status(400).json({ ok: false, error: "Этот ПК не нужно добавлять" });
    }

    const existing = settings.hosts.find((host) => host.id === info.id || host.url === url);
    if (existing) {
      existing.name = safeText(info.name, 60) || existing.name;
      existing.url = url;
    } else {
      settings.hosts.push({
        id: info.id,
        name: safeText(info.name, 60) || "Хост",
        url,
        addedAt: Date.now(),
      });
    }
    settingsStore.save();
    online.set(info.id, { online: true, lastSeen: Date.now(), version: info.version || null });

    try {
      await joinHost(url);
    } catch {
      /* хост мог не ответить на знакомство */
    }
    try {
      await pushConfigTo({ url });
    } catch {
      /* конфиг догонит при следующей синхронизации */
    }
    // Сообщаем остальным хостам о новом соседе и забираем его очередь.
    void pushConfigAll();
    void syncFromHosts();

    events.emit("hosts-changed");
    res.json({ ok: true, hosts: buildState().hosts });
  });

  adminApp.delete("/admin-api/hosts/:id", (req, res) => {
    if (!settings.isMain) {
      return res.status(403).json({
        ok: false,
        error: "Настройками хостов управляет главный хост",
      });
    }
    const nextHosts = settings.hosts.filter((host) => host.id !== req.params.id);
    settings = settingsStore.update({ hosts: nextHosts });
    online.delete(req.params.id);
    void pushConfigAll();
    events.emit("hosts-changed");
    res.json({ ok: true, hosts: buildState().hosts });
  });

  adminApp.post("/admin-api/hosts/sync", async (req, res) => {
    await refreshHosts();
    await syncFromHosts();
    res.json({ ok: true, hosts: buildState().hosts });
  });

  adminApp.post("/admin-api/config/push", async (req, res) => {
    await pushConfigAll();
    res.json({ ok: true, hosts: buildState().hosts });
  });

  adminApp.get("/admin-api/discover", async (req, res) => {
    const found = await discoverPeers({ selfId: settings.id });
    const known = new Set(settings.hosts.map((host) => host.id));
    res.json({
      ok: true,
      hosts: found.map((host) => ({
        ...host,
        known: known.has(host.id) || urls.includes(host.url) || host.id === settings.id,
        self: host.id === settings.id,
      })),
    });
  });

  adminApp.get("/admin-api/qr", async (req, res) => {
    const requested = typeof req.query.url === "string" ? req.query.url : "";
    const allowed = [...urls, ...settings.hosts.map((host) => host.url)];
    const base = (allowed.includes(requested) ? requested : selfUrl).replace(/\/+$/, "");
    const qrUrl = settings.accessCode
      ? `${base}/#code=${encodeURIComponent(settings.accessCode)}`
      : base;
    try {
      const dataUrl = await QRCode.toDataURL(qrUrl, {
        width: 720,
        margin: 1,
        errorCorrectionLevel: "M",
        color: { dark: "#07130e", light: "#ffffff" },
      });
      res.json({ ok: true, url: base, qrUrl, dataUrl });
    } catch (error) {
      logger.error("qr", error);
      res.status(500).json({ ok: false, error: "Не удалось создать QR-код" });
    }
  });

  adminApp.post("/admin-api/test-notification", (req, res) => {
    const importance = IMPORTANCE.has(req.body?.importance) ? req.body.importance : "normal";
    events.emit("test-notification", { importance });
    res.json({ ok: true });
  });

  adminApp.post("/admin-api/dnd", (req, res) => {
    settings = settingsStore.update({ notifications: { dnd: Boolean(req.body?.dnd) } });
    events.emit("settings-changed", settings);
    events.emit("dnd-changed", settings.notifications.dnd);
    res.json({ ok: true, dnd: settings.notifications.dnd });
  });

  adminApp.post("/admin-api/firewall", async (req, res) => {
    if (!onFirewall) {
      return res.json({
        ok: false,
        manual: true,
        message:
          "Автоматическое правило доступно только в Windows-приложении. Разрешите входящие подключения для порта " +
          publicPort +
          " в брандмауэре Windows (частная сеть).",
      });
    }
    try {
      const result = await onFirewall({ port: publicPort, udpPort: DISCOVERY_PORT });
      res.json(result);
    } catch (error) {
      logger.error("firewall", error);
      res.json({ ok: false, message: "Не удалось добавить правило: " + error.message });
    }
  });

  adminApp.post("/admin-api/open-path", async (req, res) => {
    const kind = req.body?.which === "logs" ? "logs" : "data";
    const target = kind === "logs" ? logger.file : dataDir;
    if (!onOpenPath) return res.json({ ok: false, manual: true, path: target });
    try {
      await onOpenPath({ path: target, kind });
      res.json({ ok: true, path: target });
    } catch (error) {
      res.status(500).json({ ok: false, path: target, error: error.message });
    }
  });

  adminApp.post("/admin-api/restart", (req, res) => {
    if (!onRestart) {
      return res.json({
        ok: false,
        manual: true,
        message: "Перезапуск доступен только в приложении. Закройте и откройте его вручную.",
      });
    }
    res.json({ ok: true });
    setTimeout(() => {
      try {
        onRestart();
      } catch {
        /* noop */
      }
    }, 200);
  });

  adminApp.get("/admin-api/logs", (req, res) => {
    try {
      const text = fs.readFileSync(logger.file, "utf8");
      res.json({ ok: true, text: text.split("\n").slice(-250).join("\n") });
    } catch {
      res.json({ ok: true, text: "" });
    }
  });

  adminApp.use("/admin-api", (req, res) => res.status(404).json({ error: "not_found" }));

  adminApp.use(
    express.static(distDir, {
      index: false,
      setHeaders(res, filePath) {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          res.setHeader("Cache-Control", "no-cache");
        }
      },
    }),
  );
  adminApp.get("/", (req, res) => res.redirect("/admin"));
  adminApp.get("/admin", (req, res) => {
    const indexFile = path.join(distDir, "index.html");
    if (fs.existsSync(indexFile)) res.sendFile(indexFile);
    else res.status(503).type("html").send(placeholderHtml());
  });

  const errorHandler = (label) => (error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error?.type === "entity.parse.failed" ? 400 : 500;
    if (status === 500) logger.error(`${label} ${req.method} ${req.originalUrl}`, error?.stack || error);
    res.status(status).json({
      error: status === 400 ? "bad_json" : "internal",
      message: status === 400 ? "Некорректный JSON" : "Внутренняя ошибка",
    });
  };
  publicApp.use(errorHandler("public"));
  adminApp.use(errorHandler("admin"));

  // ── запуск ────────────────────────────────────────────────────────────────

  const publicServer = http.createServer(publicApp);
  const adminServer = http.createServer(adminApp);
  const desiredPublic = options.publicPort ?? settings.port;
  const desiredAdmin = options.adminPort ?? settings.adminPort;

  publicPort = await listenWithFallback(publicServer, desiredPublic, "0.0.0.0");
  adminPort = await listenWithFallback(adminServer, desiredAdmin, "127.0.0.1");
  urls = lanUrls(publicPort);
  selfUrl = urls[0];

  if (
    options.publicPort === undefined &&
    options.adminPort === undefined &&
    (publicPort !== settings.port || adminPort !== settings.adminPort)
  ) {
    settings = settingsStore.update({ port: publicPort, adminPort });
    logger.warn(`порты изменены: public=${publicPort}, admin=${adminPort}`);
  }

  const discovery = startDiscoveryResponder({
    id: settings.id,
    name: settings.name,
    port: publicPort,
    isMain: settings.isMain,
  });

  const rateCleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [ip, timestamps] of rateBuckets) {
      const fresh = timestamps.filter((timestamp) => now - timestamp < RATE_WINDOW);
      if (fresh.length === 0) rateBuckets.delete(ip);
      else rateBuckets.set(ip, fresh);
    }
  }, 5 * 60_000);

  const pingTimer = setInterval(() => {
    refreshHosts().catch((error) => logger.error("refreshHosts", error));
  }, 25_000);

  const syncTimer = setInterval(() => {
    syncFromHosts().catch((error) => logger.error("syncFromHosts", error));
  }, 90_000);

  const pruneTimer = setInterval(() => store.pruneDone(), 6 * 60 * 60_000);

  const initialTimer = setTimeout(() => {
    refreshHosts().catch(() => {});
    setTimeout(() => syncFromHosts().catch(() => {}), 1200);
  }, 900);

  for (const timer of [rateCleanupTimer, pingTimer, syncTimer, pruneTimer]) timer.unref?.();
  initialTimer.unref?.();

  logger.info(
    `started id=${settings.id} public=${publicPort} admin=${adminPort} urls=${urls.join(",")}`,
  );

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearTimeout(initialTimer);
    clearInterval(rateCleanupTimer);
    clearInterval(pingTimer);
    clearInterval(syncTimer);
    clearInterval(pruneTimer);
    discovery?.close();
    events.removeAllListeners();
    await Promise.allSettled([
      new Promise((resolve) => {
        if (!publicServer.listening) return resolve();
        publicServer.close(() => resolve());
        publicServer.closeAllConnections?.();
      }),
      new Promise((resolve) => {
        if (!adminServer.listening) return resolve();
        adminServer.close(() => resolve());
        adminServer.closeAllConnections?.();
      }),
    ]);
    logger.info("stopped");
  }

  return {
    version,
    dataDir,
    distDir,
    logger,
    events,
    settingsStore,
    store,
    get settings() {
      return settings;
    },
    get publicPort() {
      return publicPort;
    },
    get adminPort() {
      return adminPort;
    },
    get urls() {
      return urls;
    },
    get selfUrl() {
      return selfUrl;
    },
    getState: buildState,
    refreshHosts,
    syncFromHosts,
    pushConfigAll,
    close,
  };
}
