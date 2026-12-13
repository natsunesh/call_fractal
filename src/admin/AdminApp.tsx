import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AppState } from "../types";
import { adminGet, errorMessage } from "../lib/api";
import { applyTheme, plural } from "../lib/format";
import { Toaster, useToasts } from "../components/ui";
import { BrandMark } from "../components/Brand";
import { FractalBackground } from "../components/FractalBackground";
import {
  IconInbox,
  IconQr,
  IconSettings,
  IconWifi,
  IconWifiOff,
} from "../components/icons";
import { FeedPage } from "./FeedPage";
import { QrPage } from "./QrPage";
import { SettingsPage } from "./SettingsPage";

export type Route = "feed" | "qr" | "settings";

const ROUTE_TITLE: Record<Route, string> = {
  feed: "Лента сообщений",
  qr: "QR-код для телефона",
  settings: "Настройки",
};

function parseRoute(): Route {
  const hash = window.location.hash.replace(/^#\/?/, "").split("?")[0];
  if (hash.startsWith("qr")) return "qr";
  if (hash.startsWith("settings")) return "settings";
  return "feed";
}

function setRoute(route: Route) {
  const next = `#/${route}`;
  if (window.location.hash !== next) window.location.hash = next;
}

export function AdminApp() {
  const [route, setRouteState] = useState<Route>(parseRoute);
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { toasts, push, remove } = useToasts();
  const stateRef = useRef<AppState | null>(null);

  stateRef.current = state;

  const refresh = useCallback(async (silent = false) => {
    try {
      const data = await adminGet<AppState>("/state");
      setState(data);
      setError(null);
    } catch (err) {
      if (!stateRef.current) setError(errorMessage(err));
      if (!silent) push(errorMessage(err), "err");
    } finally {
      setLoading(false);
    }
  }, [push]);

  useEffect(() => {
    void refresh(true);
    const timer = window.setInterval(() => void refresh(true), 20_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refresh]);

  useEffect(() => {
    const onHash = () => setRouteState(parseRoute());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    const unsubscribeState = window.fractal?.onStateChanged(() => void refresh(true));
    const unsubscribeNavigate = window.fractal?.onNavigate((target) => {
      const clean = target.replace(/^\/|^#\/?/, "");
      if (clean === "qr" || clean === "settings" || clean === "feed") setRoute(clean);
    });
    return () => {
      unsubscribeState?.();
      unsubscribeNavigate?.();
    };
  }, [refresh]);

  useEffect(() => {
    if (state) applyTheme(state.settings.theme);
  }, [state?.settings.theme, state?.settings.id]);

  useEffect(() => {
    document.title =
      route === "feed"
        ? "Звоните фракталу"
        : `${ROUTE_TITLE[route]} — Звоните фракталу`;
  }, [route]);

  const pending = state?.messages.length ?? 0;
  const urgentCount = useMemo(
    () => state?.messages.filter((message) => message.importance === "urgent").length ?? 0,
    [state?.messages],
  );

  const navigate = (next: Route) => {
    setRoute(next);
    setRouteState(next);
  };

  if (!state) {
    return (
      <div className="admin-shell">
        <div />
        <div className="main">
          <div className="page" style={{ display: "grid", placeItems: "center" }}>
            {loading && !error ? (
              <div className="empty" style={{ border: "none", background: "none" }}>
                <div className="spinner" style={{ width: 26, height: 26 }} />
                <div className="empty-title">Запускаем фрактал…</div>
                <div>Секунду — приложение поднимает локальный сервер.</div>
              </div>
            ) : (
              <div className="empty" style={{ maxWidth: 520 }}>
                <div className="empty-art">
                  <IconWifiOff size={38} />
                </div>
                <div className="empty-title">Нет связи с приложением</div>
                <div>{error || "Локальный сервер не отвечает."}</div>
                <div className="row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      setLoading(true);
                      setError(null);
                      void refresh();
                    }}
                  >
                    Повторить
                  </button>
                </div>
                <div className="hint" style={{ marginTop: 4 }}>
                  Если вы открыли админку в обычном браузере, запустите приложение
                  командой <code>npm run dev</code> или установленным ярлыком.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <BrandMark compact />
        </div>

        <div className={`sidebar-status${state.settings.notifications.dnd ? " muted" : ""}`}>
          <div>
            <span className="dot" />
            <strong>{state.settings.notifications.dnd ? "Не беспокоить" : "Приём включён"}</strong>
          </div>
          <div style={{ overflowWrap: "anywhere" }}>
            {state.self.urls[0]?.replace(/^https?:\/\//, "") || `порт ${state.self.publicPort}`}
          </div>
          <div>
            {state.stats.onlineHosts > 0
              ? `Хостов на связи: ${state.stats.onlineHosts}`
              : "Других хостов нет"}
          </div>
        </div>

        <nav className="nav" aria-label="Разделы">
          <button
            type="button"
            className={`nav-item${route === "feed" ? " active" : ""}`}
            onClick={() => navigate("feed")}
          >
            <IconInbox size={19} />
            <span className="nav-label">Лента</span>
            {pending > 0 && (
              <span className={`nav-badge${urgentCount > 0 ? " urgent" : ""}`}>{pending}</span>
            )}
          </button>
          <button
            type="button"
            className={`nav-item${route === "qr" ? " active" : ""}`}
            onClick={() => navigate("qr")}
          >
            <IconQr size={19} />
            <span className="nav-label">QR-код</span>
          </button>
          <button
            type="button"
            className={`nav-item${route === "settings" ? " active" : ""}`}
            onClick={() => navigate("settings")}
          >
            <IconSettings size={19} />
            <span className="nav-label">Настройки</span>
          </button>
        </nav>

        {state.settings.notifications.dnd && (
          <div className="dnd-chip">
            <IconWifi size={15} /> Режим тишины
          </div>
        )}

        <div className="sidebar-foot">
          <div className="foot-row">
            <span>{state.settings.name}</span>
            <span>v{state.app.version}</span>
          </div>
          <div className="foot-row">
            <span>{state.self.isMain ? "Главный хост" : "Дополнительный хост"}</span>
            <span>
              {pending > 0
                ? `${pending} ${plural(pending, "сообщение", "сообщения", "сообщений")}`
                : "тишина"}
            </span>
          </div>
        </div>
      </aside>

      <main className="main">
        <FractalBackground theme={state.settings.theme} name={state.settings.name} />
        <header className="topbar">
          <span className="brand-sub" style={{ letterSpacing: "1.4px", textTransform: "uppercase" }}>
            Звоните фракталу
          </span>
          <span className="spacer" />
          <span className={`pill${state.settings.notifications.dnd ? " offline" : " online"}`}>
            <span className="dot" />
            {state.settings.notifications.dnd ? "Тишина" : "На связи"}
          </span>
          <span className="pill">
            <IconWifi size={12} />
            {state.self.publicPort}
          </span>
        </header>

        {route === "feed" && (
          <FeedPage state={state} refresh={() => refresh()} push={push} />
        )}
        {route === "qr" && <QrPage state={state} push={push} />}
        {route === "settings" && (
          <SettingsPage state={state} refresh={() => refresh()} push={push} />
        )}
      </main>

      <Toaster toasts={toasts} onClose={remove} />
    </div>
  );
}
