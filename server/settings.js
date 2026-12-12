import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import {
  atomicWrite,
  clampInt,
  mergeDeep,
  normalizeHostUrl,
  safeText,
  uid,
} from "./util.js";

export const THEMES = ["fractal", "terminal", "paper", "neon"];
export const MAX_HOSTS = 32;

export function sanitizeCode(value) {
  return typeof value === "string" ? value.replace(/[^A-Za-z0-9]/g, "").slice(0, 16) : "";
}

export function sanitizePeerKey(value) {
  const key = String(value ?? "");
  return /^[a-f0-9]{16,128}$/i.test(key) ? key : null;
}

export function sanitizeHosts(list, selfId, selfUrl) {
  if (!Array.isArray(list)) return [];
  const result = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const url = normalizeHostUrl(item.url);
    if (!url) continue;
    const id =
      typeof item.id === "string" && item.id.length > 0
        ? item.id.slice(0, 64)
        : url;
    if (id === selfId || url === selfUrl || seen.has(url)) continue;
    seen.add(url);
    result.push({
      id,
      name: safeText(item.name, 60) || "Хост",
      url,
      addedAt: Number(item.addedAt) || Date.now(),
    });
    if (result.length >= MAX_HOSTS) break;
  }
  return result;
}

export function defaultSettings() {
  return {
    version: 1,
    id: uid(),
    name: os.hostname() || "Хост",
    isMain: true,
    port: 8787,
    adminPort: 8788,
    accessCode: "",
    theme: "fractal",
    notifications: {
      enabled: true,
      sound: true,
      repeatUrgent: true,
      dnd: false,
    },
    system: {
      autostart: false,
      startMinimized: false,
      closeToTray: true,
      preventSleep: false,
    },
    hosts: [],
    mainUrl: null,
    mainId: null,
    mainName: "",
    peerKey: crypto.randomBytes(24).toString("hex"),
    createdAt: Date.now(),
  };
}

export function normalizeSettings(raw) {
  const defaults = defaultSettings();
  const source = raw && typeof raw === "object" ? raw : {};
  const merged = mergeDeep(defaults, source);

  const settings = {
    version: 1,
    id: typeof merged.id === "string" && merged.id ? merged.id.slice(0, 64) : uid(),
    name: safeText(merged.name, 60) || os.hostname() || "Хост",
    isMain: merged.isMain !== false,
    port: clampInt(merged.port, 1024, 65000, 8787),
    adminPort: clampInt(merged.adminPort, 1024, 65000, 8788),
    accessCode: sanitizeCode(merged.accessCode),
    theme: THEMES.includes(merged.theme) ? merged.theme : "fractal",
    notifications: {
      enabled: merged.notifications?.enabled !== false,
      sound: merged.notifications?.sound !== false,
      repeatUrgent: merged.notifications?.repeatUrgent !== false,
      dnd: Boolean(merged.notifications?.dnd),
    },
    system: {
      autostart: Boolean(merged.system?.autostart),
      startMinimized: Boolean(merged.system?.startMinimized),
      closeToTray: merged.system?.closeToTray !== false,
      preventSleep: Boolean(merged.system?.preventSleep),
    },
    hosts: sanitizeHosts(merged.hosts, merged.id, null),
    mainUrl: normalizeHostUrl(merged.mainUrl),
    mainId: typeof merged.mainId === "string" ? merged.mainId.slice(0, 64) : null,
    mainName: safeText(merged.mainName, 60),
    peerKey: sanitizePeerKey(merged.peerKey) || crypto.randomBytes(24).toString("hex"),
    createdAt: Number(merged.createdAt) || Date.now(),
  };

  if (settings.port === settings.adminPort) settings.adminPort = settings.port + 1;
  return settings;
}

export class SettingsStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, "settings.json");
    this.data = this.#load();
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return normalizeSettings(parsed);
    } catch {
      return normalizeSettings({});
    }
  }

  save() {
    atomicWrite(this.file, JSON.stringify(this.data, null, 2));
  }

  update(patch) {
    this.data = normalizeSettings(mergeDeep(this.data, patch || {}));
    this.save();
    return this.data;
  }
}
