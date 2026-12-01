// Product menu helpers that need UI: the "Choose Version…" sheet for Download Version, and the
// note at the bottom of the window that reports what a menu action did.
import { useEffect, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import { downloadDir, join } from "@tauri-apps/api/path";
import { api, errorText, Product, productMenuApi, productTabs, TagRow } from "../api";
import { shortName } from "../components/Sidebar";
import { revealLabel } from "../components/productMenu";

const dateFormat = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export interface Notice {
  text: string;
  busy?: boolean;
  error?: boolean;
  /** A file to offer with "Show in Finder". */
  reveal?: string;
}

/** Asks where to save, then exports the version and zips it. Reports through `notify`. */
export async function downloadVersion(product: Product, version: string, notify: (n: Notice | undefined) => void) {
  try {
    const name = await productMenuApi.zipName(product.id, version);
    const folder = await downloadDir().catch(() => undefined);
    const destination = await save({ defaultPath: folder ? await join(folder, name) : name, filters: [{ name: "ZIP archive", extensions: ["zip"] }] });
    if (!destination) return;
    notify({ text: `Downloading ${shortName(product.name)} ${version} from WordPress.org…`, busy: true });
    await productMenuApi.downloadVersion(product.id, version, destination);
    notify({ text: `Saved ${shortName(product.name)} ${version} as ${destination.split(/[\\/]/).pop()}.`, reveal: destination });
  } catch (e) {
    notify({ text: `Could not download ${version}: ${errorText(e)}`, error: true });
  }
}

export function NoticeBar({ notice, platform, onClose }: { notice?: Notice; platform?: string; onClose: () => void }) {
  // Results fade after a while; progress and errors stay until replaced or closed.
  useEffect(() => {
    if (!notice || notice.busy || notice.error) return;
    const timer = setTimeout(onClose, 8000);
    return () => clearTimeout(timer);
  }, [notice, onClose]);
  if (!notice) return null;
  return (
    <div className={`notice ${notice.error ? "error" : ""}`} role="status">
      {notice.busy && <span className="spinner" />}
      <span className="msg selectable">{notice.text}</span>
      {notice.reveal && <button className="btn sm" onClick={() => api.reveal(notice.reveal!).catch(() => {})}>{revealLabel(platform)}</button>}
      {!notice.busy && <button className="btn sm" onClick={onClose}>OK</button>}
    </div>
  );
}

/** Every released version, to pick one to download. */
export function ChooseVersionSheet({ product, onClose, onPick }: { product: Product; onClose: () => void; onPick: (version: string) => void }) {
  const [tags, setTags] = useState<TagRow[]>();
  const [error, setError] = useState<string>();
  useEffect(() => { productTabs.releasedVersions(product.id).then((r) => setTags(r.tags), (e) => setError(errorText(e))); }, [product.id]);
  return (
    <div className="scrim" onClick={onClose}>
      <div className="card sheet" onClick={(e) => e.stopPropagation()}>
        <h3>Download a version of {shortName(product.name)}</h3>
        <p className="muted">Saves the version from WordPress.org as a ZIP, the same as the directory's download. Your working copy doesn't change.</p>
        {!tags && !error && <p className="progress-head"><span className="spinner" />Reading the released versions…</p>}
        {error && <p className="problem-text selectable">{error}</p>}
        {tags && (
          <div style={{ maxHeight: 320, overflow: "auto", marginTop: 8 }}>
            <table className="table">
              <thead><tr><th>Version</th><th>Released</th><th /></tr></thead>
              <tbody>
                <tr><td className="mono">trunk</td><td className="muted">unreleased</td>
                  <td style={{ textAlign: "right" }}><button className="btn sm" onClick={() => onPick("trunk")}>Download…</button></td></tr>
                {tags.map((t) => (
                  <tr key={t.version}>
                    <td className="mono">{t.version}{t.version === product.currentVersion && <span className="tag green" style={{ marginLeft: 6 }}>live</span>}</td>
                    <td className="muted">{t.date ? dateFormat.format(t.date) : ""}</td>
                    <td style={{ textAlign: "right" }}><button className="btn sm" onClick={() => onPick(t.version)}>Download…</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="actions"><button className="btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
