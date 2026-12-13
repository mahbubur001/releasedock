import { useState } from "react";

type Tab = "overview" | "activity" | "releases" | "files";

/** `filesCounts`: local changes (↑) and files new on WordPress.org (↓); `unread`: commits made outside ReleaseDock
 *  that you haven't seen (●). Each is hidden at zero. */
export function ProductTabs({ tab, onChange, filesCounts, unread = 0 }: { tab: Tab; onChange: (tab: Tab) => void; filesCounts?: { out: number; in: number }; unread?: number }) {
  const tabs: [Tab, string][] = [["overview", "Overview"], ["activity", "Activity"], ["releases", "Releases"], ["files", "Files"]];
  const out = filesCounts?.out ?? 0, incoming = filesCounts?.in ?? 0;
  const tip = [out && `${out} local change${out === 1 ? "" : "s"}`, incoming && `${incoming} file${incoming === 1 ? "" : "s"} new on WordPress.org`].filter(Boolean).join(" · ");
  return (
    <div className="seg">
      {tabs.map(([key, label]) => (
        <button key={key} className={tab === key ? "on" : ""} title={key === "files" && tip ? tip : key === "activity" && unread > 0 ? `${unread} commit${unread === 1 ? "" : "s"} made outside ReleaseDock` : undefined} onClick={() => onChange(key)}>
          {label}
          {key === "activity" && unread > 0 && <span className="tab-count blue">●{unread}</span>}
          {key === "files" && out > 0 && <span className="tab-count">↑{out}</span>}
          {key === "files" && incoming > 0 && <span className="tab-count">↓{incoming}</span>}
        </button>
      ))}
    </div>
  );
}

export function useProductTab() {
  return useState<Tab>("overview");
}
