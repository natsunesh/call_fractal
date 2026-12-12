import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Публичный сервер приложения слушает 8787, внутренний (только localhost) — 8788.
// В dev-режиме Vite проксирует запросы к обоим, чтобы фронтенд всегда работал
// с относительными путями и одинаково вёл себя в dev и в собранном виде.
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "es2020",
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: false,
      },
      "/admin-api": {
        target: "http://127.0.0.1:8788",
        changeOrigin: false,
      },
    },
  },
});
