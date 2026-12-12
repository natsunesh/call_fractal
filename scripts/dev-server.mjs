import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServers } from "../server/index.js";

const dataDir =
  process.env.FRACTAL_DATA_DIR || path.resolve(import.meta.dirname, "..", "dev-data");
const publicPort = Number(process.env.FRACTAL_PUBLIC_PORT || 8787);
const adminPort = Number(process.env.FRACTAL_ADMIN_PORT || 8788);

const runtime = await startServers({
  dataDir,
  distDir: path.resolve(import.meta.dirname, "..", "dist"),
  version: "dev",
  isDev: true,
  publicPort,
  adminPort,
});

runtime.events.on("message", (message) => {
  console.log(
    `[сообщение] ${message.from} (${message.fromIp || "?"}): ${message.text} [${message.importance}]`,
  );
});
runtime.events.on("sync", ({ added }) => {
  console.log(`[синхронизация] догнало сообщений: ${added}`);
});

console.log("");
console.log("  Звоните фракталу — сервер запущен");
console.log("  ─────────────────────────────────────────────");
for (const url of runtime.urls) console.log(`  Телефон:  ${url}`);
console.log(`  Админка:  http://127.0.0.1:${runtime.adminPort}/admin#/feed`);
console.log(`  Данные:   ${dataDir}`);
console.log("  Остановить: Ctrl+C");
console.log("");

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await runtime.close();
  process.exit(0);
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("uncaughtException", (error) => {
  console.error(error);
  stop();
});

// Чтобы процесс не завершился, пока живы таймеры, держим ссылку на runtime.
void os;
void fs;
