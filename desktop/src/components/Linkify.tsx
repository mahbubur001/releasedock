import { openUrl } from "@tauri-apps/plugin-opener";
import { linkParts } from "./linkParts";

/** Text with its web addresses and GitHub issue numbers clickable (they open in the browser). */
export function Linkify({ text, github }: { text: string; github?: string }) {
  return <>{linkParts(text, github).map((p, i) => p.href
    ? <a key={i} className="lnk" href={p.href} title={p.href} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openUrl(p.href!).catch(() => {}); }}>{p.text}</a>
    : <span key={i}>{p.text}</span>)}</>;
}
