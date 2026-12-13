export type Importance = "normal" | "important" | "urgent";
export type ThemeName = "fractal" | "terminal" | "paper" | "neon";

export type UpdatePhase =
  | "unsupported"
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "current"
  | "error";

export interface UpdateStatus {
  supported: boolean;
  reason: "dev" | "portable" | null;
  state: UpdatePhase;
  current: string;
  version: string | null;
  percent: number;
  error: string | null;
  checkedAt: number | null;
}

export interface Message {
  id: string;
  text: string;
  from: string;
  fromIp: string;
  importance: Importance;
  createdAt: number;
  receivedAt: number;
  source: "lan" | "peer";
}

export interface Host {
  id: string;
  name: string;
  url: string;
  addedAt: number;
  online: boolean;
  lastSeen: number | null;
  version: string | null;
}

export interface NotificationsSettings {
  enabled: boolean;
  sound: boolean;
  repeatUrgent: boolean;
  dnd: boolean;
}

export interface SystemSettings {
  autostart: boolean;
  startMinimized: boolean;
  closeToTray: boolean;
  preventSleep: boolean;
}

export interface Settings {
  version: number;
  id: string;
  name: string;
  isMain: boolean;
  port: number;
  adminPort: number;
  accessCode: string;
  theme: ThemeName;
  notifications: NotificationsSettings;
  system: SystemSettings;
  hosts: Host[];
  mainUrl: string | null;
  mainId: string | null;
  mainName: string;
  createdAt: number;
}

export interface AppInfo {
  name: string;
  version: string;
  isDev: boolean;
  platform: string;
  dataDir: string;
  logFile: string;
  startedAt: number;
}

export interface SelfInfo {
  id: string;
  name: string;
  isMain: boolean;
  urls: string[];
  publicPort: number;
  adminPort: number;
  mainUrl: string | null;
  discoveryPort: number;
  interfaces: {
    name: string;
    address: string;
    netmask: string | null;
    cidr: string | null;
    mac: string | null;
  }[];
}

export interface AppState {
  app: AppInfo;
  settings: Settings;
  messages: Message[];
  hosts: Host[];
  self: SelfInfo;
  stats: { pending: number; onlineHosts: number };
}

export interface SenderConfig {
  app: string;
  version: string;
  theme: ThemeName;
  accessRequired: boolean;
  maxLength: number;
  clientIp: string;
  hosts: { name: string; url: string; self: boolean }[];
}

export interface QrResponse {
  ok: boolean;
  url: string;
  qrUrl: string;
  dataUrl: string;
}

export interface DiscoveredHost {
  id: string;
  name: string;
  url: string;
  address: string;
  isMain: boolean;
  known: boolean;
  self: boolean;
}

export interface OutgoingMessage {
  id: string;
  text: string;
  from: string;
  importance: Importance;
  createdAt: number;
}
