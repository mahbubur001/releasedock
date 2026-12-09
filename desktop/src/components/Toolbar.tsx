import { ReactNode } from "react";
import { SidebarIcon } from "./Icons";

interface Props {
  title: string;
  subtitle?: ReactNode;
  stale?: boolean;
  children?: ReactNode;
  /** Shows the sidebar toggle before the title. */
  sidebar?: { hidden: boolean; toggle: () => void; shortcut: string };
}

/** Window toolbar: title with a freshness line, then screen controls. Draggable on macOS. */
export function Toolbar({ title, subtitle, stale, children, sidebar }: Props) {
  return (
    <div className="toolbar" data-tauri-drag-region>
      {sidebar && <button className="tb-btn tb-sidebar" title={`${sidebar.hidden ? "Show" : "Hide"} Sidebar (${sidebar.shortcut})`} aria-label={sidebar.hidden ? "Show Sidebar" : "Hide Sidebar"} aria-pressed={!sidebar.hidden} onClick={sidebar.toggle}><SidebarIcon /></button>}
      <div className="tb-title" data-tauri-drag-region>
        <div className="t" title={title}>{title}</div>
        {subtitle && <div className={`s ${stale ? "stale" : ""}`}><span className="dot" />{subtitle}</div>}
      </div>
      {children}
    </div>
  );
}
