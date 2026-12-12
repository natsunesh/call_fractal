import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app, BrowserWindow } from "electron";
import { startServers } from "../server/index.js";

/**
 * Снимает скриншоты интерфейса для README.
 * Запуск: npx electron scripts/screenshots.mjs
 * Использует временную папку данных и не трогает реальные настройки.
 */

app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");

const outDir = path.resolve(import.meta.dirname, "..", "docs", "screenshots");
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "call_fractal-shots-"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function capture(win, name) {
  const image = await win.webContents.capturePage();
  const file = path.join(outDir, `${name}.png`);
  fs.writeFileSync(file, image.toPNG());
  console.log(`${name}.png  ${image.getSize().width}x${image.getSize().height}`);
}

async function makeWindow(width, height, url) {
  const win = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    webPreferences: {
      backgroundThrottling: false,
      offscreen: false,
    },
  });
  win.webContents.setBackgroundThrottling(false);
  await win.loadURL(url);
  await sleep(1200);
  return win;
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const runtime = await startServers({
    dataDir: temp,
    distDir: path.resolve(import.meta.dirname, "..", "dist"),
    version: "0.1.0",
    isDev: true,
    publicPort: 0,
    adminPort: 0,
  });

  const base = `http://127.0.0.1:${runtime.publicPort}`;
  const admin = `http://127.0.0.1:${runtime.adminPort}`;

  await fetch(`${admin}/admin-api/settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Кухня", theme: "fractal" }),
  });

  const messages = [
    { id: "shot-message-1", text: "Я у подъезда, откройте дверь", from: "Аня", importance: "important" },
    { id: "shot-message-2", text: "Курьер приедет к 18:00, встретьте пожалуйста", from: "Офис", importance: "normal" },
    { id: "shot-message-3", text: "Позвони срочно, не могу дозвониться", from: "Мама", importance: "urgent" },
  ];
  for (const message of messages) {
    await fetch(`${base}/api/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message),
    });
    await sleep(450);
  }

  const adminWin = await makeWindow(1440, 960, `${admin}/admin#/feed`);
  await capture(adminWin, "feed");

  await adminWin.webContents.executeJavaScript("location.hash = '#/qr'; true");
  await sleep(900);
  await capture(adminWin, "qr");

  await adminWin.webContents.executeJavaScript("location.hash = '#/settings'; true");
  await sleep(900);
  await capture(adminWin, "settings");

  const senderWin = await makeWindow(430, 900, base);
  await capture(senderWin, "sender");

  adminWin.destroy();
  senderWin.destroy();
  await runtime.close();
}

app.whenReady().then(async () => {
  try {
    await main();
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {
      /* noop */
    }
  }
});
