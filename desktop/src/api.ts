// Typed wrappers around the Rust commands in src-tauri/src/commands.rs.
import { invoke } from "@tauri-apps/api/core";

export type ProductType = "plugin" | "theme";
export type ReleaseMode = "dryRun" | "assisted" | "automatic";

/** A product as stored by ReleaseDock (rd_model::Product). */
export interface Product {
  id: string;
  name: string;
  slug: string;
  type: ProductType;
  svnRepositoryURL: string;
  workingCopyPath: string;
  currentVersion?: string;
  releaseMode: ReleaseMode;
  lastSuccessfulRelease?: { releaseID: string; version: string; revision?: number; date: number };
  assetsPath?: string;
  localDevelopmentPath?: string;
  svnUsername?: string;
  /** Automatic publishing is allowed only when this is on and the mode is automatic. */
  automationEnabled: boolean;
  /** The last commit message template used for this product (Swift `rememberCommitTemplate`). */
  commitMessageTemplate?: string;
  buildCommand?: string;
  githubRepositoryURL?: string;
  githubRelease?: { enabled: boolean; tagPrefix: string };
  /** Download every tag into the working copy; off (missing) keeps older tags as empty folders. */
  downloadAllTags?: boolean;
  /** The sidebar group it's listed under. */
  group?: string;
}

export interface ReleaseRow {
  id: string;
  productId: string;
  productName: string;
  version?: string;
  previousVersion?: string;
  state: string;
  kind: string;
  mode: ReleaseMode;
  committedRevision?: number;
  /** Recovery proved the commit did not land: Abandon and Publish Again are offered. */
  verifiedNotCommitted: boolean;
  /** Milliseconds since 1970. */
  createdAt: number;
  updatedAt: number;
  restoresVersion?: string;
  commitTemplate?: string;
  /** Milliseconds since 1970, when completed. */
  completedAt?: number;
  previewChanges?: number;
  checksPassed?: number;
  warnings?: number;
}

export interface AppInfo {
  version: string;
  platform: string;
  dataFolder?: string;
  storeError?: string;
}

export interface SvnStatus {
  version?: string;
  executable?: string;
  problem?: string;
}

export const api = {
  /** Shows a file in Finder / Explorer / the file manager. */
  reveal: (path: string) => invoke<void>("reveal_path", { path }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  quit: () => invoke<void>("quit_app"),
  appInfo: () => invoke<AppInfo>("app_info"),
  products: () => invoke<Product[]>("products"),
  productIcon: (productId: string) => invoke<string | null>("product_icon", { productId }),
  /** banner-1544x500 or banner-772x250 from the assets folder or the working copy's assets/. */
  productBanner: (productId: string) => invoke<string | null>("product_banner", { productId }),
  releases: (productId?: string) => invoke<ReleaseRow[]>("releases", { productId }),
  svnStatus: () => invoke<SvnStatus>("svn_status"),
  uiTestRelease: () => invoke<UiTestRelease | null>("ui_test_release"),
  uiTestView: () => invoke<{ productId: string; tab: string; transcript: boolean; action?: string | null } | null>("ui_test_view"),
};

/** Seconds since 2001-01-01 (Swift `Date`) to a JavaScript Date. */
export function swiftDate(seconds: number): Date {
  return new Date((seconds + 978_307_200) * 1000);
}

// MARK: Releases

export type ReleaseKind = "version" | "readmeUpdate";

export interface ValidationResult {
  check: string;
  name: string;
  status: "passed" | "warning" | "failed" | "skipped";
  severity: "info" | "warning" | "error";
  message: string;
  filePath?: string;
  suggestion?: string;
}

export interface PreviewChange {
  path: string;
  kind: "added" | "modified" | "deleted" | "replaced" | "propertyChanged";
  isDirectory: boolean;
  isCopy?: boolean;
}

export interface ReviewDetails {
  automationReasons: string[];
  whatsNew?: string;
  upgradeNotice?: string;
  directoryTracked: boolean;
  githubEnabled: boolean;
}

/** The parts of a release record (rd_records::ReleaseRecord) the UI shows. */
export interface ReleaseRecord {
  id: string;
  /** Swift-style enum encoding: `{"zip":{"path":…}}` or `{"folder":{"path":…}}`. */
  source?: { zip?: { path: string }; folder?: { path: string } };
  productID: string;
  productName: string;
  productType: "plugin" | "theme";
  /** Absent in older records, where it means a version release. */
  releaseKind?: ReleaseKind;
  restoresVersion?: string;
  inspection?: {
    sourceKind: "zip" | "folder" | string;
    sha256: string;
    includedEntries: { path: string; kind: "file" | "directory" | string; size: number }[];
    totalUncompressedSize: number;
    issues: { path?: string; message: string; excluded: boolean }[];
  };
  build?: { command: string; exitCode: number; durationSeconds: number; outputTail: string };
  candidate?: { entries: unknown[] };
  repository?: { workingCopyChanges: string[] };
  state: string;
  mode: ReleaseMode;
  version?: string;
  previousVersion?: string;
  errors: string[];
  guidance: string[];
  committedRevision?: number;
  verifiedNotCommitted: boolean;
  /** Seconds since 2001 (Swift `Date`); see `swiftDate`. */
  createdAt: number;
  transitions: { from?: string; to: string; at: number; note?: string }[];
  /** The summary line as edited on Review (used instead of the template). */
  commitSummary?: string;
  manifestPath?: string;
  directoryStatus?: { state: "pending" | "live" | "superseded" | "notListed"; listedVersion?: string; checkedAt: number; liveSince?: number };
  githubRelease?: { tag: string; url?: string; assetName?: string; alreadyExisted: boolean; notes: string[]; error?: string };
  gitCommit?: string;
  detected?: { type: "plugin" | "theme"; name?: string; mainFile?: string };
  validation?: { results: ValidationResult[]; blockOnWarnings: boolean };
  preview?: { changes: PreviewChange[]; diffExcerpt: string; diffTruncated: boolean; commitMessage: string };
  verification?: {
    committedRevision?: number;
    tagExists: boolean;
    tagURL: string;
    missingFiles: string[];
    unexpectedFiles: string[];
    checksumMismatches: string[];
    notes: string[];
  };
}

export interface PipelineEvent {
  releaseId: string;
  state: string;
  message: string;
  at: number;
}

/** How far a running `svn commit` got (`commit-progress` events). */
export interface CommitProgress {
  releaseId: string;
  paths: number;
  totalPaths: number;
  filesSent: number;
  totalFiles: number;
  /** 0–1; never 1 before svn reports the committed revision. */
  fraction: number;
  action?: string;
  path?: string;
}

export interface CommandError {
  message: string;
  needsCredentials: boolean;
  /** The failed svn command's kind, e.g. "network", "workingCopyLocked", "notAWorkingCopy". */
  svnKind?: string;
}

export const releases = {
  sourceKind: (path: string) => invoke<"zip" | "folder" | null>("source_kind", { path }),
  prepare: (args: { productId: string; sourcePath: string; mode: ReleaseMode; kind: ReleaseKind; commitTemplate?: string }) =>
    invoke<ReleaseRecord>("prepare_release", args),
  /** `automatic`: Swift “Publish Automatically”; the pipeline checks the AutomationGate itself. */
  /** Swift “Check Now” on the Done screen. */
  refreshDirectory: (releaseId: string) => invoke<ReleaseRecord>("refresh_directory_status", { releaseId }),
  publishGitHub: (releaseId: string) => invoke<ReleaseRecord>("publish_github_release", { releaseId }),
  approveAndPublish: (releaseId: string, automatic = false) =>
    invoke<ReleaseRecord>("approve_and_publish", { releaseId, automatic }),
  get: (releaseId: string) => invoke<ReleaseRecord | null>("release", { releaseId }),
  /** Automation reasons and What's new for the Review screen. */
  review: (releaseId: string) => invoke<ReviewDetails>("release_review", { releaseId }),
  /** Changed images in /assets: live now vs. this release (only before publishing). */
  assetImages: (releaseId: string) => invoke<AssetImage[]>("release_asset_images", { releaseId }),
  /** Swift `CommitMessageTemplate.problem`; null when the template is fine (or empty). */
  templateProblem: (template: string) => invoke<string | null>("commit_template_problem", { template }),
  cancel: (releaseId: string) => invoke<ReleaseRecord>("cancel_release", { releaseId }),
  /** Stops a preparing or publishing release until its commit starts; false once it can't be. */
  cancelRunning: (releaseId: string) => invoke<boolean>("cancel_running_release", { releaseId }),
  /** Swift “Inspect Repository”: asks the server whether an interrupted commit landed. */
  recover: (releaseId: string) => invoke<ReleaseRecord>("recover_release", { releaseId }),
  /** Review: a new summary line for the commit message; the preview is rebuilt. */
  setCommitSummary: (releaseId: string, summary: string) => invoke<ReleaseRecord>("set_commit_summary", { releaseId, summary }),
  /** Only for a release verified as not committed. */
  abandon: (releaseId: string) => invoke<ReleaseRecord>("abandon_release", { releaseId }),
  storeCredentials: (productId: string, username: string, password: string) =>
    invoke<void>("store_credentials", { productId, username, password }),
  /** Exports an older version, sets the new version and prepares it (stops at the review). */
  prepareRestore: (args: { productId: string; oldVersion: string; newVersion: string; notes: string; mode: ReleaseMode }) =>
    invoke<ReleaseRecord>("prepare_restore", args),
};

/** The message of a rejected command, whether a CommandError or a plain string. */
export function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) return String((error as CommandError).message);
  return String(error);
}

export function svnKind(error: unknown): string | undefined {
  return error && typeof error === "object" ? (error as CommandError).svnKind : undefined;
}

/** WordPress.org refused (or accepted) a product's SVN login during a commit: the sidebar marks the product until
 *  a commit works or the product is saved again. Background checks read anonymously, so only commits can tell. */
export const loginEvents = {
  failed: (productId: string) => window.dispatchEvent(new CustomEvent("rd-login", { detail: { productId, failed: true } })),
  ok: (productId: string) => window.dispatchEvent(new CustomEvent("rd-login", { detail: { productId, failed: false } })),
};

export function needsCredentials(error: unknown): boolean {
  return !!error && typeof error === "object" && (error as CommandError).needsCredentials === true;
}

/** Debug builds: a release to run automatically (see commands::ui_test_release). */
export interface UiTestRelease {
  productId: string;
  sourcePath: string;
  mode: ReleaseMode;
  publish: boolean;
}

// MARK: Product tabs

export interface ActivityEntry {
  revision: number;
  author?: string;
  date?: number;
  message: string;
  paths: { action: string; path: string }[];
  tag?: string;
  byReleaseDock: boolean;
}

export interface TagRow {
  version: string;
  revision?: number;
  date?: number;
  author?: string;
  byReleaseDock: boolean;
}

export interface WorkingCopyChange {
  path: string;
  status: string;
  isConflict: boolean;
  isTreeConflict: boolean;
}

/** Live counts of a running svn update, checkout or revert (`working-copy-progress`). */
export interface WorkingCopyProgress {
  productId: string;
  phase: "update" | "revert" | null;
  files: number;
  added: number;
  updated: number;
  deleted: number;
  conflicted: number;
  reverted: number;
  path: string | null;
}

export interface WorkingCopyState {
  exists: boolean;
  /** Only from `workingCopy`: whether the folder is there at all. */
  folderExists?: boolean;
  revision?: number;
  changes: WorkingCopyChange[];
}

/** How a working copy compares with the server (`compare_working_copy_with_server`). */
/** A search through a product's whole history (`activity_search`). */
export interface LogSearch {
  entries: ActivityEntry[];
  /** How many commits were searched. */
  searched: number;
  truncated: boolean;
  /** WordPress.org couldn't be asked for new commits, so only the kept history was searched. */
  problem?: string | null;
}

export interface ServerComparison {
  localRevision?: number;
  /** The last revision that changed this product on the server. */
  serverRevision?: number;
  behind: boolean;
  problem?: string;
  /** For example `network` or `authenticationFailed`. */
  problemKind?: string;
}

export interface VersionChange {
  path: string;
  status: string;
  isDirectory: boolean;
}

/** WordPress.org Trac for a product's SVN URL (plugins.trac / themes.trac), if it is on WordPress.org. */
export function tracBase(svnUrl: string): { host: string; slug: string } | undefined {
  const m = /^https?:\/\/(plugins|themes)\.svn\.wordpress\.org\/([^/?#]+)/i.exec(svnUrl);
  return m ? { host: `https://${m[1].toLowerCase()}.trac.wordpress.org`, slug: m[2] } : undefined;
}

export interface IncomingChange {
  path: string;
  status: string;
  /** Also changed locally: Update merges it. */
  local: boolean;
}

export interface AssetImage {
  path: string;
  before?: string;
  beforeBytes?: number;
  after?: string;
  afterBytes?: number;
}

export interface TranscriptEntry {
  id: string;
  date: string;
  productID: string;
  releaseID?: string;
  operation: string;
  command: string;
  exitCode?: number;
  duration: number;
  output: string;
  failure?: string;
}

/** A working-copy file in the editor (file_edit.rs). */
export interface EditableFile {
  text: string;
  base?: string | null;
  crlf: boolean;
  readOnly?: { kind: "theme" | "tag" | "notTrunk" | "minified" | "vendor" | "stableTrunk" | "conflict"; message: string } | null;
  stableTag?: string | null;
}

export interface Blame {
  lines: { text: string; revision?: number | null; author?: string | null; date?: string | null }[];
  /** First line of each commit's message, by revision. */
  messages: Record<string, string>;
}

export const editApi = {
  /** Show Authors: each line's last commit (`svn blame`). */
  blame: (productId: string, path: string) => invoke<Blame>("file_blame", { productId, path }),
  read: (productId: string, path: string) => invoke<EditableFile>("read_editable_file", { productId, path }),
  /** Saves to the working copy only. */
  write: (productId: string, path: string, text: string) => invoke<void>("write_editable_file", { productId, path, text }),
  checks: (productId: string, path: string) => invoke<{ state: "ok" | "warning" | "error"; text: string }[]>("edit_checks", { productId, path }),
};

export const productTabs = {
  activity: (productId: string, limit = 50) => invoke<ActivityEntry[]>("activity", { productId, limit }),
  releasedVersions: (productId: string) => invoke<{ tags: TagRow[]; stableTag?: string }>("released_versions", { productId }),
  /** Saves the version WordPress.org serves when it is newer than the saved one (released on another computer). */
  syncReleasedVersion: (productId: string) => invoke<string | null>("sync_released_version", { productId }),
  /** Size in bytes of each tags/<version> (kept once read; tags never change). Only some are read per call. */
  tagSizes: (productId: string, versions: string[]) => invoke<Record<string, number>>("tag_sizes", { productId, versions }),
  workingCopy: (productId: string) => invoke<WorkingCopyState>("working_copy", { productId }),
  update: (productId: string) => invoke<WorkingCopyState>("update_working_copy", { productId }),
  /** Whether every tag is downloaded in full (svn's depth); null without a working copy. */
  olderTagsDownloaded: (productId: string) => invoke<boolean | null>("older_tags_downloaded", { productId }),
  revert: (productId: string) => invoke<string | null>("revert_working_copy", { productId }),
  cleanUp: (productId: string) => invoke<void>("clean_up_working_copy", { productId }),
  /** One read-only `svn info`: whether `svn update` would bring changes from WordPress.org. */
  /** Unread commits (not by ReleaseDock, newer than the last seen); also notifies about new ones. */
  activityStatus: (productId: string) => invoke<{ seen: number; unread: number[] }>("activity_status", { productId }),
  markActivityRead: (productId: string, revision: number) => invoke<void>("mark_activity_read", { productId, revision }),
  /** Files that differ between two versions ("trunk" or a tag's version), read from the server. */
  compareVersions: (productId: string, from: string, to: string) => invoke<VersionChange[]>("compare_versions", { productId, from, to }),
  /** `svn cleanup --vacuum-pristines`. */
  /** The `.svn` folder's size in bytes before and after. */
  vacuum: (productId: string) => invoke<{ before: number; after: number }>("vacuum_working_copy", { productId }),
  /** What Update would bring (`svn status --show-updates`). */
  incoming: (productId: string) => invoke<IncomingChange[]>("incoming_changes", { productId }),
  /** Every commit to the product matching a search, newest first (words, "phrases", -exclusions, r123). */
  searchActivity: (productId: string, query: string) => invoke<LogSearch>("activity_search", { productId, query }),
  compareWithServer: (productId: string) => invoke<ServerComparison>("compare_working_copy_with_server", { productId }),
  resolve: (productId: string, paths: string[], keeping: "server" | "mine") =>
    invoke<WorkingCopyState & { backup?: string }>("resolve_conflicts", { productId, paths, keeping }),
  transcript: (productId: string, releaseId?: string) => invoke<TranscriptEntry[]>("transcript", { productId, releaseId }),
};

// MARK: Product menu

export interface SidebarLayout { groups: string[]; products: string[] }

export const productMenuApi = {
  /** Backs up local changes, checks out again and moves the old working copy to the Trash. */
  freshCheckout: (productId: string) => invoke<{ backup?: string | null; kept?: string | null }>("fresh_checkout", { productId }),
  /** `radius-booking.1.0.24.zip`, or `radius-booking-trunk.zip`. */
  zipName: (productId: string, version: string) => invoke<string>("version_zip_name", { productId, version }),
  /** `svn export` of a released version (or "trunk") zipped to `destination`. */
  downloadVersion: (productId: string, version: string, destination: string) =>
    invoke<void>("download_version", { productId, version, destination }),
  openInTerminal: (path: string) => invoke<void>("open_in_terminal", { path }),
  /** null removes the product from its group. */
  setGroup: (productId: string, group: string | null) => invoke<void>("set_product_group", { productId, group }),
  /** The sidebar's groups in order, empty ones included, and the products in order (src-tauri/src/sidebar_groups.rs). */
  sidebarGroups: () => invoke<SidebarLayout>("sidebar_groups"),
  /** Moves products between groups and saves the group and product order in one go; returns the new layout. */
  applyGroups: (changes: { productId: string; group: string | null }[], order: string[], productOrder?: string[]) =>
    invoke<SidebarLayout>("apply_sidebar_groups", { changes, order, productOrder: productOrder ?? null }),
};

/** The product's WordPress.org page, if its SVN repository is on WordPress.org. */
export function directoryPage(svnUrl: string): string | undefined {
  const m = /^https?:\/\/(plugins|themes)\.svn\.wordpress\.org\/([^/?#]+)/i.exec(svnUrl);
  return m ? `https://wordpress.org/${m[1].toLowerCase()}/${m[2]}/` : undefined;
}

// MARK: Product screen v3

/** A WordPress.org answer from ReleaseDock's cache (`problem` set when refreshing failed). */
export interface Cached<T> {
  data: T;
  /** Milliseconds since 1970. */
  fetchedAt: number;
  problem?: string | null;
}

export interface DirectoryInfo {
  name?: string | null;
  version?: string | null;
  tested?: string | null;
  requires?: string | null;
  requiresPhp?: string | null;
  activeInstalls?: number | null;
  downloaded?: number | null;
  /** 0–100. */
  rating?: number | null;
  numRatings?: number | null;
  /** One- to five-star counts. */
  ratings: number[];
  supportThreads?: number | null;
  supportThreadsResolved?: number | null;
  stableTag?: string | null;
  lastUpdated?: string | null;
  versions: string[];
  previewLink?: string | null;
}

export interface DirectoryStats {
  info?: DirectoryInfo | null;
  /** Oldest first. */
  downloads: { date: string; count: number }[];
  summary?: { today: number; yesterday: number; lastWeek: number; allTime: number } | null;
  /** By major.minor version, newest first, "other" last. Plugins only. */
  versionShare: { version: string; percent: number }[];
  currentWordpress?: string | null;
}

export interface FeedItem {
  kind: "support" | "review";
  title: string;
  link: string;
  author?: string | null;
  /** Seconds since 1970. */
  date?: number | null;
  stars?: number | null;
  replies?: number | null;
}

export interface ProductHealth {
  release: ValidationResult[];
  readme: ValidationResult[];
  readmeFacts: { tested?: string | null; stableTag?: string | null; shortDescriptionLength?: number | null; tags: number; bytes?: number | null; changelog: string[] };
  assets: ValidationResult[];
  majorsBehind?: number | null;
  currentWordpress?: string | null;
}

export interface TreeEntry {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  size?: number | null;
  /** When the file on disk last changed (ms since 1970). */
  modified?: number | null;
  /** Local status, e.g. "modified"; null when unchanged. */
  status?: string | null;
  revision?: number | null;
  changesInside: boolean;
}

export const screenApi = {
  directoryStats: (productId: string, refresh = false) => invoke<Cached<DirectoryStats>>("directory_stats", { productId, refresh }),
  directoryFeed: (productId: string, refresh = false) => invoke<Cached<FeedItem[]>>("directory_feed", { productId, refresh }),
  health: (productId: string) => invoke<ProductHealth>("product_health", { productId }),
  commitsBetween: (productId: string, from: string, to: string) => invoke<ActivityEntry[]>("commits_between", { productId, from, to }),
  /** What one commit changed in this product (unified diff text). */
  commitDiff: (productId: string, revision: number) => invoke<string>("commit_diff", { productId, revision }),
  tree: (productId: string) => invoke<{ exists: boolean; entries: TreeEntry[]; truncated: boolean }>("working_copy_tree", { productId }),
  fileDiff: (productId: string, path: string) => invoke<string>("file_diff", { productId, path }),
  /** What Update would bring to one file (BASE → the server's latest). */
  incomingDiff: (productId: string, path: string) => invoke<string>("incoming_diff", { productId, path }),
  /** Every commit that changed one file, newest first. */
  fileHistory: (productId: string, path: string, limit = 50) => invoke<ActivityEntry[]>("file_history", { productId, path, limit }),
  /** Commits chosen trunk files without releasing; returns the revision. */
  commitToTrunk: (productId: string, paths: string[], message: string) => invoke<number>("commit_to_trunk", { productId, paths, message }),
  /** Commits the chosen trunk/ and assets/ changes as one revision; returns it. */
  commitChanges: (productId: string, paths: string[], message: string) => invoke<number>("commit_changes", { productId, paths, message }),
  /** Backs up the chosen changes and reverts only them; returns the backup's path. */
  revertFiles: (productId: string, paths: string[]) => invoke<string>("revert_files", { productId, paths }),
  /** Deletes one unchanged assets/ file and commits just that; returns the revision. */
  deleteAsset: (productId: string, path: string, message: string) => invoke<number>("delete_asset", { productId, path, message }),
  /** Moves a working-copy file that isn't in SVN to the Trash. */
  trashFile: (productId: string, path: string) => invoke<void>("trash_file", { productId, path }),
  /** The product's assets folder copy of an assets/ file, when it has one. */
  assetFolderCopy: (productId: string, path: string) => invoke<string | null>("asset_folder_copy", { productId, path }),
  /** A data URL, or null when the image can't be read. */
  fileImage: (productId: string, path: string, base: boolean) => invoke<string | null>("file_image", { productId, path, base }),
};

// MARK: Add Product v2

export interface FoundProduct {
  slug: string;
  name: string;
  productType: ProductType;
  version?: string | null;
  activeInstalls?: number | null;
  /** https URL of the icon (plugins) or screenshot (themes). */
  icon?: string | null;
  /** Already in ReleaseDock. */
  added: boolean;
}

export interface SetupSuggestion {
  destination: string;
  existingCheckout: boolean;
  destinationBusy: boolean;
  developmentFolder?: string | null;
  developmentVersion?: string | null;
  assetsFolder?: string | null;
  buildCommand?: string | null;
  github?: string | null;
  username?: string | null;
  passwordSaved: boolean;
  releaseMode?: ReleaseMode | null;
  alreadyAdded: boolean;
}

export interface IdentifiedPath {
  kind: "workingCopy" | "development" | "zip" | "unknown";
  slug?: string | null;
  productType?: ProductType | null;
  name?: string | null;
  version?: string | null;
  repositoryUrl?: string | null;
  revision?: number | null;
  message?: string | null;
}

export const addApi = {
  search: (query: string) => invoke<FoundProduct[]>("directory_search", { query }),
  author: (username: string) => invoke<FoundProduct[]>("directory_author", { username }),
  account: () => invoke<{ username?: string | null; products: number; passwordSaved: boolean }>("account_guess"),
  suggest: (slug: string, productType: ProductType, development?: string) =>
    invoke<SetupSuggestion>("suggest_setup", { slug, productType, development }),
  identify: (path: string) => invoke<IdentifiedPath>("identify_path", { path }),
};

// MARK: Settings

/** The Swift app's `AppSettings` (key `app.settings`), shared by both apps. */
export interface AppSettings {
  updateChannel: "stable" | "beta";
  svnExecutablePath: string;
  notificationsEnabled: boolean;
  pluginCheckWordPressPath?: string;
  commitTimeoutMinutes?: number;
}

export const DEFAULT_COMMIT_TIMEOUT_MINUTES = 30;

export const settingsApi = {
  get: () => invoke<AppSettings>("settings"),
  /** A `null` value removes the key (for example to turn Plugin Check off). */
  update: (patch: Record<string, unknown>) => invoke<AppSettings>("update_settings", { patch }),
  phpPath: () => invoke<string | null>("php_path"),
  githubTokenStored: () => invoke<boolean>("github_token_stored"),
  saveGithubToken: (token: string) => invoke<void>("save_github_token", { token }),
  removeGithubToken: () => invoke<void>("remove_github_token"),
  openDataFolder: () => invoke<void>("open_data_folder"),
  exportDiagnostics: () => invoke<string>("export_diagnostics"),
  osVersion: () => invoke<string>("os_version"),
  open: () => invoke<void>("open_settings"),
  uiTestTab: () => invoke<number | null>("ui_test_settings"),
};

// MARK: Add / Edit Product

export interface ValidationSettings {
  blockOnWarnings: boolean;
  requireChangelogEntry: boolean;
  requireCleanGitTree: boolean;
  excludePatterns: string[];
  disabledChecks: string[];
  packageSizeWarningMB: number;
}

export interface GitHubReleaseSettings {
  enabled: boolean;
  tagPrefix: string;
  draft: boolean;
}

/** Every stored product field (rd_model::Product); unknown fields pass through unchanged. */
export interface EditableProduct extends Product {
  expectedHeaderName: string;
  automationEnabled: boolean;
  validation: ValidationSettings;
  githubRepositoryURL?: string;
  mainPluginFile?: string;
  buildCommand?: string;
  githubRelease?: GitHubReleaseSettings;
  [key: string]: unknown;
}

/** The editor's state (products::ProductDraft). */
export interface ProductDraft {
  product: EditableProduct;
  isNew: boolean;
  svnURLText: string;
  githubText: string;
  excludePatternsText: string;
  detectionMessage?: string | null;
}

export interface ProductIssue {
  field: string;
  message: string;
  isError: boolean;
}

export interface Repository {
  url: string;
  slug: string;
  type?: ProductType | null;
  productName?: string | null;
  currentVersion?: string | null;
  versions: string[];
  revision?: number | null;
  notes: string[];
}

export interface WorkingCopyInfo {
  path: string;
  repository: Repository;
  revision: number;
  localChanges: string[];
}

export type AddSource =
  | { kind: "checkout"; repository: Repository; productType: ProductType; destination: string }
  | { kind: "existing"; repository: Repository; productType: ProductType; path: string };

export const productsApi = {
  /** Swift “Delete Product and History”: the working copy and manifests on disk are kept, unless
   *  `trashWorkingCopy` moves the working copy to the Trash first. */
  delete: (productId: string, trashWorkingCopy = false) => invoke<void>("delete_product", { productId, trashWorkingCopy }),
  /** Other products that use the same saved SVN password (same server and username). */
  sharingPassword: (productId: string) => invoke<string[]>("products_sharing_password", { productId }),
  removeStoredPassword: (productId: string) => invoke<void>("remove_stored_password", { productId }),
  hasStoredPassword: (productId: string) => invoke<boolean>("has_stored_password", { productId }),
  draft: (productId?: string) => invoke<ProductDraft>("product_draft", { productId }),
  fillDefaults: (draft: ProductDraft) => invoke<ProductDraft>("fill_product_defaults", { draft }),
  detect: (draft: ProductDraft, folder: string) => invoke<ProductDraft>("detect_product", { draft, folder }),
  save: (draft: ProductDraft, password: string) => invoke<{ saved: boolean; issues: ProductIssue[] }>("save_product", { draft, password }),
  optionalChecks: () => invoke<{ id: string; title: string }[]>("optional_checks"),
  findRepository: (input: string, productType: ProductType) =>
    invoke<{ repository: Repository; destination: string }>("find_repository", { input, productType }),
  readWorkingCopy: (path: string) => invoke<WorkingCopyInfo>("read_working_copy", { path }),
  checkServer: (repository: Repository, revision: number) =>
    invoke<{ repository: Repository; status: string; upToDate: boolean }>("check_working_copy_server", { repository, revision }),
  add: (source: AddSource, username: string, password: string) => invoke<string>("add_product", { source, username, password }),
  uiTestSheet: () => invoke<{ screen: string; argument?: string | null } | null>("ui_test_sheet"),
};

// MARK: Restore and Bump

export interface RestoreChoices {
  currentVersion?: string | null;
  highestVersion?: string | null;
  olderVersions: string[];
  suggestedVersion?: string | null;
}

export interface BumpChange {
  file: string;
  /** 1-based, or 0 for an inserted changelog entry. */
  line: number;
  description: string;
  oldText: string;
  newText: string;
}

export interface BumpPreview {
  newVersion: string;
  changes: BumpChange[];
  notes: string[];
  files: number;
}

export const restoreApi = {
  options: (productId: string) => invoke<RestoreChoices>("restore_options", { productId }),
  problem: (newVersion: string, highestVersion?: string | null) => invoke<string | null>("restore_problem", { newVersion, highestVersion }),
  uiTest: () => invoke<{ productId: string; auto: boolean } | null>("ui_test_restore"),
};

export const bumpApi = {
  start: (productId: string, folder: string) =>
    invoke<{ currentVersion?: string | null; suggestions: [string, string][] }>("bump_start", { productId, folder }),
  plan: (productId: string, folder: string, newVersion: string, notes: string) =>
    invoke<BumpPreview>("bump_plan", { productId, folder, newVersion, notes }),
  apply: (folder: string) => invoke<string>("bump_apply", { folder }),
  uiTest: () => invoke<{ productId: string; folder: string } | null>("ui_test_bump"),
};

// MARK: Updates

export type UpdatePhase =
  | { kind: "idle" } | { kind: "checking" } | { kind: "found" }
  | { kind: "downloading"; received: number; expected: number }
  | { kind: "verifying" } | { kind: "readyToInstall" } | { kind: "installing" } | { kind: "upToDate" }
  | { kind: "failed"; message: string };

export interface UpdateStatus {
  configured: boolean;
  disabledReason?: string | null;
  currentVersion: string;
  phase: UpdatePhase;
  available?: { version: string; date?: number | null; notes?: string | null } | null;
  channel: "stable" | "beta";
  feedUrl: string;
  prefs: { automaticChecks: boolean; automaticDownloads: boolean; skippedVersion?: string | null; lastCheck?: number | null };
  installOnQuit: boolean;
}

export interface VersionNotes {
  version: string;
  channel: string;
  /** RFC 2822, as in updates/releases.json. */
  date: string;
  html: string;
  notes: string;
}

export const updatesApi = {
  status: () => invoke<UpdateStatus>("update_status"),
  check: (userInitiated: boolean) => invoke<void>("check_for_updates", { userInitiated }),
  install: () => invoke<void>("install_update"),
  later: () => invoke<void>("later_update"),
  skip: () => invoke<void>("skip_update"),
  dismiss: () => invoke<void>("dismiss_update"),
  setPrefs: (patch: { automaticChecks?: boolean; automaticDownloads?: boolean }) => invoke<UpdateStatus>("set_update_prefs", { patch }),
  history: () => invoke<VersionNotes[]>("update_history"),
  openWindow: () => invoke<void>("open_update_window"),
};
