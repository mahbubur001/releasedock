// The Settings window (⌘, or the gear in the sidebar): a port of the Swift app's SettingsView.
// Changes apply as they are made. Messages are copied from the Swift app.
import { ReactNode, useCallback, useEffect, useState } from "react";
import { homeDir } from "@tauri-apps/api/path";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import appIcon from "../../src-tauri/icons/128x128@2x.png";
import { api, AppInfo, AppSettings, DEFAULT_COMMIT_TIMEOUT_MINUTES, settingsApi, SvnStatus, updatesApi } from "../api";
import { useUpdateStatus } from "../updates/UpdateWindow";

const REPOSITORY = "https://github.com/mahbubur001/releasedock";
const TABS = ["General", "Subversion", "Checks", "Accounts", "Updates", "About"] as const;
type Tab = (typeof TABS)[number];

export function Settings() {
  const [tab, setTab] = useState<Tab>("General");
  const [settings, setSettings] = useState<AppSettings>();
  const [info, setInfo] = useState<AppInfo>();
  const [home, setHome] = useState("");
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    settingsApi.get().then(setSettings, (e) => setProblem(String(e)));
    api.appInfo().then(setInfo);
    settingsApi.uiTestTab().then((i) => i != null && TABS[i] && setTab(TABS[i]));
    homeDir().then((h) => setHome(h.replace(/[\\/]$/, "")), () => {});
  }, []);

  /** Saves one change; returns the error message, if any, for the field to show. */
  const update = useCallback(async (patch: Partial<Record<keyof AppSettings, unknown>>) => {
    try {
      setSettings(await settingsApi.update(patch));
      return undefined;
    } catch (e) {
      return String(e);
    }
  }, []);

  const tilde = (path: string) => (home && path.startsWith(home) ? "~" + path.slice(home.length) : path);
  const mac = info?.platform === "macos";

  return (
    <div className={`settings grouped platform-${info?.platform ?? "unknown"}`}>
      <div className="settings-tabs" data-tauri-drag-region>
        {TABS.map((name) => (
          <button key={name} className={`settings-tab ${tab === name ? "on" : ""}`} onClick={() => setTab(name)}>
            {ICONS[name]}
            {name}
          </button>
        ))}
      </div>
      <div className="settings-pane">
        {problem && <p className="field-error">{problem}</p>}
        {settings && tab === "General" && <General settings={settings} update={update} dataFolder={info?.dataFolder} tilde={tilde} />}
        {settings && tab === "Subversion" && <Subversion settings={settings} update={update} mac={mac} />}
        {settings && tab === "Checks" && <Checks settings={settings} update={update} mac={mac} tilde={tilde} />}
        {tab === "Accounts" && <Accounts mac={mac} />}
        {tab === "Updates" && <Updates settings={settings} update={update} />}
        {tab === "About" && <About version={info?.version} platform={info?.platform} />}
      </div>
    </div>
  );
}

type Update = (patch: Partial<Record<keyof AppSettings, unknown>>) => Promise<string | undefined>;

function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <>
      {title && <div className="sec-title">{title}</div>}
      <div className="group">{children}</div>
    </>
  );
}

function Row({ label, detail, children }: { label?: ReactNode; detail?: string; children?: ReactNode }) {
  return (
    <div className="row">
      {label !== undefined && <div className="lbl">{label}{detail && <small>{detail}</small>}</div>}
      <div className="val">{children}</div>
    </div>
  );
}

function Switch({ on, disabled, onChange }: { on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return <button role="switch" aria-checked={on} className={`switch ${on ? "on" : ""}`} disabled={disabled} onClick={() => onChange(!on)} />;
}

const Good = ({ children }: { children: ReactNode }) => (
  <span className="status ok selectable">
    <svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="currentColor" /><path d="m4.8 8.2 2.1 2.1 4.3-4.5" stroke="#fff" strokeWidth="1.6" fill="none" /></svg>
    {children}
  </span>
);
const Warn = ({ children }: { children: ReactNode }) => (
  <span className="status warn">
    <svg viewBox="0 0 16 16"><path d="M8 1.5 15 14H1z" fill="currentColor" /><path d="M8 6v4M8 11.6v.1" stroke="#000" strokeWidth="1.5" /></svg>
    {children}
  </span>
);

/** Renders `code` spans in hint text, like the Swift app's Markdown hints. */
function Hint({ text }: { text: string }) {
  return <p className="hint">{text.split("`").map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part))}</p>;
}

function General({ settings, update, dataFolder, tilde }: { settings: AppSettings; update: Update; dataFolder?: string; tilde: (p: string) => string }) {
  const [error, setError] = useState<string>();
  const exportDiagnostics = () => settingsApi.exportDiagnostics().then(() => setError(undefined), (e) => setError(String(e)));
  return (
    <>
      <Section title="Notifications">
        <Row label="Notify about releases and updates" detail="Release finished, approval needed, a release is live, a new ReleaseDock version.">
          <Switch on={settings.notificationsEnabled} onChange={(on) => update({ notificationsEnabled: on })} />
        </Row>
      </Section>
      <Section title="Data">
        <Row label="Data folder">
          {dataFolder && <button className="link" onClick={() => settingsApi.openDataFolder()} title={dataFolder}>{tilde(dataFolder)}</button>}
        </Row>
        <Row label="Diagnostics" detail="Products, recent releases and logs. Credentials are never included.">
          <button className="btn" onClick={exportDiagnostics}>Export…</button>
        </Row>
        {error && <div className="field-error">{error}</div>}
      </Section>
    </>
  );
}

function Subversion({ settings, update, mac }: { settings: AppSettings; update: Update; mac: boolean }) {
  const [svn, setSvn] = useState<SvnStatus>();
  const [path, setPath] = useState(settings.svnExecutablePath);
  const [problem, setProblem] = useState<string>();
  useEffect(() => { api.svnStatus().then(setSvn); }, []);
  const savePath = async () => {
    if (path.trim() === settings.svnExecutablePath) return setProblem(undefined);
    setProblem(await update({ svnExecutablePath: path }));
  };
  const install = mac
    ? "Install Subversion with `brew install subversion` if it is missing."
    : "Install Subversion with TortoiseSVN (with “command line client tools”) or SlikSVN if it is missing.";
  return (
    <>
      <Section title="Subversion">
        <Row label="Detected">
          {svn === undefined ? <span className="muted">Checking…</span>
            : svn.version && !svn.problem ? <Good>{svn.version} at {svn.executable}</Good>
            : <Warn>{svn.problem ?? "Not found"}</Warn>}
        </Row>
        <div className="row">
          <input className="field" aria-label="svn executable" value={path} spellCheck={false}
            placeholder={mac ? "Automatic (Homebrew, MacPorts, /usr/bin)" : "Automatic (TortoiseSVN, SlikSVN, PATH)"}
            onChange={(e) => setPath(e.target.value)} onBlur={savePath} onKeyDown={(e) => e.key === "Enter" && savePath()} />
        </div>
        {problem && <div className="field-error">{problem}</div>}
        <Row label="Commit timeout">
          <select className="field" value={settings.commitTimeoutMinutes ?? DEFAULT_COMMIT_TIMEOUT_MINUTES}
            onChange={(e) => update({ commitTimeoutMinutes: Number(e.target.value) })}>
            {[15, 30, 60, 120].map((m) => <option key={m} value={m}>{m} minutes</option>)}
          </select>
        </Row>
      </Section>
      <Hint text={`${install} WordPress.org can take minutes to finish committing a large release; if a commit still times out, ReleaseDock checks the repository instead of retrying. Changes to the path or timeout take effect after restarting ReleaseDock.`} />
    </>
  );
}

function Checks({ settings, update, mac, tilde }: { settings: AppSettings; update: Update; mac: boolean; tilde: (p: string) => string }) {
  const [php, setPhp] = useState<string | null>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => { settingsApi.phpPath().then(setPhp); }, []);
  const wordpress = settings.pluginCheckWordPressPath?.trim() ? settings.pluginCheckWordPressPath : undefined;
  const choose = async () => {
    const folder = await open({ directory: true, title: "Choose the folder that contains wp-config.php" });
    if (typeof folder !== "string") return;
    setProblem(await update({ pluginCheckWordPressPath: folder }));
  };
  return (
    <>
      <Section title="PHP lint">
        <Row label="PHP">
          {php === undefined ? null : php ? <Good>Uses {php}</Good>
            : <Warn>{mac ? <>Not found. Install it with <code>brew install php</code>.</> : "Not found. Install PHP and add it to PATH."}</Warn>}
        </Row>
      </Section>
      <Section title="Plugin Check">
        <Row label="WordPress install">
          <span className="trunc" title={wordpress}>{wordpress ? tilde(wordpress) : "Off"}</span>
          {wordpress && <button className="btn" onClick={() => { setProblem(undefined); update({ pluginCheckWordPressPath: null }); }}>Turn Off</button>}
          <button className="btn" onClick={choose}>Choose…</button>
        </Row>
        {problem && <div className="field-error">{problem}</div>}
      </Section>
      <Hint text={`Plugin Check runs \`wp plugin check\` in a local WordPress install that has the Plugin Check plugin active (WP-CLI${mac ? ": `brew install wp-cli`" : ""}). Findings are shown as warnings; WordPress.org runs the same checks on every release.`} />
    </>
  );
}

function Accounts({ mac }: { mac: boolean }) {
  const [stored, setStored] = useState<boolean>();
  const [token, setToken] = useState("");
  const [problem, setProblem] = useState<string>();
  useEffect(() => { settingsApi.githubTokenStored().then(setStored); }, []);
  const save = async () => {
    if (!token) return;
    try {
      await settingsApi.saveGithubToken(token);
      setToken("");
      setStored(true);
      setProblem(undefined);
    } catch (e) {
      setProblem(String(e));
    }
  };
  const remove = () => settingsApi.removeGithubToken().then(() => setStored(false), (e) => setProblem(String(e)));
  const keychain = mac ? "Keychain" : "system credential store";
  return (
    <>
      <Section title="GitHub releases">
        {stored ? (
          <Row label="Release token">
            <Good>Stored in {mac ? "Keychain" : "Credential Manager"}</Good>
            <button className="btn danger" onClick={remove}>Remove</button>
          </Row>
        ) : stored === false ? (
          <div className="row">
            <input className="field" type="password" aria-label="Release token" value={token} placeholder="Needed only for products that create GitHub releases"
              onChange={(e) => setToken(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
            <button className="btn" onClick={save} disabled={!token}>Save</button>
          </div>
        ) : null}
        {problem && <div className="field-error">{problem}</div>}
      </Section>
      <Hint text={`A fine-grained token limited to your plugin and theme repositories, with Contents: read and write. It is stored in the ${keychain}. WordPress.org SVN passwords are asked for on the first commit and kept in the ${mac ? "Keychain" : "credential store"} too.`} />
    </>
  );
}

/** Swift UpdateSettings, on the Tauri updater (src-tauri/src/updates.rs). */
function Updates({ settings, update }: { settings?: AppSettings; update: Update }) {
  const status = useUpdateStatus();
  if (!status) return null;
  const available = status.available;
  const headline = available ? `ReleaseDock ${available.version} is available` : `ReleaseDock ${status.currentVersion}`;
  const detail = [available ? `You have ${status.currentVersion}` : `Version ${status.currentVersion}`,
    status.prefs.lastCheck ? `checked ${agoText(status.prefs.lastCheck)}` : undefined].filter(Boolean).join(" · ");
  const busy = status.phase.kind === "checking";
  let host = status.feedUrl;
  try { host = new URL(status.feedUrl).host; } catch { /* keep the text */ }
  return (
    <>
      <Section>
        <div className="upd">
          <AppIcon size={48} />
          <div className="t"><b>{headline}</b><span>{detail}</span></div>
          {available
            ? <button className="btn blue" onClick={() => updatesApi.openWindow()}>Update…</button>
            : <button className="btn" disabled={!status.configured || busy} onClick={() => updatesApi.check(true)}>Check Now</button>}
        </div>
      </Section>
      {status.configured ? (
        <>
          <Section title="Preferences">
            <Row label="Check for updates automatically">
              <Switch on={status.prefs.automaticChecks} onChange={(on) => updatesApi.setPrefs({ automaticChecks: on })} />
            </Row>
            <Row label="Download updates in the background">
              <Switch on={status.prefs.automaticDownloads} disabled={!status.prefs.automaticChecks} onChange={(on) => updatesApi.setPrefs({ automaticDownloads: on })} />
            </Row>
            <Row label="Channel" detail={status.currentVersion.includes("-") ? "This is a beta build, so it gets beta updates until a stable version is released." : undefined}>
              <span className="seg-ctl">
                {(["stable", "beta"] as const).map((c) => (
                  <button key={c} className={(settings?.updateChannel ?? "stable") === c ? "on" : ""} onClick={() => update({ updateChannel: c })}>{c === "stable" ? "Stable" : "Beta"}</button>
                ))}
              </span>
            </Row>
          </Section>
          <Section title="Source">
            <Row label="Update feed" detail="Signed latest.json, read directly; no GitHub API calls or rate limits.">
              <button className="link web" onClick={() => openUrl(status.feedUrl)}>{host} ↗</button>
            </Row>
          </Section>
        </>
      ) : (
        <Section>
          <Row label="In-app updates"><span className="muted" style={{ textAlign: "right" }}>{status.disabledReason ?? "Disabled"}</span></Row>
        </Section>
      )}
      <Hint text="Updates download over HTTPS and install only if their signature matches the key built into this app." />
    </>
  );
}

function agoText(ms: number) {
  const minutes = Math.round((Date.now() - ms) / 60_000);
  if (minutes < 1) return "just now";
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (minutes < 60) return rtf.format(-minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (hours < 24) return rtf.format(-hours, "hour");
  return rtf.format(-Math.round(hours / 24), "day");
}

function About({ version, platform }: { version?: string; platform?: string }) {
  const [os, setOs] = useState("");
  const [svn, setSvn] = useState<string>();
  useEffect(() => {
    settingsApi.osVersion().then(setOs);
    api.svnStatus().then((s) => setSvn(s.version ?? "Not found"));
  }, []);
  const osName = platform === "macos" ? "macOS" : platform === "windows" ? "Windows" : "Linux";
  return (
    <div className="about">
      <AppIcon size={72} />
      <h1>ReleaseDock</h1>
      <div className="ver selectable">Version {version}</div>
      <p>Ship WordPress.org plugins and themes from a ZIP or folder: inspect, validate, preview and commit to SVN safely.</p>
      <div className="links">
        <button className="btn" onClick={() => openUrl(`${REPOSITORY}/blob/main/CHANGELOG.md`)}>Changelog</button>
        <button className="btn" onClick={() => openUrl(REPOSITORY)}>GitHub</button>
        <button className="btn" onClick={() => openUrl(`${REPOSITORY}/issues/new`)}>Report an Issue</button>
      </div>
      <div className="group">
        <Row label={osName}><span className="trunc selectable">{os}</span></Row>
        <Row label="Subversion"><span className="trunc">{svn}</span></Row>
        <Row label="Updates by"><button className="link web" onClick={() => openUrl("https://v2.tauri.app/plugin/updater/")}>Tauri updater</button></Row>
      </div>
      <div className="copy">© 2026 Mahbubur Rahman · MIT License</div>
    </div>
  );
}

function AppIcon({ size }: { size: number }) {
  return <img className="app-icon" src={appIcon} width={size} height={size} alt="" />;
}

const icon = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">{d}</svg>;
const ICONS: Record<Tab, ReactNode> = {
  General: icon(<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M21.5 12h-3M5.5 12h-3M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1M18.7 18.7l-2.1-2.1M7.4 7.4 5.3 5.3" /></>),
  Subversion: icon(<><circle cx="6" cy="5" r="2" /><circle cx="6" cy="19" r="2" /><circle cx="18" cy="8" r="2" /><path d="M6 7v10M18 10c0 4-6 3-11.2 7.5" /></>),
  Checks: icon(<><path d="M12 2.5 4 5.5v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10v-6z" /><path d="m8.5 12 2.5 2.5 4.5-5" /></>),
  Accounts: icon(<><circle cx="8" cy="12" r="4" /><path d="M12 12h9M18 12v3M15 12v2" /></>),
  Updates: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 7v9M8 12.5l4 4 4-4" /></>),
  About: icon(<><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5v.1" /></>),
};
