import { spawn } from "node:child_process";

let current = null;

/**
 * Проигрывает короткий WAV через встроенный Windows SoundPlayer.
 * Новый звук обрывает предыдущий, чтобы уведомления не наслаивались.
 */
export function playSound(file) {
  if (process.platform !== "win32" || !file) return;
  try {
    if (current) {
      try {
        current.kill();
      } catch {
        /* noop */
      }
      current = null;
    }
    const escaped = String(file).replace(/'/g, "''");
    const script = `(New-Object System.Media.SoundPlayer '${escaped}').PlaySync()`;
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", script],
      { windowsHide: true, stdio: "ignore" },
    );
    current = child;
    child.on("exit", () => {
      if (current === child) current = null;
    });
    child.on("error", () => {
      if (current === child) current = null;
    });
  } catch {
    /* звук не критичен */
  }
}
