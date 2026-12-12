import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Importance } from "../types";
import { IMPORTANCE_LABEL } from "../lib/format";
import {
  IconAlert,
  IconCheck,
  IconInfo,
  IconX,
} from "./icons";

/* ── переключатель ─────────────────────────────────────────────────────────── */

export function Toggle({
  checked,
  onChange,
  name,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  name: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <label className="switch" style={disabled ? { opacity: 0.55, cursor: "default" } : undefined}>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="track" />
      <span className="switch-text">
        <span className="switch-name">{name}</span>
        {description && <span className="switch-desc">{description}</span>}
      </span>
    </label>
  );
}

/* ── важность ──────────────────────────────────────────────────────────────── */

export function ImportancePill({ importance }: { importance: Importance }) {
  if (importance === "normal") return null;
  return <span className={`pill ${importance}`}>{IMPORTANCE_LABEL[importance]}</span>;
}

/* ── тосты ─────────────────────────────────────────────────────────────────── */

export type ToastKind = "ok" | "err" | "info";

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const counter = useRef(0);
  const timers = useRef<number[]>([]);

  const remove = useCallback((id: number) => {
    setToasts((list) => list.filter((toast) => toast.id !== id));
  }, []);

  const push = useCallback(
    (text: string, kind: ToastKind = "info", ttl = 4200) => {
      counter.current += 1;
      const id = counter.current;
      setToasts((list) => [...list.slice(-3), { id, kind, text }]);
      const timer = window.setTimeout(() => remove(id), ttl);
      timers.current.push(timer);
      return id;
    },
    [remove],
  );

  useEffect(() => {
    return () => {
      for (const timer of timers.current) window.clearTimeout(timer);
    };
  }, []);

  return { toasts, push, remove };
}

export function Toaster({
  toasts,
  onClose,
}: {
  toasts: ToastItem[];
  onClose: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.kind}`}>
          <span className="toast-icon">
            {toast.kind === "ok" ? (
              <IconCheck size={17} />
            ) : toast.kind === "err" ? (
              <IconAlert size={17} />
            ) : (
              <IconInfo size={17} />
            )}
          </span>
          <span className="toast-text">{toast.text}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Закрыть"
            onClick={() => onClose(toast.id)}
          >
            <IconX size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ── пустое состояние ─────────────────────────────────────────────────────── */

export function EmptyState({
  title,
  text,
  icon,
  children,
}: {
  title: string;
  text: string;
  icon: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-art">{icon}</div>
      <div className="empty-title">{title}</div>
      <div>{text}</div>
      {children}
    </div>
  );
}
