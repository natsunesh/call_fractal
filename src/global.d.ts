import type { UpdateStatus } from "./types";

export {};

declare global {
  interface Window {
    fractal?: {
      onStateChanged(callback: () => void): () => void;
      onNavigate(callback: (route: string) => void): () => void;
      onUpdateStatus(callback: (status: UpdateStatus) => void): () => void;
      info(): Promise<{ version: string; isPackaged: boolean; platform: string }>;
      updateStatus(): Promise<UpdateStatus | null>;
      checkUpdates(): Promise<UpdateStatus | null>;
      installUpdate(): Promise<boolean>;
      hide(): Promise<void>;
      quit(): Promise<void>;
      openExternal(url: string): Promise<void>;
    };
  }
}
