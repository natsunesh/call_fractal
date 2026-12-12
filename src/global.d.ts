export {};

declare global {
  interface Window {
    fractal?: {
      onStateChanged(callback: () => void): () => void;
      onNavigate(callback: (route: string) => void): () => void;
      info(): Promise<{ version: string; isPackaged: boolean; platform: string }>;
      hide(): Promise<void>;
      quit(): Promise<void>;
      openExternal(url: string): Promise<void>;
    };
  }
}
