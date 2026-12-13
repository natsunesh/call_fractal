import { useEffect, useState } from "react";
import type {
  AppState,
  DiscoveredHost,
  Importance,
  ThemeName,
} from "../types";
import { adminGet, adminSend, errorMessage } from "../lib/api";
import { applyTheme, plural, shortUrl, THEME_LABEL } from "../lib/format";
import type { ToastKind } from "../components/ui";
import { Toggle } from "../components/ui";
import { GITHUB_URL } from "../config";
import { UpdatePanel } from "./UpdatePanel";
import {
  IconAlert,
  IconBell,
  IconCopy,
  IconExternal,
  IconFile,
  IconFolder,
  IconMonitor,
  IconPlus,
  IconPower,
  IconQr,
  IconRadar,
  IconRefresh,
  IconRestart,
  IconSettings,
  IconShield,
  IconSparkles,
  IconTrash,
  IconWifi,
} from "../components/icons";

interface Props {
  state: AppState;
  refresh: () => Promise<void>;
  push: (text: string, kind?: ToastKind) => void;
}

const THEMES: { id: ThemeName; desc: string }[] = [
  { id: "fractal", desc: "Тёмный изумруд, живой фрактал" },
  { id: "terminal", desc: "Чёрный фон, зелёный моно" },
  { id: "paper", desc: "Светлая бумага, тёплый минимализм" },
  { id: "neon", desc: "Сине-фиолетовый неон" },
];

const IMPORTANCE_TEST: { id: Importance; label: string }[] = [
  { id: "normal", label: "Обычное" },
  { id: "important", label: "Важное" },
  { id: "urgent", label: "Срочное" },
];

function randomCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  try {
    crypto.getRandomValues(bytes);
  } catch {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return [...bytes].map((byte) => alphabet[byte % alphabet.length]).join("");
}

export function SettingsPage({ state, refresh, push }: Props) {
  const { settings, self } = state;
  const [name, setName] = useState(settings.name);
  const [port, setPort] = useState(String(settings.port));
  const [code, setCode] = useState(settings.accessCode);
  const [savingNetwork, setSavingNetwork] = useState(false);

  const [hostUrl, setHostUrl] = useState("");
  const [addingHost, setAddingHost] = useState(false);
  const [removingHost, setRemovingHost] = useState<string | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredHost[] | null>(null);
  const [syncing, setSyncing] = useState(false);

  const [testing, setTesting] = useState<Importance | null>(null);
  const [firewallBusy, setFirewallBusy] = useState(false);
  const [logText, setLogText] = useState<string | null>(null);
  const [logsBusy, setLogsBusy] = useState(false);

  useEffect(() => {
    setName(settings.name);
    setPort(String(settings.port));
    setCode(settings.accessCode);
  }, [settings.name, settings.port, settings.accessCode, settings.id]);

  const save = async (patch: Record<string, unknown>, message = "Сохранено") => {
    try {
      const result = await adminSend<{ ok: boolean; restartRequired?: boolean }>(
        "/settings",
        "PUT",
        patch,
      );
      await refresh();
      if (result.restartRequired) {
        push("Сохранено. Чтобы применить новый порт, перезапустите приложение.", "info");
      } else {
        push(message, "ok");
      }
      return result;
    } catch (error) {
      push(errorMessage(error), "err");
      return null;
    }
  };

  const saveNetwork = async () => {
    const portNumber = Number(port);
    if (!Number.isInteger(portNumber) || portNumber < 1024 || portNumber > 65000) {
      push("Порт должен быть целым числом от 1024 до 65000", "err");
      return;
    }
    setSavingNetwork(true);
    try {
      await save(
        {
          name: name.trim() || settings.name,
          port: portNumber,
          accessCode: code.trim(),
        },
        "Настройки сети сохранены",
      );
    } finally {
      setSavingNetwork(false);
    }
  };

  const toggle = async (patch: Record<string, unknown>) => {
    await save(patch, "Настройка применена");
  };

  const setTheme = async (theme: ThemeName) => {
    applyTheme(theme);
    await save({ theme }, `Тема «${THEME_LABEL[theme]}» включена`);
  };

  const addHost = async (url: string) => {
    const value = url.trim();
    if (!value) return;
    setAddingHost(true);
    try {
      await adminSend("/hosts", "POST", { url: value });
      setHostUrl("");
      setDiscovered((list) =>
        list ? list.map((host) => (host.url === value ? { ...host, known: true } : host)) : list,
      );
      await refresh();
      push("Хост добавлен. Настройки и темы отправим ему автоматически.", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setAddingHost(false);
    }
  };

  const removeHost = async (id: string) => {
    setRemovingHost(id);
    try {
      await adminSend(`/hosts/${encodeURIComponent(id)}`, "DELETE");
      await refresh();
      push("Хост удалён из списка", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setRemovingHost(null);
    }
  };

  const discover = async () => {
    setDiscovering(true);
    try {
      const result = await adminGet<{ ok: boolean; hosts: DiscoveredHost[] }>("/discover");
      setDiscovered(result.hosts);
      if (result.hosts.length === 0) {
        push("В сети никто не отозвался. Убедитесь, что второе приложение запущено.", "info");
      }
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setDiscovering(false);
    }
  };

  const syncHosts = async () => {
    setSyncing(true);
    try {
      await adminSend("/hosts/sync");
      await refresh();
      push("Синхронизация завершена", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setSyncing(false);
    }
  };

  const pushConfig = async () => {
    setSyncing(true);
    try {
      await adminSend("/config/push");
      await refresh();
      push("Настройки, тема и код доступа отправлены на хосты", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setSyncing(false);
    }
  };

  const testNotification = async (importance: Importance) => {
    setTesting(importance);
    try {
      await adminSend("/test-notification", "POST", { importance });
      push("Тестовое уведомление отправлено", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setTesting(null);
    }
  };

  const setDnd = async (value: boolean) => {
    try {
      await adminSend("/dnd", "POST", { dnd: value });
      await refresh();
      push(value ? "Режим «Не беспокоить» включён" : "Звук и уведомления снова включены", "ok");
    } catch (error) {
      push(errorMessage(error), "err");
    }
  };

  const runFirewall = async () => {
    setFirewallBusy(true);
    try {
      const result = await adminSend<{ ok: boolean; message?: string; manual?: boolean }>(
        "/firewall",
        "POST",
      );
      push(
        result.message ||
          (result.ok ? "Доступ в сеть открыт" : "Не удалось добавить правило"),
        result.ok ? "ok" : "err",
      );
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setFirewallBusy(false);
    }
  };

  const openPath = async (which: "data" | "logs") => {
    try {
      const result = await adminSend<{ ok: boolean; path?: string; manual?: boolean }>(
        "/open-path",
        "POST",
        { which },
      );
      if (!result.ok && result.path) {
        push(`Папка: ${result.path}`, "info");
      }
    } catch (error) {
      push(errorMessage(error), "err");
    }
  };

  const loadLogs = async () => {
    if (logText !== null) {
      setLogText(null);
      return;
    }
    setLogsBusy(true);
    try {
      const result = await adminGet<{ ok: boolean; text: string }>("/logs");
      setLogText(result.text || "(лог пока пуст)");
    } catch (error) {
      push(errorMessage(error), "err");
    } finally {
      setLogsBusy(false);
    }
  };

  const restart = async () => {
    try {
      const result = await adminSend<{ ok: boolean; manual?: boolean; message?: string }>(
        "/restart",
        "POST",
      );
      if (result.manual) {
        push(result.message || "Перезапустите приложение вручную.", "info");
      } else {
        push("Перезапускаем приложение…", "info");
      }
    } catch (error) {
      push(errorMessage(error), "err");
    }
  };

  const openLink = (url: string) => {
    if (window.fractal) window.fractal.openExternal(url);
    else window.open(url, "_blank", "noopener");
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      push("Скопировано", "ok");
    } catch {
      push("Не удалось скопировать", "err");
    }
  };

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="page-title">Настройки</h1>
          <p className="page-sub">
            Имя хоста, сеть, уведомления, тема и системные параметры
          </p>
        </div>
        <div className="actions">
          <span className={`pill${settings.isMain ? " online" : ""}`}>
            {settings.isMain ? "Главный хост" : "Дополнительный хост"}
          </span>
          <span className="pill">v{state.app.version}</span>
        </div>
      </div>

      <div className="grid cols-2">
        {/* ── этот компьютер ── */}
        <div className="card">
          <div className="card-head">
            <IconMonitor size={18} />
            <div>
              <h2 className="card-title">Этот компьютер</h2>
              <p className="card-sub">Имя видно другим хостам и в списке отправителя</p>
            </div>
          </div>
          <div className="card-body">
            <div className="field">
              <label className="field-label" htmlFor="host-name">
                Имя хоста
              </label>
              <input
                id="host-name"
                className="input"
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
                onBlur={() => {
                  if (name.trim() && name.trim() !== settings.name) {
                    void save({ name: name.trim() }, "Имя хоста обновлено");
                  }
                }}
              />
            </div>

            <div className="row" style={{ alignItems: "flex-start" }}>
              <div className="field">
                <label className="field-label" htmlFor="host-port">
                  Порт <span className="optional">(нужен перезапуск)</span>
                </label>
                <input
                  id="host-port"
                  className="input"
                  type="number"
                  min={1024}
                  max={65000}
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="access-code">
                  Код доступа <span className="optional">(необязательно)</span>
                </label>
                <div className="code-row">
                  <input
                    id="access-code"
                    className="input"
                    value={code}
                    placeholder="без кода"
                    maxLength={16}
                    onChange={(event) => setCode(event.target.value.replace(/[^A-Za-z0-9]/g, ""))}
                  />
                  <button
                    type="button"
                    className="btn icon"
                    title="Сгенерировать код"
                    onClick={() => setCode(randomCode())}
                  >
                    <IconSparkles size={16} />
                  </button>
                </div>
              </div>
            </div>

            <div className="hint" style={{ marginBottom: 14 }}>
              Сейчас: <strong>{self.urls[0] ? shortUrl(self.urls[0]) : `порт ${self.publicPort}`}</strong>
              {self.urls.length > 1 && ` и ещё ${self.urls.length - 1}`}. Если порт занят,
              приложение возьмёт следующий свободный.
            </div>

            <div className="row">
              <button
                type="button"
                className="btn primary"
                onClick={saveNetwork}
                disabled={savingNetwork}
              >
                {savingNetwork ? <span className="spinner" /> : <IconSettings size={16} />}
                Сохранить сеть
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={restart}
              >
                <IconRestart size={16} /> Перезапустить
              </button>
            </div>

            <div style={{ marginTop: 18 }}>
              <Toggle
                checked={settings.isMain}
                onChange={(value) => void toggle({ isMain: value })}
                name="Главный хост"
                description="Управляет списком хостов и рассылает им тему, код доступа и настройки. Дополнительные хосты только принимают сообщения."
              />
            </div>
          </div>
        </div>

        {/* ── уведомления ── */}
        <div className="card">
          <div className="card-head">
            <IconBell size={18} />
            <div>
              <h2 className="card-title">Уведомления</h2>
              <p className="card-sub">Всплывающие окна Windows и звук</p>
            </div>
          </div>
          <div className="card-body">
            <Toggle
              checked={settings.notifications.enabled}
              onChange={(value) => void toggle({ notifications: { enabled: value } })}
              name="Показывать уведомления"
              description="Всплывающее окно при новом сообщении. Выключение не скрывает сообщения из ленты."
            />
            <Toggle
              checked={settings.notifications.sound}
              onChange={(value) => void toggle({ notifications: { sound: value } })}
              name="Проигрывать звук"
              description="Свой звук для каждого уровня важности."
            />
            <Toggle
              checked={settings.notifications.repeatUrgent}
              onChange={(value) => void toggle({ notifications: { repeatUrgent: value } })}
              name="Повторять срочные"
              description="Срочные сообщения напоминают о себе звуком каждые 25 секунд, пока не нажато «Сделано»."
            />
            <Toggle
              checked={settings.notifications.dnd}
              onChange={(value) => void setDnd(value)}
              name="Не беспокоить"
              description="Тишина: сообщения копятся в ленте, но звук и всплывающие окна отключены."
            />

            <div className="field" style={{ marginTop: 16 }}>
              <span className="field-label">Проверить уведомление</span>
              <div className="row">
                {IMPORTANCE_TEST.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className="btn small"
                    onClick={() => testNotification(item.id)}
                    disabled={testing !== null}
                  >
                    {testing === item.id ? <span className="spinner" /> : <IconBell size={14} />}
                    {item.label}
                  </button>
                ))}
              </div>
              <span className="hint">
                Сработает, даже если уведомления выключены — чтобы можно было проверить
                звук.
              </span>
            </div>
          </div>
        </div>

        {/* ── хосты ── */}
        <div className="card">
          <div className="card-head">
            <IconWifi size={18} />
            <div>
              <h2 className="card-title">Другие хосты</h2>
              <p className="card-sub">
                Сообщения показываются на всех подключённых компьютерах
              </p>
            </div>
            <div className="actions">
              <button
                type="button"
                className="btn small"
                onClick={syncHosts}
                disabled={syncing}
                title="Проверить статус и забрать пропущенные сообщения"
              >
                {syncing ? <span className="spinner" /> : <IconRefresh size={14} />}
                Синхронизация
              </button>
            </div>
          </div>
          <div className="card-body">
            {state.hosts.length === 0 ? (
              <div className="hint" style={{ marginBottom: 14 }}>
                Пока только этот компьютер. Добавьте второй ПК с запущенным
                приложением — и оба будут показывать одни и те же сообщения.
              </div>
            ) : (
              <div className="host-list" style={{ marginBottom: 14 }}>
                {state.hosts.map((host) => (
                  <div className="host-item" key={host.id}>
                    <div className="host-icon">
                      <IconMonitor size={18} />
                    </div>
                    <div className="host-info">
                      <div className="host-name">
                        {host.name}
                        <span className={`pill ${host.online ? "online" : "offline"}`}>
                          <span className="dot" />
                          {host.online ? "на связи" : "офлайн"}
                        </span>
                      </div>
                      <div className="host-url">{shortUrl(host.url)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn ghost icon"
                      title="Удалить хост"
                      onClick={() => removeHost(host.id)}
                      disabled={removingHost === host.id || !settings.isMain}
                    >
                      {removingHost === host.id ? <span className="spinner" /> : <IconTrash size={16} />}
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="field">
              <label className="field-label" htmlFor="host-url">
                Добавить по адресу
              </label>
              <div className="row">
                <input
                  id="host-url"
                  className="input"
                  placeholder="192.168.1.42:8787"
                  value={hostUrl}
                  onChange={(event) => setHostUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void addHost(hostUrl);
                  }}
                  disabled={!settings.isMain}
                />
                <button
                  type="button"
                  className="btn"
                  onClick={() => addHost(hostUrl)}
                  disabled={addingHost || !hostUrl.trim() || !settings.isMain}
                >
                  {addingHost ? <span className="spinner" /> : <IconPlus size={16} />}
                  Добавить
                </button>
              </div>
              <span className="hint">
                Адрес показан на другом компьютере в разделе QR-код. Порт по умолчанию —
                8787.
              </span>
            </div>

            <div className="row" style={{ marginTop: 12 }}>
              <button
                type="button"
                className="btn ghost"
                onClick={discover}
                disabled={discovering}
              >
                {discovering ? <span className="spinner" /> : <IconRadar size={16} />}
                Найти в сети
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={pushConfig}
                disabled={syncing || !settings.isMain}
                title="Разослать тему, код доступа и список хостов"
              >
                <IconWifi size={16} /> Разослать настройки
              </button>
            </div>

            {discovered && discovered.length > 0 && (
              <div className="host-list" style={{ marginTop: 12 }}>
                {discovered.map((host) => (
                  <div className="host-item" key={host.id}>
                    <div className="host-icon">
                      <IconRadar size={18} />
                    </div>
                    <div className="host-info">
                      <div className="host-name">
                        {host.name}
                        {host.self && <span className="pill">этот ПК</span>}
                        {host.isMain && <span className="pill online">главный</span>}
                      </div>
                      <div className="host-url">{shortUrl(host.url)}</div>
                    </div>
                    <button
                      type="button"
                      className="btn small"
                      disabled={host.known || host.self || !settings.isMain || addingHost}
                      onClick={() => addHost(host.url)}
                    >
                      {host.known || host.self ? "Уже есть" : "Добавить"}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ── тема ── */}
        <div className="card">
          <div className="card-head">
            <IconSparkles size={18} />
            <div>
              <h2 className="card-title">Тема оформления</h2>
              <p className="card-sub">Применяется и к странице отправки на телефоне</p>
            </div>
          </div>
          <div className="card-body">
            <div className="themes">
              {THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  className={`theme-card${settings.theme === theme.id ? " active" : ""}`}
                  onClick={() => setTheme(theme.id)}
                >
                  <div className="theme-preview" data-theme-preview={theme.id} />
                  <div>
                    <div className="theme-name">{THEME_LABEL[theme.id]}</div>
                    <div className="theme-desc">{theme.desc}</div>
                  </div>
                </button>
              ))}
            </div>
            <div className="inline-note" style={{ marginTop: 16 }}>
              <IconQr size={17} />
              <span>
                Телефон получает тему с хоста при открытии страницы. Уже открытая
                страница подхватит её после обновления.
              </span>
            </div>
          </div>
        </div>

        {/* ── система ── */}
        <div className="card">
          <div className="card-head">
            <IconPower size={18} />
            <div>
              <h2 className="card-title">Система</h2>
              <p className="card-sub">Автозапуск, трей и сон</p>
            </div>
          </div>
          <div className="card-body">
            <Toggle
              checked={settings.system.autostart}
              onChange={(value) => void toggle({ system: { autostart: value } })}
              name="Запускать при входе в Windows"
              description="Приложение стартует свёрнутым в трей. Работает в установленной версии."
            />
            <Toggle
              checked={settings.system.startMinimized}
              onChange={(value) => void toggle({ system: { startMinimized: value } })}
              name="Открывать свёрнутым"
              description="Окно не показывается при запуске — только значок в трее."
            />
            <Toggle
              checked={settings.system.closeToTray}
              onChange={(value) => void toggle({ system: { closeToTray: value } })}
              name="Закрывать в трей"
              description="Крестик прячет окно, приём сообщений продолжается. Выход — через меню трея."
            />
            <Toggle
              checked={settings.system.preventSleep}
              onChange={(value) => void toggle({ system: { preventSleep: value } })}
              name="Не давать компьютеру засыпать"
              description="Полезно, если ПК должен принимать сообщения круглосуточно."
            />

            <div className="row" style={{ marginTop: 16 }}>
              <button
                type="button"
                className="btn"
                onClick={runFirewall}
                disabled={firewallBusy}
              >
                {firewallBusy ? <span className="spinner" /> : <IconShield size={16} />}
                Открыть доступ в сеть
              </button>
              <span className="hint" style={{ flex: 1, minWidth: 180 }}>
                Добавит правила брандмауэра для TCP {self.publicPort} и UDP {self.discoveryPort}.
                Windows запросит подтверждение администратора.
              </span>
            </div>
          </div>
        </div>

        {/* ── диагностика ── */}
        <div className="card">
          <div className="card-head">
            <IconAlert size={18} />
            <div>
              <h2 className="card-title">Диагностика</h2>
              <p className="card-sub">Для отладки и сообщений об ошибках</p>
            </div>
          </div>
          <div className="card-body">
            <dl className="kv">
              <dt>Хост</dt>
              <dd>
                {settings.name} · {settings.id.slice(0, 8)}…
              </dd>
              <dt>Адреса</dt>
              <dd>{self.urls.join(", ") || `127.0.0.1:${self.publicPort}`}</dd>
              <dt>Порты</dt>
              <dd>
                TCP {self.publicPort} · admin {self.adminPort} · UDP {self.discoveryPort}
              </dd>
              <dt>Хостов в списке</dt>
              <dd>
                {state.hosts.length}, на связи {state.stats.onlineHosts}
              </dd>
              <dt>Данные</dt>
              <dd>{state.app.dataDir}</dd>
              <dt>Журнал</dt>
              <dd>{state.app.logFile}</dd>
            </dl>

            <div className="row" style={{ marginTop: 16 }}>
              <button type="button" className="btn small" onClick={() => openPath("data")}>
                <IconFolder size={14} /> Папка данных
              </button>
              <button type="button" className="btn small" onClick={() => openPath("logs")}>
                <IconFile size={14} /> Открыть журнал
              </button>
              <button
                type="button"
                className="btn small"
                onClick={loadLogs}
                disabled={logsBusy}
              >
                {logsBusy ? <span className="spinner" /> : <IconFile size={14} />}
                {logText === null ? "Показать хвост" : "Скрыть"}
              </button>
              <button type="button" className="btn small ghost" onClick={() => copy(state.app.logFile)}>
                <IconCopy size={14} /> Путь
              </button>
            </div>

            {logText !== null && <pre className="log-view" style={{ marginTop: 12 }}>{logText}</pre>}

            <div className="inline-note" style={{ marginTop: 14 }}>
              <IconAlert size={17} />
              <span>
                Сообщения хранятся только локально, в папке данных. История
                «Сделано» нужна лишь для синхронизации между хостами и чистится
                автоматически через неделю.
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="section-title">О программе</div>
      <div className="card">
        <div className="card-body" style={{ display: "grid", gap: 14 }}>
          <div className="row" style={{ gap: 16 }}>
            <img
              src="/icon-192.png"
              alt=""
              width={54}
              height={54}
              style={{ borderRadius: 13 }}
            />
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontWeight: 700, fontSize: 16 }}>Звоните фракталу</div>
              <div className="hint">
                Локальный вестник для своей Wi-Fi сети. Без интернета, аккаунтов и
                установки на телефоны. Версия {state.app.version}
                {state.app.isDev ? " (dev)" : ""}.
              </div>
            </div>
            <div className="about-links">
              <button type="button" className="btn small" onClick={() => openLink(GITHUB_URL)}>
                <IconExternal size={14} /> GitHub
              </button>
            </div>
          </div>

          <UpdatePanel />

          <div className="hint">
            Лицензия MIT. Если что-то не работает — откройте журнал выше и приложите
            его к issue. {plural(state.hosts.length, "Хост", "Хоста", "Хостов")} в
            списке: {state.hosts.length}.
          </div>
        </div>
      </div>
    </div>
  );
}
