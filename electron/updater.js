import { app } from "electron";
import electronUpdater from "electron-updater";

const { autoUpdater } = electronUpdater;

const FIRST_CHECK_DELAY = 15_000;
const CHECK_INTERVAL = 4 * 60 * 60 * 1000;

function describeError(error) {
  const message = String(error?.message || error || "").split("\n")[0];
  if (/net::|ENOTFOUND|EAI_AGAIN|ECONN|ETIMEDOUT|network/i.test(message)) {
    return "Нет связи с GitHub. Проверьте интернет и попробуйте снова.";
  }
  if (/404|latest\.yml/i.test(message)) {
    return "В последнем релизе нет файла обновления (latest.yml).";
  }
  return message || "Не удалось проверить обновления.";
}

export function createUpdater({ onStatus, beforeInstall }) {
  const portable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR);
  const supported = app.isPackaged && !portable;
  const reason = !app.isPackaged ? "dev" : portable ? "portable" : null;

  let status = {
    supported,
    reason,
    state: supported ? "idle" : "unsupported",
    current: app.getVersion(),
    version: null,
    percent: 0,
    error: null,
    checkedAt: null,
  };
  let started = false;
  let timer = null;
  let installing = false;

  const emit = (patch = {}) => {
    status = { ...status, ...patch };
    onStatus?.(status);
  };

  if (!supported) {
    // Portable-сборка не обновляет сама себя, dev-режим тоже.
    queueMicrotask(() => onStatus?.(status));
    return {
      status: () => status,
      async check() {
        return status;
      },
      async install() {
        return false;
      },
      start() {},
      stop() {},
    };
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on("checking-for-update", () => {
    emit({ state: "checking", error: null });
  });

  autoUpdater.on("update-available", (info) => {
    emit({ state: "available", version: info?.version || null, percent: 0, error: null });
  });

  autoUpdater.on("update-not-available", () => {
    emit({ state: "current", version: null, percent: 0, checkedAt: Date.now() });
  });

  autoUpdater.on("download-progress", (progress) => {
    emit({ state: "downloading", percent: Math.round(progress?.percent || 0) });
  });

  autoUpdater.on("update-downloaded", (info) => {
    emit({
      state: "downloaded",
      version: info?.version || status.version,
      percent: 100,
      checkedAt: Date.now(),
    });
  });

  autoUpdater.on("error", (error) => {
    emit({ state: "error", error: describeError(error), percent: 0 });
  });

  async function check() {
    if (status.state === "checking" || status.state === "downloading") return status;
    if (status.state === "downloaded") return status;
    emit({ state: "checking", error: null });
    try {
      await autoUpdater.checkForUpdates();
    } catch (error) {
      emit({ state: "error", error: describeError(error), percent: 0 });
    }
    return status;
  }

  async function install() {
    if (installing || status.state !== "downloaded") return false;
    installing = true;
    try {
      await beforeInstall?.();
    } catch {
      /* всё равно пробуем установить */
    }
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return true;
  }

  function start() {
    if (started) return;
    started = true;
    setTimeout(() => void check(), FIRST_CHECK_DELAY).unref?.();
    timer = setInterval(() => void check(), CHECK_INTERVAL);
    timer.unref?.();
  }

  return {
    status: () => status,
    check,
    install,
    start,
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
