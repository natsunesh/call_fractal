import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  Tray,
  dialog,
  ipcMain,
  nativeImage,
  powerSaveBlocker,
  shell,
} from "electron";
import { startServers } from "../server/index.js";
import { ensureFirewallRule } from "./firewall.js";
import { playSound } from "./sound.js";
import { createUpdater } from "./updater.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ID = "ru.fractal.call_fractal";
const devUrl = process.env.VITE_DEV_SERVER_URL || "";
const smokeTest = process.argv.includes("--smoke-test");

const IMPORTANCE_LABEL = {
  normal: "Сообщение",
  important: "Важное",
  urgent: "Срочное",
};

app.setAppUserModelId(APP_ID);
app.setPath(
  "userData",
  path.join(
    app.getPath("appData"),
    app.isPackaged ? "call_fractal" : "call_fractal-dev",
  ),
);

const appRoot = app.getAppPath();
const resourcesDir = app.isPackaged
  ? path.join(process.resourcesPath, "resources")
  : path.join(appRoot, "resources");
const distDir = path.join(appRoot, "dist");
const iconPath = path.join(resourcesDir, "icon.png");
const trayPath = path.join(resourcesDir, "tray.png");
const badgePath = path.join(resourcesDir, "badge.png");
const soundPath = (level) => path.join(resourcesDir, "sounds", `${level}.wav`);

let runtime = null;
let mainWindow = null;
let tray = null;
let quitting = false;
let isQuitting = false;
let stateTimer = null;
let blockerId = null;
let lastAutostart = null;
let updater = null;
let lastUpdateState = null;
const urgentTimers = new Map();

// ── единственный экземпляр ───────────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(bootstrap).catch(handleFatal);
}

// ── IPC ──────────────────────────────────────────────────────────────────────

ipcMain.handle("fractal:info", () => ({
  version: app.getVersion(),
  isPackaged: app.isPackaged,
  platform: process.platform,
}));

ipcMain.handle("fractal:hide", () => {
  mainWindow?.hide();
});

ipcMain.handle("fractal:quit", () => quitApp());

ipcMain.handle("fractal:open-external", async (_event, url) => {
  if (typeof url === "string" && /^https?:\/\//i.test(url)) {
    await shell.openExternal(url);
  }
});

ipcMain.handle("fractal:update-status", () => updater?.status() ?? null);

ipcMain.handle("fractal:update-check", async () => {
  if (!updater) return null;
  return updater.check();
});

ipcMain.handle("fractal:update-install", async () => {
  if (!updater) return false;
  return updater.install();
});

// ── запуск ───────────────────────────────────────────────────────────────────

async function bootstrap() {
  if (smokeTest) {
    await runSmokeTest();
    return;
  }

  runtime = await startServers({
    dataDir: app.getPath("userData"),
    distDir,
    version: app.getVersion(),
    isDev: Boolean(devUrl),
    onRestart: () => {
      app.relaunch();
      app.exit(0);
    },
    onFirewall: ensureFirewallRule,
    onOpenPath: async ({ path: target, kind }) => {
      if (kind === "logs") shell.showItemInFolder(target);
      else {
        const error = await shell.openPath(target);
        if (error) throw new Error(error);
      }
    },
  });

  wireServerEvents();
  createTray();
  createWindow();
  setupUpdater();

  applyAutostart(runtime.settings.system.autostart);
  applyPreventSleep(runtime.settings.system.preventSleep);
}

function setupUpdater() {
  updater = createUpdater({
    beforeInstall: shutdown,
    onStatus: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("fractal:update-status", status);
      }
      if (status.state === "downloaded" && lastUpdateState !== "downloaded") {
        notify(
          "Обновление готово",
          `Версия ${status.version} скачана. Откройте настройки, чтобы перезапуститься.`,
          () => navigate("/settings"),
        );
      }
      lastUpdateState = status.state;
      refreshTrayMenu();
    },
  });
  updater.start();
}

function handleFatal(error) {
  console.error(error);
  try {
    dialog.showErrorBox(
      "Не удалось запустить «Звоните фракталу»",
      String(error?.stack || error?.message || error),
    );
  } catch {
    /* noop */
  }
  app.exit(1);
}

// ── события сервера ──────────────────────────────────────────────────────────

function wireServerEvents() {
  runtime.events.on("message", (message) => {
    const notifications = runtime.settings.notifications;
    if (notifications.enabled && !notifications.dnd) {
      showToast(message);
      if (notifications.sound) playSound(soundPath(message.importance));
    }
    if (
      message.importance === "urgent" &&
      notifications.repeatUrgent &&
      notifications.enabled
    ) {
      scheduleUrgent(message.id);
    }
    scheduleStateRefresh();
  });

  runtime.events.on("messages-changed", () => scheduleStateRefresh());
  runtime.events.on("hosts-changed", () => scheduleStateRefresh());
  runtime.events.on("settings-changed", (settings) => {
    applyAutostart(settings.system.autostart);
    applyPreventSleep(settings.system.preventSleep);
    refreshTrayMenu();
    scheduleStateRefresh();
  });
  runtime.events.on("dnd-changed", () => {
    refreshTrayMenu();
    scheduleStateRefresh();
  });

  runtime.events.on("test-notification", ({ importance }) => {
    if (!runtime.settings.notifications.enabled) return;
    const fake = {
      id: `test-${Date.now()}`,
      from: "Проверка",
      fromIp: "127.0.0.1",
      text: "Фрактал на связи. Так будет выглядеть уведомление.",
      importance,
      createdAt: Date.now(),
    };
    showToast(fake, { force: true });
    playSound(soundPath(importance));
  });

  runtime.events.on("sync", ({ added }) => {
    if (added <= 0) return;
    const notifications = runtime.settings.notifications;
    if (notifications.enabled && !notifications.dnd) {
      const title = "Сообщения догнали";
      const body = `Пока хост был недоступен, пришло сообщений: ${added}.`;
      notify(title, body, () => {
        showWindow();
        navigate("/feed");
      });
    }
    scheduleStateRefresh();
  });
}

function notify(title, body, onClick) {
  if (!Notification.isSupported()) {
    if (tray) tray.displayBalloon({ title, content: body, iconType: "info" });
    return;
  }
  const notification = new Notification({
    title,
    body,
    icon: nativeImage.createFromPath(iconPath),
    silent: true,
  });
  notification.on("click", () => onClick?.());
  notification.show();
}

function showToast(message, { force = false } = {}) {
  const notifications = runtime.settings.notifications;
  if (!force && (!notifications.enabled || notifications.dnd)) return;

  const title = `${IMPORTANCE_LABEL[message.importance] || "Сообщение"} · ${message.from}`;
  const body =
    message.text.length > 220 ? `${message.text.slice(0, 217)}…` : message.text;
  const open = () => {
    showWindow();
    navigate("/feed");
  };

  if (!Notification.isSupported()) {
    if (tray) {
      tray.displayBalloon({
        title,
        content: body,
        iconType: message.importance === "urgent" ? "warning" : "info",
      });
    }
    return;
  }

  const notification = new Notification({
    title,
    body,
    icon: nativeImage.createFromPath(iconPath),
    silent: true,
    urgency: message.importance === "urgent" ? "critical" : "normal",
    timeoutType: message.importance === "urgent" ? "never" : "default",
  });
  notification.on("click", open);
  notification.show();
}

function scheduleUrgent(messageId) {
  if (urgentTimers.has(messageId)) return;
  const timer = setInterval(() => {
    if (!runtime) return;
    const stillThere = runtime.getState().messages.some((message) => message.id === messageId);
    if (!stillThere) {
      clearInterval(timer);
      urgentTimers.delete(messageId);
      return;
    }
    const notifications = runtime.settings.notifications;
    if (notifications.dnd || !notifications.sound || !notifications.enabled) return;
    playSound(soundPath("urgent"));
  }, 25_000);
  urgentTimers.set(messageId, timer);
}

function scheduleStateRefresh() {
  if (stateTimer) return;
  stateTimer = setTimeout(() => {
    stateTimer = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("fractal:state-changed");
    }
    refreshTrayMenu();
  }, 120);
}

// ── окно ─────────────────────────────────────────────────────────────────────

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return;

  const startHidden =
    process.argv.includes("--hidden") || runtime.settings.system.startMinimized;

  mainWindow = new BrowserWindow({
    width: 1120,
    height: 760,
    minWidth: 780,
    minHeight: 560,
    show: false,
    backgroundColor: "#070b0f",
    title: "Звоните фракталу",
    icon: iconPath,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  Menu.setApplicationMenu(null);

  mainWindow.on("close", (event) => {
    if (isQuitting) return;
    if (runtime?.settings.system.closeToTray) {
      event.preventDefault();
      mainWindow.hide();
      if (tray && !process.argv.includes("--hidden")) {
        tray.displayBalloon({
          title: "Звоните фракталу",
          content: "Приложение свёрнуто в трей и продолжает принимать сообщения.",
          iconType: "info",
        });
      }
    } else {
      isQuitting = true;
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  mainWindow.once("ready-to-show", () => {
    if (!startHidden) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    const allowed = devUrl
      ? url.startsWith(devUrl)
      : url.startsWith(`http://127.0.0.1:${runtime.adminPort}`);
    if (!allowed && /^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  const base = devUrl
    ? devUrl.replace(/\/+$/, "")
    : `http://127.0.0.1:${runtime.adminPort}`;
  void mainWindow.loadURL(`${base}/admin#/feed`);

  if (process.env.FRACTAL_DEVTOOLS === "1") {
    mainWindow.webContents.openDevTools({ mode: "detach" });
  }
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function navigate(route) {
  showWindow();
  if (!mainWindow) return;
  const send = () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("fractal:navigate", route);
    }
  };
  if (mainWindow.webContents.isLoading()) {
    mainWindow.webContents.once("did-finish-load", send);
  } else {
    send();
  }
}

// ── трей ─────────────────────────────────────────────────────────────────────

function createTray() {
  let image = nativeImage.createFromPath(trayPath);
  if (image.isEmpty()) image = nativeImage.createFromPath(iconPath);
  tray = new Tray(image);
  tray.setToolTip("Звоните фракталу");
  tray.on("click", () => showWindow());
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray || !runtime) return;
  const state = runtime.getState();
  const pending = state.messages.length;
  const dnd = state.settings.notifications.dnd;
  const update = updater?.status();

  tray.setToolTip(
    pending > 0
      ? `Звоните фракталу — сообщений: ${pending}`
      : "Звоните фракталу — тишина",
  );

  const updateItems = [];
  if (update?.state === "downloaded") {
    updateItems.push(
      { type: "separator" },
      {
        label: `Обновить до ${update.version}`,
        click: () => void updater?.install(),
      },
    );
  } else if (update?.state === "downloading") {
    updateItems.push(
      { type: "separator" },
      { label: `Скачивается обновление… ${update.percent}%`, enabled: false },
    );
  } else if (update?.state === "available") {
    updateItems.push(
      { type: "separator" },
      { label: `Скачивается обновление ${update.version}…`, enabled: false },
    );
  }

  tray.setContextMenu(
    Menu.buildFromTemplate([
      {
        label: pending > 0 ? `Сообщений: ${pending}` : "Новых сообщений нет",
        enabled: false,
      },
      { type: "separator" },
      { label: "Открыть ленту", click: () => navigate("/feed") },
      { label: "QR-код для телефона", click: () => navigate("/qr") },
      { label: "Настройки", click: () => navigate("/settings") },
      { type: "separator" },
      {
        label: "Не беспокоить",
        type: "checkbox",
        checked: dnd,
        click: (item) => setDnd(Boolean(item.checked)),
      },
      ...updateItems,
      { type: "separator" },
      { label: "Выход", click: () => quitApp() },
    ]),
  );

  updateBadge(pending);
}

function updateBadge(count) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (count > 0) {
    const badge = nativeImage.createFromPath(badgePath);
    mainWindow.setOverlayIcon(
      badge.isEmpty() ? null : badge,
      `${count} новых сообщений`,
    );
  } else {
    mainWindow.setOverlayIcon(null, "");
  }
}

async function setDnd(value) {
  if (!runtime) return;
  try {
    await fetch(`http://127.0.0.1:${runtime.adminPort}/admin-api/dnd`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dnd: value }),
    });
  } catch {
    /* noop */
  }
  refreshTrayMenu();
}

// ── системные настройки ──────────────────────────────────────────────────────

function applyAutostart(enabled) {
  if (!app.isPackaged) return;
  if (lastAutostart === enabled) return;
  lastAutostart = enabled;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      args: ["--hidden"],
    });
  } catch {
    /* noop */
  }
}

function applyPreventSleep(enabled) {
  if (enabled && blockerId === null) {
    blockerId = powerSaveBlocker.start("prevent-app-suspension");
  } else if (!enabled && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
}

// ── завершение ───────────────────────────────────────────────────────────────

async function shutdown() {
  quitting = true;
  isQuitting = true;
  for (const timer of urgentTimers.values()) clearInterval(timer);
  urgentTimers.clear();
  updater?.stop();
  updater = null;
  try {
    await runtime?.close();
  } catch {
    /* noop */
  }
}

async function quitApp() {
  if (quitting) return;
  await shutdown();
  app.quit();
}

app.on("before-quit", (event) => {
  if (!quitting) {
    event.preventDefault();
    void quitApp();
  }
});

app.on("window-all-closed", () => {
  if (!runtime?.settings.system.closeToTray) void quitApp();
});

app.on("activate", () => {
  if (!mainWindow) createWindow();
});

// ── smoke-тест для CI и проверки сборки ─────────────────────────────────────

async function runSmokeTest() {
  const temp = path.join(app.getPath("temp"), `call_fractal-smoke-${Date.now()}`);
  let server = null;
  try {
    server = await startServers({
      dataDir: temp,
      distDir,
      version: app.getVersion(),
      isDev: false,
      publicPort: 0,
      adminPort: 0,
    });
    const health = await fetch(
      `http://127.0.0.1:${server.publicPort}/api/health`,
    ).then((response) => response.json());
    const state = await fetch(
      `http://127.0.0.1:${server.adminPort}/admin-api/state`,
    ).then((response) => response.json());
    const ok = Boolean(health?.ok) && state?.app?.version === app.getVersion();
    console.log(
      JSON.stringify({
        ok,
        version: app.getVersion(),
        publicPort: server.publicPort,
        adminPort: server.adminPort,
        packaged: app.isPackaged,
      }),
    );
    await server.close();
    server = null;
    fs.rmSync(temp, { recursive: true, force: true });
    app.exit(ok ? 0 : 1);
  } catch (error) {
    console.error(error);
    try {
      await server?.close();
    } catch {
      /* noop */
    }
    app.exit(1);
  }
}
