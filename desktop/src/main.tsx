import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { Settings } from "./settings/Settings";
import { settingsApi } from "./api";
import { ErrorBoundary } from "./components/ErrorBoundary";
import "./styles/app.css";
import { invoke } from "@tauri-apps/api/core";

// Report UI errors to the app log (stderr); the window has no visible console.
const report = (message: string) => { invoke("log_ui_error", { message }).catch(() => {}); };
window.addEventListener("error", (e) => report(`${e.message} at ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => report(`Unhandled rejection: ${String(e.reason?.stack ?? e.reason)}`));
report("UI started");
import "./styles/extra.css";

// One bundle serves both windows; the Settings window opens with `?window=settings`.
const isSettings = new URLSearchParams(window.location.search).get("window") === "settings";

// ⌘, (Ctrl+, on Windows and Linux) opens Settings, as in the Swift app.
window.addEventListener("keydown", (e) => {
  if (e.key === "," && (e.metaKey || e.ctrlKey) && !isSettings) {
    e.preventDefault();
    settingsApi.open().catch((error) => report(`Could not open Settings: ${error}`));
  }
});

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary>
      {isSettings ? <Settings /> : <App />}
    </ErrorBoundary>
  </React.StrictMode>,
);
