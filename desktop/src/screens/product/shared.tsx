// Pieces shared by the product screen's tabs (design-preview/product-screen-v3.html).
import { ReactNode, useEffect, useState } from "react";
import { errorText } from "../../api";
import { ago } from "../format";

const PATHS = {
  warn: "M8 2.5 14 13H2zM8 6.5v3M8 11.3v.2", down: "M8 3v10M4 9l4 4 4-4", doc: "M4 2h5l3 3v9H4zM9 2v3h3",
  chat: "M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z", check: "M3 8.5 6.5 12 13 4.5", folder: "M2 4.5a1 1 0 0 1 1-1h3l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1z",
  file: "M4 2h5l3 3v9H4z", copy: "M6.5 5.5h6v8h-6zM10.5 5.5v-3h-7v8h2", ext: "M9.5 2.5h4v4M13.5 2.5l-6 6M6.5 3.5h-3v9h9v-3",
  diff: "M5 2v7M2 5.5h6M9 11h5M11.5 2v12", search: "M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5 14 14",
  release: "M14 2 7 9M14 2l-4.5 12L7 9 2 6.5z", shield: "M8 1.8 13 3.6v4.2c0 3-2.2 5.3-5 6.4-2.8-1.1-5-3.4-5-6.4V3.6z",
  lock: "M4.5 7.5h7v6h-7zM6 7.5V5.5a2 2 0 0 1 4 0v2", cloud: "M4.5 12.5h7a3 3 0 0 0 .3-6 4 4 0 0 0-7.6-1A3.5 3.5 0 0 0 4.5 12.5z",
  image: "M2.5 3.5h11v9h-11zM2.5 10.5l3-3 3 3 2-2 3 3", update: "M8 2.5v7M5 6.5l3 3 3-3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2",
  bell: "M4 11V7a4 4 0 0 1 8 0v4l1.5 1.5h-11zM6.5 14h3", x: "M4 4l8 8M12 4l-8 8", info: "M8 7v4M8 4.8v.2M8 1.8a6.2 6.2 0 1 0 0 12.4A6.2 6.2 0 0 0 8 1.8z",
} as const;
export type IconName = keyof typeof PATHS;

export function Ic({ name, className = "i" }: { name: IconName; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

/** A small line chart that fills its box. */
export function Spark({ values, color = "var(--blue)" }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const w = 160, h = 26, max = Math.max(...values), min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - 2 - ((v - min) / (max - min || 1)) * (h - 4)}`).join(" ");
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

export function Skel({ w, h = 12, mt = 0 }: { w: string; h?: number; mt?: number }) {
  return <div className="skel" style={{ width: w, height: h, marginTop: mt }} />;
}

/** Designed empty state: icon, title, one sentence, one action. */
export function Blank({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: ReactNode }) {
  return (
    <div className="blank">
      <div className="ico"><Ic name={icon} className="" /></div>
      <h4>{title}</h4>
      <p>{text}</p>
      {action}
    </div>
  );
}

const exact = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** "3 minutes ago", with the exact time on hover. */
export function Ago({ at }: { at: number | Date }) {
  const date = at instanceof Date ? at : new Date(at);
  return <span title={exact.format(date)}>{ago(date)}</span>;
}

/** 2000 → "2,000"; installs are rounded by WordPress.org, so they get a "+". */
export function count(n: number | null | undefined): string {
  return n == null ? "—" : n.toLocaleString();
}

/** Loads `load()` whenever `key` changes; `reload()` asks again. */
export function useAsync<T>(load: () => Promise<T>, key: string): { data?: T; error?: string; loading: boolean; reload: () => void } {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    setLoading(true);
    load().then(
      (d) => { if (live) { setData(d); setError(undefined); setLoading(false); } },
      (e) => { if (live) { setError(errorText(e)); setLoading(false); } });
    return () => { live = false; };
  }, [key, version]);
  return { data, error, loading, reload: () => setVersion((v) => v + 1) };
}

/** The product's directory and support pages on WordPress.org. */
export function directoryLinks(svnUrl: string) {
  const m = /^https?:\/\/(plugins|themes)\.svn\.wordpress\.org\/([^/?#]+)/i.exec(svnUrl);
  if (!m) return undefined;
  const kind = m[1].toLowerCase() === "plugins" ? "plugin" : "theme";
  return {
    page: `https://wordpress.org/${kind}s/${m[2]}/`,
    advanced: `https://wordpress.org/${kind}s/${m[2]}/advanced/`,
    support: `https://wordpress.org/support/${kind}/${m[2]}/`,
    unresolved: `https://wordpress.org/support/${kind}/${m[2]}/unresolved/`,
    trac: `https://${m[1].toLowerCase()}.trac.wordpress.org`,
    slug: m[2],
  };
}
