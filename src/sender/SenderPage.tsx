import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Importance,
  OutgoingMessage,
  SenderConfig,
} from "../types";
import { ApiError, requestJson } from "../lib/api";
import { applyTheme, makeId } from "../lib/format";
import { BrandMark } from "../components/Brand";
import { FractalBackground } from "../components/FractalBackground";
import {
  IconAlert,
  IconCheck,
  IconRefresh,
  IconSend,
  IconWifi,
  IconWifiOff,
} from "../components/icons";

const QUEUE_KEY = "fractal.queue.v1";
const NAME_KEY = "fractal.name.v1";
const CODE_KEY = "fractal.code.v1";

const IMPORTANCE: { id: Importance; label: string; desc: string }[] = [
  { id: "normal", label: "Обычное", desc: "тихий сигнал" },
  { id: "important", label: "Важное", desc: "заметный звук" },
  { id: "urgent", label: "Срочное", desc: "напоминает" },
];

interface Queued extends OutgoingMessage {
  queuedAt: number;
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* приватный режим — очередь проживёт только до закрытия */
  }
}

function loadQueue(): Queued[] {
  const raw = readJson<unknown>(QUEUE_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (item): item is Queued =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as Queued).id === "string" &&
      typeof (item as Queued).text === "string",
  );
}

function saveQueue(queue: Queued[]): void {
  writeJson(QUEUE_KEY, queue.slice(-25));
}

function readInitialCode(): string {
  try {
    const hash = window.location.hash.replace(/^#/, "");
    if (hash) {
      const params = new URLSearchParams(hash);
      const fromHash = params.get("code") || params.get("access");
      if (fromHash) {
        localStorage.setItem(CODE_KEY, fromHash);
        history.replaceState(null, "", window.location.pathname + window.location.search);
        return fromHash;
      }
    }
    return localStorage.getItem(CODE_KEY) || "";
  } catch {
    return "";
  }
}

export function SenderPage() {
  const [config, setConfig] = useState<SenderConfig | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);

  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem(NAME_KEY) || "";
    } catch {
      return "";
    }
  });
  const [text, setText] = useState("");
  const [importance, setImportance] = useState<Importance>("normal");
  const [code, setCode] = useState(readInitialCode);
  const [showCode, setShowCode] = useState(false);

  const [queue, setQueue] = useState<Queued[]>(() => loadQueue());
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [codeError, setCodeError] = useState(false);
  const busyRef = useRef(false);
  const codeRef = useRef(code);

  codeRef.current = code;

  const queueCount = queue.length;
  const hostName = (() => {
    if (!config) return "";
    const origin = window.location.origin;
    const match = config.hosts.find((host) => host.url.replace(/\/+$/, "") === origin);
    return match?.name || config.hosts[0]?.name || "";
  })();

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    try {
      const data = await requestJson<SenderConfig>("/api/config", { cache: "no-store" } as RequestInit, 8000);
      setConfig(data);
      setConfigError(null);
      applyTheme(data.theme);
      if (data.accessRequired) setShowCode(true);
    } catch (error) {
      setConfigError(
        error instanceof Error && error.name === "AbortError"
          ? "Хост не отвечает"
          : "Не удалось связаться с хостом",
      );
    } finally {
      setLoadingConfig(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void loadConfig();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [loadConfig]);

  useEffect(() => {
    document.title = hostName ? `Написать на «${hostName}»` : "Звоните фракталу";
  }, [hostName]);

  useEffect(() => {
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      /* noop */
    }
  }, [name]);

  useEffect(() => {
    try {
      localStorage.setItem(CODE_KEY, code);
    } catch {
      /* noop */
    }
  }, [code]);

  const commitQueue = useCallback((next: Queued[]) => {
    setQueue(next);
    saveQueue(next);
  }, []);

  /**
   * Убирает из очереди только одно сообщение, перечитывая её из localStorage.
   * Так параллельная отправка не затрёт сообщения, добавленные в этот момент.
   */
  const dropQueued = useCallback(
    (id: string) => {
      const next = loadQueue().filter((entry) => entry.id !== id);
      commitQueue(next);
      return next;
    },
    [commitQueue],
  );

  const postOne = useCallback(async (item: Queued) => {
    const headers: Record<string, string> = {};
    const access = codeRef.current.trim();
    if (access) headers["X-Access-Code"] = access;
    return requestJson<{ ok: boolean; id: string; duplicate?: boolean }>(
      "/api/messages",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          id: item.id,
          text: item.text,
          from: item.from,
          importance: item.importance,
          createdAt: item.createdAt,
        }),
      },
      10_000,
    );
  }, []);

  const flush = useCallback(
    async () => {
      if (busyRef.current) return;
      const current = loadQueue();
      if (current.length === 0) return;
      busyRef.current = true;
      let delivered = 0;
      const deliveredTexts = new Set<string>();
      try {
        for (const item of current) {
          try {
            await postOne(item);
            delivered += 1;
            deliveredTexts.add(item.text.trim());
            dropQueued(item.id);
            setCodeError(false);
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
              setCodeError(true);
              setShowCode(true);
              setStatus("Нужен код доступа — впишите его и попробуйте снова.");
              break;
            }
            if (error instanceof ApiError && error.status === 400) {
              dropQueued(item.id);
              continue;
            }
            if (error instanceof ApiError && error.status === 429) {
              setStatus("Хост просит подождать: слишком много сообщений подряд.");
              break;
            }
            setStatus("Хост не отвечает. Сообщение сохранено и отправится автоматически.");
            break;
          }
        }
      } finally {
        busyRef.current = false;
        if (delivered > 0) {
          setSent(true);
          setStatus(null);
          // Если в поле остался текст только что доставленного сообщения — очищаем.
          setText((value) => (deliveredTexts.has(value.trim()) ? "" : value));
        }
        setQueue(loadQueue());
      }
    },
    [dropQueued, postOne],
  );

  useEffect(() => {
    const retry = () => {
      if (loadQueue().length > 0) void flush();
    };
    retry();
    const timer = window.setInterval(retry, 5_000);
    const onOnline = () => retry();
    const onVisible = () => {
      if (document.visibilityState === "visible") retry();
    };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flush]);

  const submit = async () => {
    const clean = text.trim();
    if (!clean || sending) return;
    const item: Queued = {
      id: makeId(),
      text: clean.slice(0, 500),
      from: name.trim().slice(0, 40) || "Гость",
      importance,
      createdAt: Date.now(),
      queuedAt: Date.now(),
    };
    const next = [...loadQueue(), item].slice(-25);
    commitQueue(next);
    setSending(true);
    setStatus(null);
    setSent(false);
    try {
      await postOne(item);
      const remaining = dropQueued(item.id);
      setSent(true);
      setText("");
      setCodeError(false);
      setStatus(remaining.length > 0 ? "Предыдущие сообщения ещё в очереди — отправим их следом." : null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setCodeError(true);
        setShowCode(true);
        setStatus("Неверный код доступа. Проверьте его и отправьте ещё раз.");
      } else if (error instanceof ApiError && error.status === 429) {
        setStatus("Слишком часто. Подождите полминуты — сообщение в очереди.");
      } else if (error instanceof ApiError && error.status === 400) {
        setStatus("Хост не принял сообщение. Проверьте текст и попробуйте снова.");
        dropQueued(item.id);
      } else {
        setStatus("Хост недоступен. Сообщение сохранено на этой странице и отправится автоматически, пока она открыта.");
      }
    } finally {
      setSending(false);
    }
  };

  if (loadingConfig && !config) {
    return (
      <div className="sender">
        <div className="offline-screen" style={{ marginTop: "18vh" }}>
          <span className="spinner" style={{ width: 26, height: 26 }} />
          <h2>Ищем фрактал…</h2>
          <p>Соединяемся с хостом в локальной сети.</p>
        </div>
      </div>
    );
  }

  if (!config) {
    return (
      <div className="sender">
        <div className="sender-wrap">
          <div className="sender-head">
            <BrandMark compact />
          </div>
          <div className="card offline-screen">
            <div className="empty-art">
              <IconWifiOff size={38} />
            </div>
            <h2>Хост не отвечает</h2>
            <p>
              {configError || "Проверьте, что компьютер включён и приложение запущено."}{" "}
              Убедитесь, что телефон в той же Wi-Fi сети.
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() => void loadConfig()}
              disabled={loadingConfig}
            >
              {loadingConfig ? <span className="spinner" /> : <IconRefresh size={16} />}
              Попробовать снова
            </button>
          </div>
        </div>
      </div>
    );
  }

  const remaining = 500 - text.length;

  return (
    <div className="sender">
      <FractalBackground theme={config.theme} name={hostName} />
      <div className="sender-wrap">
        <div className="sender-head">
          <BrandMark compact />
          <span className="spacer" style={{ flex: 1 }} />
          <span className="pill online">
            <span className="dot" />
            {hostName || "хост на связи"}
          </span>
        </div>

        {sent && queueCount === 0 ? (
          <div className="card sent-state">
            <div className="sent-icon">
              <IconCheck size={34} />
            </div>
            <h2>Отправлено</h2>
            <p>
              Сообщение уже на компьютере{hostName ? ` «${hostName}»` : ""}. Оно
              появится в ленте со звуком и всплывающим окном.
            </p>
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setSent(false);
                setStatus(null);
              }}
            >
              <IconSend size={16} /> Написать ещё
            </button>
          </div>
        ) : (
          <div className="card sender-card">
            <div className="sender-hero">
              <h1>Сообщение на компьютер</h1>
              <p>
                Хост{hostName ? ` «${hostName}»` : ""} покажет его на экране. Ответить
                нельзя — это односторонний вестник.
              </p>
            </div>

            <div className="field">
              <label className="field-label" htmlFor="from">
                От кого <span className="optional">(необязательно)</span>
              </label>
              <input
                id="from"
                className="input"
                value={name}
                maxLength={40}
                placeholder={config.clientIp ? `Гость · ${config.clientIp}` : "Ваше имя"}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
              />
              {config.clientIp && (
                <span className="hint">
                  IP определится автоматически: {config.clientIp}. Имя можно изменить.
                </span>
              )}
            </div>

            <div className="field">
              <label className="field-label" htmlFor="message">
                Сообщение
              </label>
              <textarea
                id="message"
                className="textarea"
                value={text}
                maxLength={500}
                placeholder="Например: я у подъезда, откройте дверь"
                onChange={(event) => setText(event.target.value)}
                enterKeyHint="send"
              />
              <span className={`counter${remaining < 60 ? " warn" : ""}`}>
                {text.length} / 500
              </span>
            </div>

            <div className="field">
              <span className="field-label">Насколько срочно</span>
              <div className="importance" role="radiogroup" aria-label="Важность">
                {IMPORTANCE.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    role="radio"
                    aria-checked={importance === option.id}
                    className={`importance-option${importance === option.id ? " active" : ""}`}
                    data-level={option.id}
                    onClick={() => setImportance(option.id)}
                  >
                    <span className="imp-name">{option.label}</span>
                    <span className="imp-desc">{option.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            {(showCode || config.accessRequired || codeError) && (
              <div className="field">
                <label className="field-label" htmlFor="access">
                  Код доступа
                </label>
                <input
                  id="access"
                  className="input"
                  value={code}
                  maxLength={16}
                  placeholder="например, K7M2QX"
                  style={codeError ? { borderColor: "var(--danger)" } : undefined}
                  onChange={(event) => {
                    setCode(event.target.value.replace(/[^A-Za-z0-9]/g, ""));
                    setCodeError(false);
                  }}
                />
                <span className={`hint${codeError ? " warn" : ""}`}>
                  {codeError
                    ? "Код не подошёл. Он показан на компьютере в разделе «QR-код»."
                    : "Если хост требует код, впишите его здесь. Обычно он уже подставлен из QR."}
                </span>
              </div>
            )}

            {status && (
              <div className="offline-note">
                <IconAlert size={17} />
                <span>{status}</span>
              </div>
            )}

            <button
              type="button"
              className="send-btn"
              onClick={submit}
              disabled={!text.trim() || sending}
            >
              {sending ? <span className="spinner" /> : <IconSend size={19} />}
              {sending ? "Отправляем…" : "Отправить"}
            </button>

            {queueCount > 0 && (
              <div className="queue-bar">
                <IconWifiOff size={13} />
                <span>
                  В очереди: {queueCount}. Отправим автоматически, пока страница открыта.
                </span>
                <span className="spacer" />
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => void flush()}
                  disabled={sending}
                >
                  <IconRefresh size={13} /> Сейчас
                </button>
              </div>
            )}

            <div className="queue-bar">
              <IconWifi size={13} />
              <span>
                {config.accessRequired
                  ? "Доступ по коду включён"
                  : "Открыто для всех в этой Wi-Fi сети"}
              </span>
            </div>
          </div>
        )}

        <div className="sender-foot">
          Сообщение хранится только на компьютере в вашей сети. Не закрывайте
          страницу, пока оно не отправится, — очередь живёт в этом браузере.
        </div>
      </div>
    </div>
  );
}
