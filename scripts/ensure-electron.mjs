import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * npm 11 умеет блокировать install-скрипты зависимостей (allow-scripts).
 * Из-за этого electron может остаться без своего бинарника. Этот postinstall
 * запускает установку вручную, чтобы `npm install` работал без лишних команд.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electronDir = path.join(root, "node_modules", "electron");

if (!fs.existsSync(electronDir)) {
  process.exit(0);
}

const installScript = path.join(electronDir, "install.js");
if (!fs.existsSync(installScript)) {
  process.exit(0);
}

let relative = process.platform === "darwin"
  ? "Electron.app/Contents/MacOS/Electron"
  : process.platform === "win32"
    ? "electron.exe"
    : "electron";

try {
  const fromFile = fs.readFileSync(path.join(electronDir, "path.txt"), "utf8").trim();
  if (fromFile) relative = fromFile;
} catch {
  /* path.txt появится после установки */
}

const binary = path.join(electronDir, "dist", ...relative.split(/[\\/]/));
if (fs.existsSync(binary)) {
  process.exit(0);
}

console.log("[postinstall] electron: бинарник не найден, устанавливаю…");
const env = { ...process.env };
delete env.ELECTRON_SKIP_BINARY_DOWNLOAD;
const result = spawnSync(process.execPath, [installScript], {
  cwd: electronDir,
  stdio: "inherit",
  env,
});

if (result.status !== 0) {
  console.error(
    "[postinstall] Не удалось установить Electron. Проверьте интернет и запустите: npm rebuild electron",
  );
  process.exit(result.status ?? 1);
}

console.log("[postinstall] electron готов.");
