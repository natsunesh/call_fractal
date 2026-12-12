import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServers } from "../server/index.js";

/**
 * Проверка API без графического интерфейса: запускается в CI и локально
 * командой `npm run smoke`. Не требует Electron и рабочего стола.
 */
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "call_fractal-smoke-"));
const dataDir = path.join(temp, "data");
const distDir = path.resolve(import.meta.dirname, "..", "dist");
let runtime;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function json(url, init) {
  const response = await fetch(url, init);
  const data = await response.json().catch(() => null);
  return { status: response.status, data };
}

try {
  runtime = await startServers({
    dataDir,
    distDir,
    version: "smoke",
    isDev: true,
    publicPort: 0,
    adminPort: 0,
  });

  const base = `http://127.0.0.1:${runtime.publicPort}`;
  const admin = `http://127.0.0.1:${runtime.adminPort}`;

  const health = await json(`${base}/api/health`);
  assert(health.status === 200 && health.data.ok, "health не отвечает");
  assert(health.data.app === "call_fractal", "health: неверное приложение");

  const config = await json(`${base}/api/config`);
  assert(config.status === 200 && Array.isArray(config.data.hosts), "config сломан");

  const payload = {
    id: "smoke-message-1",
    text: "Проверка дымом: сообщение должно дойти.",
    from: "Smoke",
    importance: "important",
  };
  const first = await json(`${base}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert(first.status === 200 && first.data.ok, "сообщение не принято");
  assert(first.data.duplicate === false, "первое сообщение посчитано дублем");

  // Защита от флуда не пропускает два запроса чаще, чем раз в 350 мс.
  await new Promise((resolve) => setTimeout(resolve, 500));

  const second = await json(`${base}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert(second.status === 200 && second.data.duplicate === true, "дубль не отсечён");

  const state = await json(`${admin}/admin-api/state`);
  assert(state.status === 200, "админка не отвечает");
  assert(state.data.messages.length === 1, "сообщение не сохранилось");
  assert(state.data.messages[0].importance === "important", "важность потерялась");

  const qr = await json(`${admin}/admin-api/qr`);
  assert(qr.status === 200 && qr.data.dataUrl.startsWith("data:image/png"), "QR не создан");

  const done = await json(`${admin}/admin-api/messages/done-all`, { method: "POST" });
  assert(done.status === 200 && done.data.count === 1, "«Сделано всё» не сработало");

  const after = await json(`${admin}/admin-api/state`);
  assert(after.data.messages.length === 0, "сообщение осталось после «Сделано»");

  await new Promise((resolve) => setTimeout(resolve, 500));

  const duplicateAfterDone = await json(`${base}/api/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  assert(duplicateAfterDone.data.duplicate === true, "удалённое сообщение вернулось");

  console.log(
    JSON.stringify({
      ok: true,
      version: "smoke",
      publicPort: runtime.publicPort,
      adminPort: runtime.adminPort,
      checks: 9,
    }),
  );
} catch (error) {
  console.error("SMOKE FAILED:", error?.message || error);
  process.exitCode = 1;
} finally {
  try {
    await runtime?.close();
  } catch {
    /* noop */
  }
  try {
    fs.rmSync(temp, { recursive: true, force: true });
  } catch {
    /* noop */
  }
}
