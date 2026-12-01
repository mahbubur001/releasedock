import { useState } from "react";

type Tab = "overview" | "activity" | "releases" | "files";

export function ProductTabs({ tab, onChange }: { tab: Tab; onChange: (tab: Tab) => void }) {
  const tabs: [Tab, string][] = [["overview", "Overview"], ["activity", "Activity"], ["releases", "Releases"], ["files", "Files"]];
  return (
    <div className="seg">
      {tabs.map(([key, label]) => (
        <button key={key} className={tab === key ? "on" : ""} onClick={() => onChange(key)}>{label}</button>
      ))}
    </div>
  );
}

export function useProductTab() {
  return useState<Tab>("overview");
}
