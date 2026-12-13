import { useCallback, useEffect, useState } from "react";
import type { UpdateStatus } from "../types";
import { IconAlert, IconCheck, IconRefresh, IconRestart, IconSparkles } from "../components/icons";

function checkedTime(value: number | null): string {
  if (!value) return "";
  return new Date(value).toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function UpdatePanel() {
  const bridge = window.fractal;
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.updateStatus().then((value) => {
      if (alive && value) setStatus(value);
    });
    const unsubscribe = bridge.onUpdateStatus((value) => setStatus(value));
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [bridge]);

  const check = useCallback(async () => {
    if (!bridge) return;
    setBusy(true);
    try {
      const next = await bridge.checkUpdates();
      if (next) setStatus(next);
    } finally {
      setBusy(false);
    }
  }, [bridge]);

  const install = useCallback(() => {
    void bridge?.installUpdate();
  }, [bridge]);

  if (!bridge) {
    return (
      <div className="update-panel">
        <div className="field-label">Обновления</div>
        <div className="hint">
          Проверка обновлений доступна в приложении на этом компьютере. В браузере
          установить новую версию нельзя.
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div className="update-panel">
        <div className="field-label">Обновления</div>
        <div className="hint">
          <span className="spinner" /> Проверяем состояние обновлений…
        </div>
      </div>
    );
  }

  const state = status.state;
  const checked = checkedTime(status.checkedAt);

  let text: string;
  switch (state) {
    case "unsupported":
      text =
        status.reason === "dev"
          ? `Проверка обновлений работает в установленной версии. В dev-режиме она отключена. Текущая версия — ${status.current}.`
          : `Portable-версия не обновляется автоматически. Текущая версия — ${status.current}.`;
      break;
    case "idle":
      text = `Текущая версия — ${status.current}. Проверим обновления автоматически через несколько секунд после запуска.`;
      break;
    case "checking":
      text = "Проверяем, не вышла ли новая версия…";
      break;
    case "current":
      text = `Установлена последняя версия — ${status.current}${checked ? `, проверено в ${checked}` : ""}.`;
      break;
    case "available":
      text = `Найдена версия ${status.version}. Скачиваем обновление…`;
      break;
    case "downloading":
      text = `Скачиваем версию ${status.version}… ${status.percent}%`;
      break;
    case "downloaded":
      text = `Версия ${status.version} скачана. Перезапустите приложение, чтобы обновиться.`;
      break;
    case "error":
      text = status.error || "Не удалось проверить обновления.";
      break;
    default:
      text = "";
  }

  const progress =
    state === "available" || state === "downloading"
      ? Math.min(100, Math.max(0, status.percent))
      : null;

  return (
    <div className="update-panel">
      <div className="row" style={{ alignItems: "flex-start", gap: 12 }}>
        <div style={{ flex: 1, minWidth: 180 }}>
          <div className="field-label">Обновления</div>
          <div className={`hint${state === "error" ? " warn" : ""}`}>{text}</div>
        </div>

        {state === "downloaded" ? (
          <button type="button" className="btn primary" onClick={install}>
            <IconRestart size={16} /> Перезапустить и обновить
          </button>
        ) : (
          <button
            type="button"
            className="btn small"
            onClick={() => void check()}
            disabled={busy || state === "checking" || state === "downloading" || state === "unsupported"}
          >
            {busy || state === "checking" ? <span className="spinner" /> : <IconRefresh size={14} />}
            Проверить обновления
          </button>
        )}
      </div>

      {progress !== null && (
        <div
          className="update-progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <span style={{ width: `${progress}%` }} />
        </div>
      )}

      {state === "current" && (
        <div className="hint">
          <IconCheck size={14} /> Автообновление включено: приложение проверяет релизы
          при запуске и каждые 4 часа.
        </div>
      )}

      {state === "unsupported" && status.reason === "portable" && (
        <div className="hint">
          <IconAlert size={14} /> Portable-версию обновляйте вручную: скачайте новый
          файл из GitHub Releases.
        </div>
      )}

      {(state === "available" || state === "downloading") && (
        <div className="hint">
          <IconSparkles size={14} /> Обновление загрузится в фоне, работе приёма
          сообщений это не помешает.
        </div>
      )}
    </div>
  );
}
