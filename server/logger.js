import fs from "node:fs";
import path from "node:path";
import util from "node:util";

const MAX_SIZE = 1024 * 1024;

export function createLogger(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try {
    size = fs.statSync(file).size;
  } catch {
    size = 0;
  }

  function rotate() {
    if (size < MAX_SIZE) return;
    try {
      fs.renameSync(file, `${file}.1`);
    } catch {
      /* noop */
    }
    size = 0;
  }

  function write(level, args) {
    const line = `[${new Date().toISOString()}] ${level} ${util.format(...args)}\n`;
    const buffer = Buffer.from(line, "utf8");
    try {
      rotate();
      fs.appendFileSync(file, buffer);
      size += buffer.length;
    } catch {
      /* лог не должен ронять приложение */
    }
    if (level === "ERROR") console.error(line.trimEnd());
    else if (process.env.FRACTAL_VERBOSE) console.log(line.trimEnd());
  }

  return {
    file,
    info: (...args) => write("INFO", args),
    warn: (...args) => write("WARN", args),
    error: (...args) => write("ERROR", args),
  };
}
