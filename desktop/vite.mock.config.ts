// Browser test mode: the UI on Vite with a mock backend instead of the Tauri app, so every screen can be opened,
// driven and screenshotted with Playwright without touching anyone's screen. `npm run mock`, then open
// http://127.0.0.1:1440/?scenario=… (see src/mock/backend.ts).
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";

// fileURLToPath, not URL.pathname, so Windows paths (C:\…) work too.
const mock = (name: string): string => fileURLToPath(new URL(`./src/mock/tauri/${name}.ts`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: {
      "@tauri-apps/api/core": mock("core"),
      "@tauri-apps/api/event": mock("event"),
      "@tauri-apps/api/path": mock("path"),
      "@tauri-apps/api/webview": mock("webview"),
      "@tauri-apps/plugin-dialog": mock("dialog"),
      "@tauri-apps/plugin-opener": mock("opener"),
      "@tauri-apps/plugin-clipboard-manager": mock("clipboard"),
    },
  },
  server: { port: 1440, strictPort: true, host: "127.0.0.1" },
});
