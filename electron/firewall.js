import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TCP_NAME = "Zovite Fraktalu TCP";
const UDP_NAME = "Zovite Fraktalu UDP";

function run(file, args, timeout = 60_000) {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { windowsHide: true, timeout },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          code: error?.code ?? 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
        });
      },
    );
  });
}

async function hasRule(name) {
  const result = await run("netsh", [
    "advfirewall",
    "firewall",
    "show",
    "rule",
    `name=${name}`,
  ]);
  return result.ok;
}

/**
 * Добавляет входящие правила брандмауэра Windows для TCP и UDP.
 * Требует подтверждения UAC — показываем системный запрос.
 */
export async function ensureFirewallRule({ port, udpPort }) {
  if (process.platform !== "win32") {
    return { ok: false, message: "Автоматическое правило доступно только в Windows." };
  }

  if ((await hasRule(TCP_NAME)) && (await hasRule(UDP_NAME))) {
    return { ok: true, message: "Доступ в локальную сеть уже открыт." };
  }

  const script = `$ErrorActionPreference = 'Stop'
netsh advfirewall firewall delete rule name="${TCP_NAME}" | Out-Null
netsh advfirewall firewall delete rule name="${UDP_NAME}" | Out-Null
netsh advfirewall firewall add rule name="${TCP_NAME}" dir=in action=allow protocol=TCP localport=${port} profile=private,domain | Out-Null
netsh advfirewall firewall add rule name="${UDP_NAME}" dir=in action=allow protocol=UDP localport=${udpPort} profile=private,domain | Out-Null
`;
  const scriptPath = path.join(
    os.tmpdir(),
    `zovite-fraktalu-firewall-${process.pid}.ps1`,
  );
  fs.writeFileSync(scriptPath, `\ufeff${script}`, "utf8");

  const outer = `$p = Start-Process -Verb RunAs -FilePath powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','${scriptPath.replace(/'/g, "''")}' -Wait -PassThru; exit $p.ExitCode`;
  const elevated = await run(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", outer],
    120_000,
  );

  try {
    fs.unlinkSync(scriptPath);
  } catch {
    /* noop */
  }

  const tcpOk = await hasRule(TCP_NAME);
  const udpOk = await hasRule(UDP_NAME);
  if (tcpOk && udpOk) {
    return {
      ok: true,
      message: `Готово: порт ${port} (TCP) и ${udpPort} (UDP) открыты для частной сети.`,
    };
  }

  return {
    ok: false,
    message:
      elevated.ok
        ? "Правило не появилось. Возможно, запрос UAC был отменён."
        : `Не удалось добавить правило. Разрешите вручную порт ${port} TCP и ${udpPort} UDP в брандмауэре Windows (частная сеть).`,
  };
}
