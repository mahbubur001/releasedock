// Compare with Server (design-preview/menu-action-progress.html §2): the working copy's revision next to
// WordPress.org's, the commits you don't have and the files Update would change. Every failure is named.
import { useEffect, useState } from "react";
import { backdropClose, useRememberedSize } from "../components/Resize";
import { Linkify } from "../components/Linkify";
import { ActivityEntry, errorText, IncomingChange, Product, productTabs, ServerComparison } from "../api";
import { ago } from "./format";

function host(url: string) {
  try { return new URL(url).host || url; } catch { return url; }
}
function tilde(path: string) {
  const home = /^\/Users\/[^/]+/.exec(path)?.[0];
  return home ? "~" + path.slice(home.length) : path;
}

/** What went wrong, in words, by svn's error kind. */
function problemText(c: ServerComparison, product: Product): { title: string; text: string; edit?: boolean } {
  const server = host(product.svnRepositoryURL);
  switch (c.problemKind) {
    case "network": return { title: `Can't reach ${server}.`, text: "Your computer is offline or the server isn't answering. Nothing was changed." };
    case "authenticationFailed": case "authenticationRequired": return { title: "WordPress.org refused the SVN login.", text: "Check the username and SVN password under Edit Product. Nothing was changed.", edit: true };
    case "forbidden": return { title: "WordPress.org refused access to this repository.", text: "Check that the account has commit access to this plugin or theme.", edit: true };
    case "notFound": return { title: `${server} has no repository at this address.`, text: "The plugin or theme may be closed or renamed. Check the SVN URL under Edit Product.", edit: true };
    case "certificate": return { title: "The server's certificate couldn't be verified.", text: "Check the date and time on this computer, then try again." };
    default: return { title: "Couldn't compare with WordPress.org.", text: c.problem ?? "svn didn't say why." };
  }
}

const ST: Record<string, string> = { modified: "M", added: "A", deleted: "D", replaced: "R", conflicted: "C" };

export function CompareSheet({ product, onClose, onChecked, onUpdate, onEdit }: {
  product: Product; onClose: () => void; onChecked: (c: ServerComparison) => void; onUpdate: () => void; onEdit: () => void;
}) {
  const [local, setLocal] = useState<{ revision?: number; changes: number }>();
  const [result, setResult] = useState<ServerComparison>();
  const sized = useRememberedSize("compare");
  const [commits, setCommits] = useState<ActivityEntry[]>();
  const [files, setFiles] = useState<IncomingChange[] | { error: string }>();
  const [run, setRun] = useState(0);

  useEffect(() => {
    let live = true;
    setResult(undefined); setCommits(undefined); setFiles(undefined);
    productTabs.workingCopy(product.id).then((s) => live && setLocal({ revision: s.revision ?? undefined, changes: s.changes.length }), () => {});
    productTabs.compareWithServer(product.id).then((c) => {
      if (!live) return;
      setResult(c); onChecked(c);
      if (c.behind && c.localRevision) {
        productTabs.activity(product.id, 50).then((all) => live && setCommits(all.filter((e) => e.revision > (c.localRevision ?? 0))), () => live && setCommits([]));
        productTabs.incoming(product.id).then((f) => live && setFiles(f), (e) => live && setFiles({ error: errorText(e) }));
      }
      if (!c.problem && !c.behind) productTabs.activity(product.id, 1).then((all) => live && setCommits(all), () => {});
    }, (e) => live && setResult({ behind: false, problem: errorText(e), localRevision: undefined }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, run]);

  const asking = !result;
  const failed = result?.problem ? problemText(result, product) : undefined;
  const behind = result && !result.problem && result.behind;
  const same = result && !result.problem && !result.behind;
  const newCount = commits?.length;
  const lastChange = commits?.[0]?.date;
  const localRev = result?.localRevision ?? local?.revision;

  return (
    <div className="scrim" {...backdropClose(onClose)}>
      <div className="cmp resizable" ref={sized} role="dialog" aria-label="Compare with Server" onClick={(e) => e.stopPropagation()}>
        <div className="cmp-head"><h3>Compare with Server</h3><p>{product.name} · {host(product.svnRepositoryURL)}</p></div>
        <div className="revs">
          <div className="rev"><div className="l">Your working copy</div><div className="n">{localRev ? `r${localRev}` : "—"}</div>
            <div className="s">{local && local.changes > 0 ? `${local.changes} local change${local.changes === 1 ? "" : "s"}` : tilde(product.workingCopyPath)}</div></div>
          <div className="gapline">
            <span className={`arrow ${asking ? "live" : failed ? "broken" : behind ? "behind" : "same"}`} />
            <span>{asking ? "Asking WordPress.org…" : failed ? "Not compared" : behind ? <><b>{newCount != null ? `${newCount} commit${newCount === 1 ? "" : "s"}` : "Newer"}</b> on the server</> : <b>Same</b>}</span>
          </div>
          <div className="rev"><div className="l">WordPress.org</div>
            <div className="n">{asking ? <span className="sk" /> : result?.serverRevision ? `r${result.serverRevision}` : <span style={{ color: "var(--label-3)" }}>—</span>}</div>
            <div className="s">{lastChange ? `last change ${ago(lastChange)}` : " "}</div></div>
        </div>

        {asking && <div style={{ margin: "12px 18px 6px" }}><div className="waiting-rows"><div className="r"><span className="sk" style={{ width: 64 }} /><span className="sk" style={{ width: "58%" }} /></div><div className="r"><span className="sk" style={{ width: 64 }} /><span className="sk" style={{ width: "44%" }} /></div></div></div>}

        {failed && <div className="cmp-err"><div className="banner-red selectable"><b>{failed.title}</b> {failed.text}</div></div>}

        {same && <div className="cmp-state"><b>Up to date</b>Your working copy has everything on WordPress.org.{local && local.changes > 0 ? ` You have ${local.changes} local change${local.changes === 1 ? "" : "s"}.` : " You have no local changes."}</div>}

        {behind && (
          <div className="cmp-body">
            <h4>Commits you don't have</h4>
            {!commits ? <div className="waiting-rows"><div className="r"><span className="sk" style={{ width: 64 }} /><span className="sk" style={{ width: "50%" }} /></div></div>
              : commits.length === 0 ? <p className="muted" style={{ fontSize: 12 }}>The server's newer revision didn't change files you have.</p>
              : commits.map((c) => (
                <div key={c.revision} className="cmt"><span className="cmt-r">r{c.revision}</span><span className="ell">{c.message ? <Linkify text={c.message.split("\n")[0]} github={product.githubRepositoryURL} /> : "No message"}</span>
                  <span className="cmt-m">{c.author ?? "unknown"}{c.date ? ` · ${ago(c.date)}` : ""}</span></div>
              ))}
            <h4 style={{ marginTop: 10 }}>{Array.isArray(files) ? `Update would change ${files.length} file${files.length === 1 ? "" : "s"}` : "Files Update would change"}</h4>
            {!files ? <div className="waiting-rows"><div className="r"><span className="sk" style={{ width: 16 }} /><span className="sk" style={{ width: "40%" }} /></div></div>
              : !Array.isArray(files) ? <p className="selectable" style={{ color: "var(--red)", fontSize: 12 }}>{files.error}</p>
              : <div className="flist">{files.map((f) => <div key={f.path}><span className={`fst ${ST[f.status] ?? "M"}`}>{ST[f.status] ?? "M"}</span><span className="ell">{f.path}</span></div>)}</div>}
          </div>
        )}

        <div className="cmp-foot">
          <span className="note">{asking ? "svn info" : failed ? <span className="mono">{result?.problem?.split("\n")[0]}</span> : behind && local && local.changes > 0 ? `Your ${local.changes} local change${local.changes === 1 ? " is" : "s are"} kept.` : ""}</span>
          {failed?.edit && <button className="btn" onClick={() => { onClose(); onEdit(); }}>Edit Product…</button>}
          <button className="btn" onClick={onClose}>{same ? "Done" : "Close"}</button>
          {failed && <button className="btn blue" onClick={() => setRun((n) => n + 1)}>Try Again</button>}
          {behind && <button className="btn blue" onClick={() => { onClose(); onUpdate(); }}>Update Working Copy</button>}
        </div>
      </div>
    </div>
  );
}
