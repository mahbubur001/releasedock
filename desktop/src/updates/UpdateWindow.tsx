// The Software Update window and the toolbar's "Update found" button (design-preview/updates.html),
// ported from the Swift app's UpdateWindowView and UpdateToolbarButton. Messages are copied from Swift.
import { ReactNode, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import appIcon from "../../src-tauri/icons/128x128@2x.png";
import { UpdateStatus, updatesApi, VersionNotes } from "../api";

const REPOSITORY = "https://github.com/mahbubur001/releasedock";

/** The updater's status, kept current by the `update-status` event. */
export function useUpdateStatus() {
  const [status, setStatus] = useState<UpdateStatus>();
  useEffect(() => {
    updatesApi.status().then(setStatus);
    const off = listen<UpdateStatus>("update-status", (e) => setStatus(e.payload));
    return () => { off.then((f) => f()); };
  }, []);
  return status;
}

export function bytes(count: number) {
  if (count < 1000) return `${count} bytes`;
  const units = ["KB", "MB", "GB"];
  let value = count / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit]}`;
}

function relative(ms: number) {
  const days = Math.round((Date.now() - ms) / 86_400_000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-days, "day");
}

/** "Update found · 0.5.0" with an Update button, shown in the toolbar while a newer version waits. */
export function UpdateToolbarButton({ status }: { status?: UpdateStatus }) {
  const update = status?.available;
  if (!status || !update) return null;
  const phase = status.phase;
  const busy = phase.kind === "downloading" || phase.kind === "verifying" || phase.kind === "installing";
  let text: ReactNode;
  if (phase.kind === "downloading" && phase.expected > 0) text = `Downloading ${Math.floor((phase.received / phase.expected) * 100)}%`;
  else if (phase.kind === "verifying" || phase.kind === "installing") text = "Installing";
  else if (phase.kind === "readyToInstall") text = <>Ready to install · <b>{update.version}</b></>;
  else text = <>Update found · <b>{update.version}</b></>;
  return (
    <span className="update-pill" title={`ReleaseDock ${update.version} is available. You have ${status.currentVersion}.`}>
      <span className="dot" />
      <span>{text}</span>
      <button className="btn blue" onClick={() => updatesApi.openWindow()}>{busy ? "Show" : "Update"}</button>
    </span>
  );
}

// MARK: Window

export function UpdateWindow() {
  const status = useUpdateStatus();
  const [history, setHistory] = useState<VersionNotes[]>();

  useEffect(() => {
    updatesApi.history().then(setHistory, () => setHistory([]));
  }, [status?.available?.version]);

  if (!status) return <div className="update-window" />;
  const { phase, available: update } = status;

  if (phase.kind === "checking") {
    return (
      <Message title="Checking for updates…">
        <span className="spinner" /><span className="spacer" />
        <button className="btn lg" onClick={() => updatesApi.dismiss()}>Cancel</button>
      </Message>
    );
  }
  if (phase.kind === "upToDate") {
    return (
      <Message title="ReleaseDock is up to date" detail={`Version ${status.currentVersion} is the newest version available.`}>
        <span className="spacer" /><button className="btn blue lg" autoFocus onClick={() => updatesApi.dismiss()}>OK</button>
      </Message>
    );
  }
  if (phase.kind === "failed") {
    return (
      <Message title="The update could not be installed" detail={phase.message}>
        <span className="spacer" /><button className="btn blue lg" autoFocus onClick={() => updatesApi.dismiss()}>OK</button>
      </Message>
    );
  }
  if (!update) {
    return <Message title="ReleaseDock is up to date" detail={`Version ${status.currentVersion} is the newest version available.`}><span className="spacer" /><button className="btn blue lg" onClick={() => updatesApi.dismiss()}>OK</button></Message>;
  }

  const headline = {
    downloading: `Downloading ReleaseDock ${update.version}…`,
    verifying: `Preparing ReleaseDock ${update.version}…`,
    readyToInstall: `ReleaseDock ${update.version} is ready to install`,
    installing: `Installing ReleaseDock ${update.version}…`,
  }[phase.kind as string] ?? "A new version of ReleaseDock is ready";
  const subtitle = [
    update.date ? `Released ${relative(update.date)}` : undefined,
    phase.kind === "downloading" && phase.expected > 0 ? bytes(phase.expected) : undefined,
  ].filter(Boolean).join(" · ");
  // The feed's own notes stand in when releases.json can't be read.
  const entries: VersionNotes[] = history && history.length > 0 ? history
    : [{ version: update.version, channel: "", date: update.date ? new Date(update.date).toUTCString() : "", html: "", notes: update.notes ?? "" }];

  return (
    <div className="update-window">
      <div className="uw-head" data-tauri-drag-region>
        <img src={appIcon} width={64} height={64} alt="" />
        <div>
          <h1>{headline}</h1>
          {subtitle && <div className="sub">{subtitle}</div>}
          <div className="uw-versions"><span className="from">{status.currentVersion} installed</span><span className="arr">→</span><span className="to">{update.version}</span></div>
        </div>
      </div>
      <div className="uw-history selectable">
        {history === undefined ? <div className="muted" style={{ paddingTop: 14 }}>Loading release notes…</div>
          : entries.map((entry, i) => <Version key={entry.version} entry={entry} latest={i === 0} />)}
      </div>
      <div className="uw-trust"><span>✓ Signed update, verified before installing</span><span>🔒 Downloads over HTTPS</span></div>
      <div className="uw-foot">
        {phase.kind === "downloading" ? (
          <>
            <div className="uw-progress">
              <div className="bar"><i style={{ width: phase.expected > 0 ? `${Math.min(100, (phase.received / phase.expected) * 100)}%` : "100%" }} className={phase.expected > 0 ? "" : "indeterminate"} /></div>
              <span>{phase.expected > 0 ? `${bytes(phase.received)} of ${bytes(phase.expected)}` : bytes(phase.received)}</span>
            </div>
            <button className="btn lg" onClick={() => updatesApi.dismiss()}>Cancel</button>
          </>
        ) : phase.kind === "verifying" ? (
          <div className="uw-progress"><div className="bar"><i className="indeterminate" /></div><span>Checking the signature and unpacking</span></div>
        ) : phase.kind === "readyToInstall" ? (
          <>
            <span className="ok">✓ Downloaded and verified</span>
            <span className="spacer" />
            <button className="btn lg" onClick={() => updatesApi.later()}>Install on Quit</button>
            <button className="btn blue lg" autoFocus onClick={() => updatesApi.install()}>Relaunch Now</button>
          </>
        ) : phase.kind === "installing" ? (
          <><span className="spinner" /><span className="muted">Installing…</span><span className="spacer" /></>
        ) : (
          <>
            <button className="link web" onClick={() => openUrl(`${REPOSITORY}/releases/tag/desktop-v${update.version}`)}>View on GitHub ↗</button>
            <span className="spacer" />
            <button className="btn lg" onClick={() => updatesApi.skip()}>Skip This Version</button>
            <button className="btn lg" onClick={() => updatesApi.later()}>Later</button>
            <button className="btn blue lg" autoFocus onClick={() => updatesApi.install()}>Install &amp; Relaunch</button>
          </>
        )}
      </div>
    </div>
  );
}

function Message({ title, detail, children }: { title: string; detail?: string; children: ReactNode }) {
  return (
    <div className="update-window">
      <div className="uw-message" data-tauri-drag-region>
        <img src={appIcon} width={96} height={96} alt="" />
        <h1>{title}</h1>
        {detail && <p className="selectable">{detail}</p>}
      </div>
      <div className="uw-foot">{children}</div>
    </div>
  );
}

// MARK: Release notes

/** Keep a Changelog headings shown as New, Improved, Fixed… (Swift ChangeKind). */
function kind(heading: string): { title: string; symbol: string; cls: string } {
  const h = heading.toLowerCase();
  if (h.includes("add") || h.includes("new")) return { title: "New", symbol: "+", cls: "new" };
  if (h.includes("chang") || h.includes("improv")) return { title: "Improved", symbol: "↑", cls: "imp" };
  if (h.includes("fix")) return { title: "Fixed", symbol: "✓", cls: "fix" };
  if (h.includes("remov") || h.includes("deprecat")) return { title: "Removed", symbol: "−", cls: "rem" };
  if (h.includes("secur")) return { title: "Security", symbol: "!", cls: "sec" };
  return { title: heading, symbol: "•", cls: "rem" };
}

interface Section { title?: string; items: Node[] }

/** Splits the notes HTML into heading + list sections, like Swift's ReleaseNotes. */
function sections(html: string): Section[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out: Section[] = [];
  let current: Section = { items: [] };
  for (const el of Array.from(doc.body.children)) {
    if (/^H[1-6]$/.test(el.tagName)) {
      if (current.items.length || current.title) out.push(current);
      current = { title: el.textContent?.trim() ?? "", items: [] };
    } else if (el.tagName === "UL" || el.tagName === "OL") {
      current.items.push(...Array.from(el.querySelectorAll(":scope > li")));
    } else if (el.textContent?.trim()) {
      current.items.push(el);
    }
  }
  if (current.items.length || current.title) out.push(current);
  return out;
}

/** Renders a note as React elements, keeping only bold, italic and code (no raw HTML). */
function inline(node: Node, key: number): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const children = Array.from(node.childNodes).map(inline);
  switch ((node as Element).tagName) {
    case "B": case "STRONG": return <b key={key}>{children}</b>;
    case "I": case "EM": return <i key={key}>{children}</i>;
    case "CODE": return <code key={key}>{children}</code>;
    default: return <span key={key}>{children}</span>;
  }
}

function Version({ entry, latest }: { entry: VersionNotes; latest: boolean }) {
  const parsed = entry.html ? sections(entry.html) : [];
  const date = entry.date ? new Date(entry.date) : undefined;
  return (
    <div className="uw-ver">
      <div className="uw-ver-h">
        <b>{entry.version}</b>
        {date && !isNaN(date.getTime()) && <span>{date.toLocaleDateString(undefined, { dateStyle: "medium" })}</span>}
        {latest && <span className="latest">LATEST</span>}
      </div>
      {parsed.length === 0 && (entry.notes ? <div className="uw-item">{entry.notes}</div> : <div className="muted">No release notes.</div>)}
      {parsed.map((section, i) => {
        const k = section.title ? kind(section.title) : undefined;
        return (
          <div key={i}>
            {k && <div className={`uw-kind ${k.cls}`}><i>{k.symbol}</i>{k.title.toUpperCase()}</div>}
            {section.items.map((item, j) => (
              <div className={`uw-item ${k ? "" : "flush"}`} key={j}><span className="uw-text">{Array.from(item.childNodes).map(inline)}</span></div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
