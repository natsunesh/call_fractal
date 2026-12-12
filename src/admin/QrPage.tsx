import { useEffect, useMemo, useState } from "react";
import type { AppState, QrResponse } from "../types";
import { adminGet, errorMessage } from "../lib/api";
import { copyText, shortUrl } from "../lib/format";
import type { ToastKind } from "../components/ui";
import {
  IconCopy,
  IconExternal,
  IconQr,
  IconShield,
  IconWifi,
} from "../components/icons";

interface Props {
  state: AppState;
  push: (text: string, kind?: ToastKind) => void;
}

interface HostChoice {
  label: string;
  url: string;
  self: boolean;
}

export function QrPage({ state, push }: Props) {
  const choices = useMemo<HostChoice[]>(() => {
    const list: HostChoice[] = state.self.urls.map((url, index) => ({
      label: index === 0 ? `Этот ПК · ${shortUrl(url)}` : `Этот ПК · ${shortUrl(url)}`,
      url,
      self: true,
    }));
    for (const host of state.hosts) {
      list.push({
        label: `${host.name} · ${shortUrl(host.url)}`,
        url: host.url,
        self: false,
      });
    }
    return list;
  }, [state.self.urls, state.hosts]);

  const [selected, setSelected] = useState(choices[0]?.url ?? "");
  const [qr, setQr] = useState<QrResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!choices.some((choice) => choice.url === selected)) {
      setSelected(choices[0]?.url ?? "");
    }
  }, [choices, selected]);

  useEffect(() => {
    if (!selected) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    adminGet<QrResponse>(`/qr?url=${encodeURIComponent(selected)}`)
      .then((response) => {
        if (!cancelled) setQr(response);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected, state.settings.accessCode, state.settings.id, retry]);

  const copyUrl = async (value: string) => {
    const ok = await copyText(value);
    push(ok ? "Ссылка скопирована" : "Не удалось скопировать", ok ? "ok" : "err");
  };

  const openInBrowser = () => {
    if (qr?.url) window.fractal?.openExternal(qr.url);
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">QR-код</h1>
          <p className="page-sub">
            Наведите камеру телефона — откроется страница отправки. Ничего
            устанавливать не нужно.
          </p>
        </div>
      </div>

      {choices.length > 1 && (
        <div className="host-tabs" style={{ marginBottom: 16, justifyContent: "flex-start" }}>
          {choices.map((choice) => (
            <button
              key={choice.url}
              type="button"
              className={`host-tab${choice.url === selected ? " active" : ""}`}
              onClick={() => setSelected(choice.url)}
            >
              {choice.label}
            </button>
          ))}
        </div>
      )}

      <div className="qr-layout">
        <div className="card qr-card">
          {loading && !qr ? (
            <div className="empty" style={{ border: "none", background: "none", padding: 40 }}>
              <div className="spinner" style={{ width: 24, height: 24 }} />
              <div>Рисуем QR-код…</div>
            </div>
          ) : error ? (
            <div className="empty" style={{ border: "none", background: "none" }}>
              <div className="empty-title">Не получилось</div>
              <div>{error}</div>
              <button
                type="button"
                className="btn"
                onClick={() => setRetry((value) => value + 1)}
              >
                Повторить
              </button>
            </div>
          ) : (
            qr && (
              <>
                <div className="qr-frame">
                  <img src={qr.dataUrl} alt="QR-код для отправки сообщений" />
                </div>
                <div className="qr-url">{shortUrl(qr.url)}</div>
                <div className="row" style={{ width: "100%" }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ flex: 1 }}
                    onClick={() => copyUrl(qr.url)}
                  >
                    <IconCopy size={16} /> Копировать
                  </button>
                  {window.fractal && (
                    <button
                      type="button"
                      className="btn"
                      style={{ flex: 1 }}
                      onClick={openInBrowser}
                    >
                      <IconExternal size={16} /> Открыть
                    </button>
                  )}
                </div>
                {state.settings.accessCode && (
                  <div className="hint" style={{ textAlign: "center" }}>
                    Код доступа уже вшит в ссылку — телефон подставит его сам.
                  </div>
                )}
              </>
            )
          )}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Как отправить сообщение</h2>
                <p className="card-sub">Три шага, без установки приложений</p>
              </div>
            </div>
            <div className="card-body">
              <ol className="steps">
                <li>
                  <span>
                    Подключите телефон к <strong>той же Wi-Fi сети</strong>, что и
                    этот компьютер.
                  </span>
                </li>
                <li>
                  <span>
                    Отсканируйте QR-код камерой. Если камера не умеет — откройте
                    ссылку вручную: <strong>{qr ? shortUrl(qr.url) : "…"}</strong>.
                  </span>
                </li>
                <li>
                  <span>
                    Напишите сообщение, выберите важность и нажмите{" "}
                    <strong>«Отправить»</strong>. Оно тут же всплывёт на всех хостах
                    со звуком.
                  </span>
                </li>
              </ol>

              <div className={`inline-note${state.settings.notifications.dnd ? " warn" : ""}`} style={{ marginTop: 18 }}>
                <IconWifi size={17} />
                <span>
                  {state.settings.notifications.dnd
                    ? "Сейчас включён режим «Не беспокоить»: сообщения придут, но без звука и всплывающих окон."
                    : "Сообщения принимаются, пока приложение запущено. Свёрнутое в трей — тоже."}
                </span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Адреса для ручного ввода</h2>
                <p className="card-sub">Если QR-код не подходит</p>
              </div>
            </div>
            <div className="card-body stack" style={{ gap: 10 }}>
              {choices.map((choice) => (
                <div className="url-row" key={choice.url}>
                  <input className="input" readOnly value={choice.url} />
                  <button
                    type="button"
                    className="btn icon"
                    title="Скопировать"
                    onClick={() => copyUrl(choice.url)}
                  >
                    <IconCopy size={16} />
                  </button>
                </div>
              ))}
              {state.settings.accessCode && (
                <div className="hint">
                  <IconShield size={13} style={{ verticalAlign: -2, marginRight: 5 }} />
                  Код доступа: <strong>{state.settings.accessCode}</strong>. Его можно
                  вписать на странице отправки вручную.
                </div>
              )}
            </div>
          </div>

          {choices.length === 1 && (
            <div className="inline-note">
              <IconQr size={17} />
              <span>
                Телефон и компьютер должны быть в одной сети. Если страница не
                открывается — проверьте, что брандмауэр Windows разрешает порт{" "}
                <strong>{state.self.publicPort}</strong> в частной сети.
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
