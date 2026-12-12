import { useState } from "react";
import type { AppState, Message } from "../types";
import { adminSend, errorMessage } from "../lib/api";
import { fullTime, plural, timeAgo } from "../lib/format";
import { ImportancePill, EmptyState, type ToastKind } from "../components/ui";
import {
  IconCheck,
  IconCheckAll,
  IconClock,
  IconInbox,
  IconRefresh,
  IconWifiOff,
} from "../components/icons";

interface Props {
  state: AppState;
  refresh: () => Promise<void>;
  push: (text: string, kind?: ToastKind) => void;
}

export function FeedPage({ state, refresh, push }: Props) {
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [clearing, setClearing] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const messages = state.messages;

  const markDone = async (message: Message) => {
    setBusy((current) => new Set(current).add(message.id));
    try {
      await adminSend(`/messages/${encodeURIComponent(message.id)}/done`);
      await refresh();
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setBusy((current) => {
        const next = new Set(current);
        next.delete(message.id);
        return next;
      });
    }
  };

  const markAllDone = async () => {
    if (messages.length === 0 || clearing) return;
    setClearing(true);
    try {
      const result = await adminSend<{ ok: boolean; count: number }>("/messages/done-all");
      await refresh();
      push(
        result.count > 0
          ? `Отмечено: ${result.count}. Сообщения убраны на всех хостах.`
          : "Новых сообщений не было.",
        "ok",
      );
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setClearing(false);
    }
  };

  const manualRefresh = async () => {
    setRefreshing(true);
    try {
      await adminSend("/hosts/sync");
      await refresh();
    } catch {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Лента</h1>
          <p className="page-sub">
            {messages.length > 0
              ? `${messages.length} ${plural(messages.length, "сообщение", "сообщения", "сообщений")} ждут внимания`
              : "Новые сообщения появятся здесь мгновенно"}
          </p>
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn ghost icon"
            title="Проверить хосты и синхронизировать"
            aria-label="Синхронизировать"
            onClick={manualRefresh}
            disabled={refreshing}
          >
            {refreshing ? <span className="spinner" /> : <IconRefresh size={17} />}
          </button>
          <button
            type="button"
            className="btn"
            onClick={markAllDone}
            disabled={messages.length === 0 || clearing}
          >
            {clearing ? <span className="spinner" /> : <IconCheckAll size={17} />}
            Сделано всё
          </button>
        </div>
      </div>

      {state.settings.notifications.dnd && (
        <div className="inline-note warn" style={{ marginBottom: 16 }}>
          <IconWifiOff size={17} />
          <span>
            <strong>Режим «Не беспокоить».</strong> Сообщения приходят и остаются в
            ленте, но звук и всплывающие уведомления отключены.
          </span>
        </div>
      )}

      {messages.length === 0 ? (
        <EmptyState
          icon={<IconInbox size={40} />}
          title="Пока тишина"
          text="Откройте QR-код, отсканируйте его телефоном и отправьте первое сообщение. Оно появится здесь за пару секунд."
        >
          <button
            type="button"
            className="btn primary"
            style={{ marginTop: 6 }}
            onClick={() => {
              window.location.hash = "#/qr";
            }}
          >
            Показать QR-код
          </button>
        </EmptyState>
      ) : (
        <div className="messages">
          {messages.map((message) => (
            <article
              key={message.id}
              className={`message${message.importance !== "normal" ? ` ${message.importance}` : ""}`}
            >
              <div className="message-body">
                <div className="message-text">{message.text}</div>
                <div className="message-meta">
                  <span className="message-from">{message.from}</span>
                  {message.fromIp && (
                    <span className="message-ip" title="IP отправителя">
                      {message.fromIp}
                    </span>
                  )}
                  <span title={fullTime(message.createdAt)}>
                    <IconClock size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                    {timeAgo(message.createdAt)}
                  </span>
                  <ImportancePill importance={message.importance} />
                  {message.source === "peer" && <span className="pill">с другого хоста</span>}
                </div>
              </div>
              <div className="message-actions">
                <button
                  type="button"
                  className="btn done-btn"
                  onClick={() => markDone(message)}
                  disabled={busy.has(message.id)}
                >
                  {busy.has(message.id) ? <span className="spinner" /> : <IconCheck size={16} />}
                  Сделано
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
