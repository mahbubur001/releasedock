import { Product, ProductType, ReleaseRow, SvnStatus } from "../api";
import { ProductIcon } from "../components/ProductIcon";
import { shortName } from "../components/Sidebar";
import { ago, releaseTitle, stateLabel, stateTone } from "./format";

interface Props {
  products: Product[];
  releases: ReleaseRow[];
  onOpenProduct: (id: string) => void;
  /** Continues a waiting release in New Release. */
  onOpenRelease: (id: string) => void;
  svn?: SvnStatus;
  onCheckSvn: () => void;
}

/** What needs you now, recent outcomes, and every product at a glance. */
export function Overview({ products, releases, onOpenProduct, onOpenRelease, svn, onCheckSvn }: Props) {
  const week = Date.now() - 7 * 86_400_000;
  const releasedThisWeek = releases.filter((r) => r.state === "completed" && r.mode !== "dryRun" && r.createdAt > week).length;
  const waiting = releases.filter((r) => r.state === "previewed" || r.state === "approved");
  const attention = releases.filter((r) => r.state === "recoveryRequired");
  return (
    <div className="pad">
      {svn && !svn.version && svn.problem && (
        <Banner title="Subversion isn't installed" message="ReleaseDock uses the svn command to talk to WordPress.org. Install it with Homebrew, then check again.">
          <button className="btn" onClick={() => navigator.clipboard.writeText("brew install subversion")}>Copy “brew install subversion”</button>
          <button className="btn blue" onClick={onCheckSvn}>Check Again</button>
        </Banner>
      )}
      {svn?.version && svn.problem && (
        <Banner title="Subversion needs an update" message={svn.problem}>
          <button className="btn blue" onClick={onCheckSvn}>Check Again</button>
        </Banner>
      )}
      <div className="big">{attention.length ? "Needs attention." : "Good to ship."}</div>
      <div className="stats">
        <span>{releasedThisWeek} released this week</span>
        <span>{waiting.length} waiting for approval</span>
        <span>{attention.length} need attention</span>
      </div>
      <div className="grid2" style={{ marginTop: 22 }}>
        <div>
          <div className="h-sec">Waiting for you</div>
          {waiting.length + attention.length === 0 && <div className="card mini-feed"><div className="muted">Nothing waits for approval.</div></div>}
          {[...attention, ...waiting].map((r) => (
            <ResumeCard key={r.id} release={r} type={products.find((p) => p.id === r.productId)?.type ?? "plugin"} onOpen={() => onOpenRelease(r.id)} />
          ))}
        </div>
        <div>
          <div className="h-sec">Recent</div>
          <div className="card mini-feed">
            {releases.slice(0, 5).map((r) => (
              <div className="row" key={r.id}>
                <div style={{ flex: 1 }}>
                  <div>{releaseTitle(r)} <span className={`tag ${stateTone(r.state)}`}>{stateLabel[r.state] ?? r.state}</span></div>
                  <div className="muted" style={{ fontSize: 11.5 }}>
                    {r.committedRevision ? `r${r.committedRevision} · ` : ""}{ago(r.createdAt)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="h-sec">Products</div>
      <div className="grid2" style={{ gridTemplateColumns: "1fr 1fr" }}>
        {products.map((p) => (
          <div key={p.id} className="card prod-card" onClick={() => onOpenProduct(p.id)}>
            <ProductIcon id={p.id} type={p.type} size={36} />
            <div className="txt">
              <div className="n">{shortName(p.name)}</div>
              <div className="m muted">{p.type === "plugin" ? "Plugin" : "Theme"} · {p.slug}</div>
            </div>
            <div className="v">{p.currentVersion ?? "—"}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Swift `ResumeCard`: a release that waits for a decision, with the way forward. */
function ResumeCard({ release, type, onOpen }: { release: ReleaseRow; type: ProductType; onOpen: () => void }) {
  const recovery = release.state === "recoveryRequired";
  const detail = release.previewChanges !== undefined
    ? `${release.kind === "readmeUpdate" ? "Readme update" : "Prepared"} ${ago(release.updatedAt)} · ${release.previewChanges} SVN change(s)`
    : `Updated ${ago(release.updatedAt)}`;
  return (
    <div className="card resume-card">
      <div className="top">
        <ProductIcon id={release.productId} type={type} size={34} />
        <div><b>{releaseTitle(release)}</b><div className="muted" style={{ fontSize: 11.5 }}>{detail}</div></div>
        <span className={`tag ${recovery ? "orange" : "blue"}`} style={{ marginLeft: "auto" }}>{recovery ? "Recovery required" : "Ready to approve"}</span>
      </div>
      <div className="bottom">
        {release.checksPassed !== undefined && <span className="muted" style={{ fontSize: 11.5 }}>{release.checksPassed} checks passed · {release.warnings ?? 0} warning(s)</span>}
        <button className="btn blue" onClick={onOpen}>{recovery ? "Inspect…" : "Review & Publish"}</button>
      </div>
    </div>
  );
}

/** Swift's ProblemCard, as used for the svn banners. */
function Banner({ title, message, children }: { title: string; message: string; children: React.ReactNode }) {
  return (
    <div className="card status-card" style={{ marginTop: 0, marginBottom: 16 }}>
      <span className="sym orange">⚠</span>
      <div style={{ flex: 1 }}><h3>{title}</h3><p className="muted selectable">{message}</p></div>
      <div style={{ flex: "none", display: "flex", gap: 8 }}>{children}</div>
    </div>
  );
}
