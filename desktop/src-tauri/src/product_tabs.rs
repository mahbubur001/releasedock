//! Commands behind a product's Activity, Releases and Files tabs, its transcript, and the
//! working-copy actions (Update, Revert, resolve conflicts).

use crate::release::CommandError;
use crate::state::AppState;
use rd_model::{Id, Product};
use rd_records::{ConflictResolution, WorkingCopyState};
use rd_store::{ProductRepository, SettingsRepository};
use std::collections::HashMap;
use rd_svn::{SvnServicing, SvnTranscribing, TranscriptEntry};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tauri::{AppHandle, State};

type Result<T> = std::result::Result<T, CommandError>;

pub(crate) fn product(state: &AppState, product_id: &str) -> Result<Product> {
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    let id = Id::parse(product_id).ok_or("Invalid product id")?;
    store.product(id).map_err(|e| e.to_string())?.ok_or_else(|| "The product no longer exists.".into())
}

fn millis(date: Option<&str>) -> Option<f64> {
    date.and_then(rd_model::iso8601::parse).map(|d| d.unix_seconds() * 1000.0)
}

/// The ReleaseDock commit marker, as written by the pipeline.
const MARKER: &str = "ReleaseDock-Release-ID:";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedPath {
    pub(crate) action: String,
    /// Relative to the product root, e.g. `trunk/readme.txt`.
    pub(crate) path: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEntry {
    pub(crate) revision: i64,
    pub(crate) author: Option<String>,
    pub(crate) date: Option<f64>,
    /// The summary, without ReleaseDock's release-ID line.
    pub(crate) message: String,
    pub(crate) paths: Vec<ChangedPath>,
    /// `1.2.0` when the commit created `tags/1.2.0`.
    pub(crate) tag: Option<String>,
    pub(crate) by_release_dock: bool,
}

/// Recent commits to this product only (never the whole shared repository).
#[tauri::command]
pub async fn activity(state: State<'_, AppState>, product_id: String, limit: Option<usize>) -> Result<Vec<ActivityEntry>> {
    let product = product(&state, &product_id)?;
    let entries = state.svn.log(&product.svn_repository_url, limit.unwrap_or(50)).await.map_err(|e| e.to_string())?;
    Ok(activity_entries(entries, &product.svn_repository_url))
}

/// Log entries as the Activity tab shows them, paths relative to the product's root.
pub(crate) fn activity_entries(entries: Vec<rd_svn::SvnLogEntry>, svn_url: &str) -> Vec<ActivityEntry> {
    let root_path = url_path(svn_url);
    entries
        .into_iter()
        .map(|e| {
            let paths: Vec<ChangedPath> = e
                .changed_paths
                .iter()
                .zip(e.changed_path_actions.iter().chain(std::iter::repeat(&"M".to_owned())))
                .map(|(path, action)| ChangedPath {
                    action: action.clone(),
                    path: relative(path, &root_path),
                })
                .collect();
            let tag = paths.iter().find_map(|p| {
                (p.action == "A").then(|| p.path.strip_prefix("tags/")).flatten().filter(|t| !t.contains('/')).map(str::to_owned)
            });
            let by_release_dock = e.message.contains(MARKER);
            let message = e.message.lines().filter(|l| !l.starts_with(MARKER)).collect::<Vec<_>>().join("\n").trim().to_owned();
            ActivityEntry { revision: e.revision, author: e.author, date: millis(e.date.as_deref()), message, paths, tag, by_release_dock }
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TagRow {
    version: String,
    revision: Option<i64>,
    date: Option<f64>,
    author: Option<String>,
    by_release_dock: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleasesTab {
    tags: Vec<TagRow>,
    stable_tag: Option<String>,
}

/// Total size of the files in a listing.
fn files_size(entries: &[rd_svn::SvnListEntry]) -> u64 {
    entries
        .iter()
        .filter(|e| e.kind == rd_svn::SvnNodeKind::File)
        .filter_map(|e| e.size)
        .sum()
}

/// How many tag sizes are worked out per call; the rest come on later visits.
const TAG_SIZES_PER_CALL: usize = 30;

/// The size of each `tags/<version>` in bytes. Released tags don't change, so a size is read once from WordPress.org
/// (a recursive `svn list`) and kept in the store for good.
#[tauri::command]
pub async fn tag_sizes(state: State<'_, AppState>, product_id: String, versions: Vec<String>) -> Result<HashMap<String, u64>> {
    let product = product(&state, &product_id)?;
    let key = format!("desktop.tagSizes.{product_id}");
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let mut sizes: HashMap<String, u64> = store.setting(&key).ok().flatten().unwrap_or_default();
    let base = product.svn_repository_url.trim_end_matches('/').to_owned();
    let mut changed = false;
    let missing: Vec<String> = versions.iter().filter(|v| !sizes.contains_key(*v)).take(TAG_SIZES_PER_CALL).cloned().collect();
    for version in &missing {
        if let Ok(entries) = state.svn.list(&format!("{base}/tags/{version}"), true).await {
            sizes.insert(version.clone(), files_size(&entries));
            changed = true;
        }
    }
    if changed {
        let _ = store.set_setting(&sizes, &key);
    }
    Ok(versions.into_iter().filter_map(|v| sizes.get(&v).map(|s| (v, *s))).collect())
}

/// Every `tags/<version>`, newest version first, with the trunk readme's Stable tag.
#[tauri::command]
pub async fn released_versions(state: State<'_, AppState>, product_id: String) -> Result<ReleasesTab> {
    let product = product(&state, &product_id)?;
    let base = product.svn_repository_url.trim_end_matches('/').to_owned();
    let svn: Arc<rd_svn::SvnService> = state.svn.clone();
    let (tags_url, trunk_url) = (format!("{base}/tags"), format!("{base}/trunk"));
    let (list, log, trunk) = tokio::join!(svn.list(&tags_url, false), svn.log(&tags_url, 200), svn.list(&trunk_url, false));
    // WordPress.org reads readme.txt in any case (README.txt is common).
    let readme_name = trunk.ok().and_then(|entries| {
        entries.into_iter().map(|e| e.name).find(|n| n.eq_ignore_ascii_case("readme.txt"))
    });
    let readme = match readme_name {
        Some(name) => svn.cat(&format!("{base}/trunk/{name}")).await,
        None => Err(rd_svn::SvnError::UnexpectedOutput("trunk has no readme.txt".into())),
    };
    let list = list.map_err(|e| e.to_string())?;
    let log = log.unwrap_or_default();
    let mut tags: Vec<TagRow> = list
        .into_iter()
        .filter(|e| e.kind == rd_svn::SvnNodeKind::Dir)
        .map(|e| {
            let version = e.name.trim_end_matches('/').to_owned();
            let commit = e.commit_revision.and_then(|r| log.iter().find(|l| l.revision == r));
            TagRow {
                revision: e.commit_revision,
                date: commit.and_then(|c| millis(c.date.as_deref())),
                author: commit.and_then(|c| c.author.clone()),
                by_release_dock: commit.is_some_and(|c| c.message.contains(MARKER)),
                version,
            }
        })
        .collect();
    tags.sort_by(|a, b| rd_versioning::php_version::compare(&b.version, &a.version).cmp(&0));
    let stable_tag = readme.ok().and_then(|bytes| rd_versioning::readme::parse(&String::from_utf8_lossy(&bytes)).stable_tag());
    Ok(ReleasesTab { tags, stable_tag })
}

/// The working copy's state plus whether its folder is there at all (Swift's “folder is missing” card).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingCopyView {
    #[serde(flatten)]
    state: WorkingCopyState,
    folder_exists: bool,
}

#[tauri::command]
pub async fn working_copy(state: State<'_, AppState>, product_id: String) -> Result<WorkingCopyView> {
    let folder_exists = product(&state, &product_id)?.working_copy_dir().exists();
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(WorkingCopyView { state: pipeline.working_copy_state(id).await?, folder_exists })
}

/// `svn cleanup`: releases the lock an interrupted svn command left (Swift “Clean Up”).
#[tauri::command]
pub async fn clean_up_working_copy(state: State<'_, AppState>, product_id: String) -> Result<()> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(pipeline.clean_up_working_copy(id).await?)
}

/// Whether the working copy holds every tag (a theme's every version) in full, from svn's
/// sticky depth; None without a working copy. Shown as the Repository card's Contents row.
#[tauri::command]
pub async fn older_tags_downloaded(state: State<'_, AppState>, product_id: String) -> Result<Option<bool>> {
    let product = product(&state, &product_id)?;
    let wc = product.working_copy_dir();
    let tags = match product.product_type {
        rd_model::ProductType::Plugin => wc.join("tags"),
        rd_model::ProductType::Theme => wc,
    };
    if !tags.exists() {
        return Ok(None);
    }
    Ok(state
        .svn
        .info(&tags.to_string_lossy())
        .await
        .ok()
        .and_then(|info| info.working_copy_depth)
        .map(|depth| depth == rd_svn::SvnDepth::Infinity))
}

#[tauri::command]
pub async fn update_working_copy(app: AppHandle, state: State<'_, AppState>, product_id: String) -> Result<WorkingCopyState> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    let (updated, _) = crate::wc_progress::observed(&app, &product_id, Box::pin(pipeline.update_working_copy(id))).await;
    Ok(updated?)
}

/// Backs everything up, then reverts; returns the backup's path.
#[tauri::command]
pub async fn revert_working_copy(app: AppHandle, state: State<'_, AppState>, product_id: String) -> Result<Option<String>> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    let (reverted, _) = crate::wc_progress::observed(&app, &product_id, Box::pin(pipeline.revert_working_copy(id))).await;
    Ok(reverted?.map(|p| p.display().to_string()))
}

#[tauri::command]
pub async fn resolve_conflicts(
    state: State<'_, AppState>,
    product_id: String,
    paths: Vec<String>,
    keeping: ConflictResolution,
) -> Result<ResolvedConflicts> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    let (state, backup) = pipeline.resolve_conflicts(id, &paths, keeping).await?;
    Ok(ResolvedConflicts { state, backup: backup.map(|p| p.display().to_string()) })
}

/// The working copy after resolving, and the backup of the local files (Swift shows it in Finder).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedConflicts {
    #[serde(flatten)]
    state: WorkingCopyState,
    #[serde(skip_serializing_if = "Option::is_none")]
    backup: Option<String>,
}

/// svn commands ReleaseDock ran for this product (or one release), oldest first.
#[tauri::command]
pub fn transcript(state: State<'_, AppState>, product_id: String, release_id: Option<String>) -> Result<Vec<TranscriptEntry>> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let release = release_id.as_deref().map(|r| Id::parse(r).ok_or("Invalid release id")).transpose()?;
    Ok(state.transcript.as_ref().map(|t| t.entries(id, release, 400)).unwrap_or_default())
}

/// `https://plugins.svn.wordpress.org/radius-booking` → `/radius-booking`.
fn url_path(url: &str) -> String {
    let rest = url.split_once("://").map_or(url, |(_, r)| r);
    let path = rest.find('/').map_or("", |i| &rest[i..]);
    path.trim_end_matches('/').to_owned()
}

fn relative(path: &str, root: &str) -> String {
    path.strip_prefix(root).unwrap_or(path).trim_start_matches('/').to_owned()
}

/// How the working copy compares with WordPress.org (the product page's Server row).
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerComparison {
    /// The revision the working copy was updated to.
    local_revision: Option<i64>,
    /// The last revision that changed this product on the server.
    server_revision: Option<i64>,
    /// The server has changes the working copy doesn't have yet.
    behind: bool,
    /// Why the server couldn't be asked, if it couldn't.
    problem: Option<String>,
    /// The svn error kind of `problem` (for example `network` or `authenticationFailed`).
    problem_kind: Option<rd_svn::SvnErrorKind>,
}

/// WordPress.org keeps every plugin in one repository, so its head revision moves with every
/// plugin's commits. Only the product's own last-changed revision says whether `svn update`
/// would bring anything.
fn compare_with_server(local_revision: Option<i64>, server_last_changed: Option<i64>) -> bool {
    matches!((local_revision, server_last_changed), (Some(local), Some(server)) if server > local)
}

/// Saves the version WordPress.org serves when it is newer than the saved one (a release made on
/// another computer), and returns it; None when nothing changed. Read-only on the server.
#[tauri::command]
pub async fn sync_released_version(state: State<'_, AppState>, product_id: String) -> Result<Option<String>> {
    let checked = product(&state, &product_id)?;
    let svn: Arc<rd_svn::SvnService> = state.svn.clone();
    let newer = rd_integrations::repository_layout::newer_released_version(&checked, svn.as_ref())
        .await
        .map_err(|e| e.to_string())?;
    let Some(version) = newer else {
        return Ok(None);
    };
    // Read again: a release here may have saved the product while the server was asked.
    let mut latest = product(&state, &product_id)?;
    if latest
        .current_version
        .as_deref()
        .is_some_and(|saved| rd_versioning::php_version::compare(&version, saved) <= 0)
    {
        return Ok(None);
    }
    latest.current_version = Some(version.clone());
    latest.updated_at = rd_model::SwiftDate::now();
    let store = state.store.as_ref().map_err(|e| CommandError::from(e.clone()))?;
    store.save_product(&latest).map_err(|e| e.to_string())?;
    Ok(Some(version))
}

/// Asks the server (one read-only `svn info`) whether `svn update` would bring changes.
#[tauri::command]
pub async fn compare_working_copy_with_server(state: State<'_, AppState>, product_id: String) -> Result<ServerComparison> {
    let product = product(&state, &product_id)?;
    let wc = product.working_copy_dir();
    let local_revision = if wc.join(".svn").exists() {
        state.svn.info(&wc.display().to_string()).await.ok().map(|i| i.revision)
    } else {
        None
    };
    Ok(match state.svn.info(&product.svn_repository_url).await {
        Ok(info) => {
            let server_revision = info.last_changed_revision.or(Some(info.revision));
            ServerComparison {
                local_revision,
                server_revision,
                behind: compare_with_server(local_revision, server_revision),
                problem: None,
                problem_kind: None,
            }
        }
        Err(error) => ServerComparison {
            local_revision,
            server_revision: None,
            behind: false,
            problem_kind: error.kind(),
            problem: Some(error.to_string()),
        },
    })
}

#[cfg(test)]
mod server_tests {
    #[test]
    fn tag_size_counts_files_only() {
        let entry = |name: &str, kind: rd_svn::SvnNodeKind, size: Option<u64>| rd_svn::SvnListEntry { name: name.into(), kind, size, commit_revision: None };
        let entries = [
            entry("a.php", rd_svn::SvnNodeKind::File, Some(100)),
            entry("inc", rd_svn::SvnNodeKind::Dir, None),
            entry("inc/b.php", rd_svn::SvnNodeKind::File, Some(50)),
        ];
        assert_eq!(super::files_size(&entries), 150);
    }

    use super::compare_with_server;

    #[test]
    fn only_a_newer_product_change_means_behind() {
        // Updated to r3820500; the plugin last changed in r3820133: up to date, even though
        // other plugins have pushed the repository far past both.
        assert!(!compare_with_server(Some(3_820_500), Some(3_820_133)));
        assert!(!compare_with_server(Some(3_820_133), Some(3_820_133)));
        assert!(compare_with_server(Some(3_804_283), Some(3_820_133)));
        assert!(!compare_with_server(None, Some(3_820_133)));
        assert!(!compare_with_server(Some(3_804_283), None));
    }
}

// MARK: Activity read state (research P1 #3)

/// Per product: the newest revision the user has seen, and the newest one already announced.
#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Deserialize, Serialize)]
struct Seen {
    seen: i64,
    notified: i64,
}

const ACTIVITY_KEY: &str = "desktop.activity";
/// Serializes read-modify-write of the activity settings (launch checks run in parallel).
static ACTIVITY_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

type SeenMap = std::collections::HashMap<String, Seen>;

fn load_seen(state: &AppState) -> SeenMap {
    state.store.as_ref().ok().and_then(|s| s.setting::<SeenMap>(ACTIVITY_KEY).ok().flatten()).unwrap_or_default()
}

fn save_seen(state: &AppState, map: &SeenMap) {
    if let Ok(store) = state.store.as_ref() {
        let _ = store.set_setting(map, ACTIVITY_KEY);
    }
}

/// Commits the user hasn't seen: newer than `seen` and not made by ReleaseDock (those are the user's releases).
fn unread_revisions(entries: &[(i64, bool)], seen: i64) -> Vec<i64> {
    entries.iter().filter(|(rev, by_release_dock)| *rev > seen && !by_release_dock).map(|(rev, _)| *rev).collect()
}

/// What to remember for a product after reading its log: the first look marks everything as seen.
fn next_seen(previous: Option<Seen>, newest: Option<i64>) -> Seen {
    match previous {
        Some(seen) => seen,
        None => {
            let newest = newest.unwrap_or(0);
            Seen { seen: newest, notified: newest }
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityStatus {
    /// The newest revision the user has seen; newer commits not by ReleaseDock are unread.
    seen: i64,
    /// Unread commits, newest first.
    unread: Vec<i64>,
}

/// Reads the last commits to this product (scoped log, 20 entries), says which are unread, and
/// announces new commits made outside ReleaseDock once each.
#[tauri::command]
pub async fn activity_status(state: State<'_, AppState>, product_id: String) -> Result<ActivityStatus> {
    let product = product(&state, &product_id)?;
    let entries = state.svn.log(&product.svn_repository_url, 20).await.map_err(|e| e.to_string())?;
    let pairs: Vec<(i64, bool)> = entries.iter().map(|e| (e.revision, e.message.contains(MARKER))).collect();
    let (seen, announce) = {
        let _guard = ACTIVITY_LOCK.lock().map_err(|_| "Activity state is unavailable.".to_owned())?;
        let mut map = load_seen(&state);
        let mut seen = next_seen(map.get(&product_id).copied(), pairs.iter().map(|(r, _)| *r).max());
        let fresh: Vec<i64> = unread_revisions(&pairs, seen.seen.max(seen.notified));
        let announce = if fresh.is_empty() {
            None
        } else {
            seen.notified = fresh.iter().copied().max().unwrap_or(seen.notified);
            let mut authors: Vec<String> = entries
                .iter()
                .filter(|e| fresh.contains(&e.revision))
                .filter_map(|e| e.author.clone())
                .collect();
            authors.sort();
            authors.dedup();
            Some((fresh.len(), authors, seen.notified))
        };
        map.insert(product_id.clone(), seen);
        save_seen(&state, &map);
        (seen, announce)
    };
    if let Some((count, authors, revision)) = announce {
        use rd_pipeline::NotificationServicing;
        let by = if authors.is_empty() { String::new() } else { format!(" by {}", authors.join(", ")) };
        state
            .notifications
            .notify(
                &format!("New commits to {}", product.name),
                &format!("{count} commit(s){by} made outside ReleaseDock. Look at Activity before your next release."),
                &format!("activity-{product_id}-{revision}"),
            )
            .await;
    }
    Ok(ActivityStatus { seen: seen.seen, unread: unread_revisions(&pairs, seen.seen) })
}

/// Mark All Read: everything up to `revision` has been seen.
#[tauri::command]
pub fn mark_activity_read(state: State<'_, AppState>, product_id: String, revision: i64) -> Result<()> {
    let _guard = ACTIVITY_LOCK.lock().map_err(|_| "Activity state is unavailable.".to_owned())?;
    let mut map = load_seen(&state);
    let entry = map.entry(product_id).or_default();
    entry.seen = entry.seen.max(revision);
    entry.notified = entry.notified.max(revision);
    save_seen(&state, &map);
    Ok(())
}

// MARK: Incoming changes (research P2 #12)

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncomingChange {
    /// Relative to the working copy.
    path: String,
    /// What the server has: added, deleted, modified or replaced.
    status: rd_model::SvnItemStatus,
    /// The file also has local changes, so Update merges (and may conflict).
    local: bool,
}

fn incoming(entries: Vec<rd_svn::SvnStatusEntry>, root: &str) -> Vec<IncomingChange> {
    use rd_model::SvnItemStatus as S;
    let mut changes: Vec<IncomingChange> = entries
        .into_iter()
        .filter_map(|e| {
            let status = e.repository_item.filter(|s| !matches!(s, S::None | S::Normal))?;
            let path = e.path.strip_prefix(root).unwrap_or(&e.path).trim_start_matches('/').to_owned();
            let local = !matches!(e.item, S::None | S::Normal | S::Unversioned | S::Ignored);
            Some(IncomingChange { path, status, local })
        })
        .filter(|c| !c.path.is_empty())
        .collect();
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    changes
}

/// "Show Remote Changes": what Update would bring, from `svn status --show-updates` (read-only).
#[tauri::command]
pub async fn incoming_changes(state: State<'_, AppState>, product_id: String) -> Result<Vec<IncomingChange>> {
    let product = product(&state, &product_id)?;
    let wc = product.working_copy_dir();
    let entries = state.svn.status(&wc, true).await.map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    Ok(incoming(entries, &wc.display().to_string()))
}

#[cfg(test)]
mod activity_tests {
    use super::*;

    #[test]
    fn unread_skips_seen_and_release_dock_commits() {
        let entries = [(105, false), (104, true), (103, false), (101, false)];
        assert_eq!(unread_revisions(&entries, 102), vec![105, 103]);
        assert!(unread_revisions(&entries, 105).is_empty());
    }

    #[test]
    fn the_first_look_marks_everything_seen() {
        assert_eq!(next_seen(None, Some(105)), Seen { seen: 105, notified: 105 });
        assert_eq!(next_seen(None, None), Seen { seen: 0, notified: 0 });
        let kept = Seen { seen: 100, notified: 103 };
        assert_eq!(next_seen(Some(kept), Some(105)), kept);
    }

    #[test]
    fn incoming_lists_server_changes_relative_to_the_working_copy() {
        use rd_model::SvnItemStatus as S;
        let entry = |path: &str, item, repo| rd_svn::SvnStatusEntry {
            path: path.into(),
            item,
            props: S::None,
            copied: false,
            is_tree_conflict: false,
            repository_item: repo,
            repository_props: None,
            working_revision: None,
        };
        let root = "/wc/sample";
        let changes = incoming(
            vec![
                entry("/wc/sample/trunk/readme.txt", S::Modified, Some(S::Modified)),
                entry("/wc/sample/trunk/new.php", S::None, Some(S::Added)),
                entry("/wc/sample/trunk/local-only.php", S::Modified, None),
                entry("/wc/sample", S::Normal, Some(S::Modified)),
            ],
            root,
        );
        assert_eq!(
            changes,
            vec![
                IncomingChange { path: "trunk/new.php".into(), status: S::Added, local: false },
                IncomingChange { path: "trunk/readme.txt".into(), status: S::Modified, local: true },
            ]
        );
    }
}

// MARK: Compare versions (research P1 #4) and Vacuum (P2 #19)

/// `trunk` or a tag's version → its URL under the product; None for anything that isn't one.
pub(crate) fn version_url(base: &str, which: &str) -> Option<String> {
    let base = base.trim_end_matches('/');
    if which == "trunk" {
        return Some(format!("{base}/trunk"));
    }
    let valid = !which.is_empty() && !which.contains(['/', '\\', '@']) && which != "." && which != "..";
    valid.then(|| format!("{base}/tags/{which}"))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionChange {
    path: String,
    status: rd_model::SvnItemStatus,
    is_directory: bool,
}

/// The files that differ between two released versions (or a version and trunk), from the server.
#[tauri::command]
pub async fn compare_versions(state: State<'_, AppState>, product_id: String, from: String, to: String) -> Result<Vec<VersionChange>> {
    let product = product(&state, &product_id)?;
    let old = version_url(&product.svn_repository_url, &from).ok_or("Choose a released version or trunk.")?;
    let new = version_url(&product.svn_repository_url, &to).ok_or("Choose a released version or trunk.")?;
    let entries = state
        .svn
        .diff_summary(&old, &new)
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    let mut changes: Vec<VersionChange> = entries
        .into_iter()
        .map(|e| VersionChange { path: e.path, status: e.item, is_directory: e.kind == rd_svn::SvnNodeKind::Dir })
        .collect();
    changes.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(changes)
}

/// The `.svn` folder's size before and after Free Up Disk Space.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Vacuumed {
    before: u64,
    after: u64,
}

/// Frees disk space held by pristine copies no file uses any more (`svn cleanup --vacuum-pristines`).
#[tauri::command]
pub async fn vacuum_working_copy(state: State<'_, AppState>, product_id: String) -> Result<Vacuumed> {
    let product = product(&state, &product_id)?;
    let admin = product.working_copy_dir().join(".svn");
    let size = |path: std::path::PathBuf| async move {
        tauri::async_runtime::spawn_blocking(move || folder_size(&path)).await.unwrap_or(0)
    };
    let before = size(admin.clone()).await;
    state
        .svn
        .vacuum(&product.working_copy_dir())
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    Ok(Vacuumed { before, after: size(admin).await })
}

/// Bytes of the files under `path`; links are not followed, unreadable entries count as 0.
fn folder_size(path: &std::path::Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(path) else { return 0 };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => folder_size(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

#[cfg(test)]
mod compare_tests {
    use super::version_url;

    #[test]
    fn only_trunk_and_plain_versions_make_urls() {
        let base = "https://plugins.svn.wordpress.org/x/";
        assert_eq!(version_url(base, "trunk").as_deref(), Some("https://plugins.svn.wordpress.org/x/trunk"));
        assert_eq!(version_url(base, "6.3.1").as_deref(), Some("https://plugins.svn.wordpress.org/x/tags/6.3.1"));
        assert_eq!(version_url(base, "../y"), None);
        assert_eq!(version_url(base, ".."), None);
        assert_eq!(version_url(base, "1.0@3"), None);
        assert_eq!(version_url(base, ""), None);
    }
}
