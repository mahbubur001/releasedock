//! Data for the product screen v3 (`design-preview/product-screen-v3.html`): WordPress.org numbers and
//! forum events (cached), release and readme/asset checks, commits between two versions, and the
//! working-copy tree with per-file diffs and images for the Files tab.

use crate::product_tabs::{ActivityEntry, activity_entries, product, version_url};
use crate::release::CommandError;
use crate::state::AppState;
use base64::Engine;
use rd_inspection::AssetInspector;
use rd_integrations::WordPressOrgService;
use rd_integrations::directory_feed::FeedItem;
use rd_integrations::directory_stats::{DirectoryStats, majors_behind};
use rd_model::{Id, Product, ProductType, SvnItemStatus, ValidationResult};
use rd_store::SettingsRepository;
use rd_svn::{SvnNodeKind, SvnServicing};
use rd_validation::readme_rules;
use rd_validation::release_checks::{ReleaseFacts, release_checks};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::State;

type Result<T> = std::result::Result<T, CommandError>;

/// How long WordPress.org answers are reused before asking again.
const DIRECTORY_TTL_MS: f64 = 60.0 * 60.0 * 1000.0;
const STATS_KEY: &str = "desktop.directoryStats";
const FEED_KEY: &str = "desktop.directoryFeed";

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64() * 1000.0)
        .unwrap_or(0.0)
}

fn directory() -> Option<&'static WordPressOrgService> {
    static SERVICE: OnceLock<Option<WordPressOrgService>> = OnceLock::new();
    SERVICE.get_or_init(|| WordPressOrgService::new().ok()).as_ref()
}

/// A cached WordPress.org answer, and whether it is fresh.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Cached<T> {
    pub data: T,
    /// Milliseconds since 1970.
    pub fetched_at: f64,
    /// Set when this is an older answer because asking again failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub problem: Option<String>,
}

/// Use the cache when it is younger than the TTL, unless a refresh is asked for.
fn is_fresh(fetched_at: f64, now: f64, refresh: bool) -> bool {
    !refresh && now - fetched_at < DIRECTORY_TTL_MS
}

fn load_cache<T: for<'de> Deserialize<'de>>(state: &AppState, key: &str) -> HashMap<String, Cached<T>> {
    state
        .store
        .as_ref()
        .ok()
        .and_then(|s| s.setting::<HashMap<String, Cached<T>>>(key).ok().flatten())
        .unwrap_or_default()
}

fn save_cache<T: Serialize>(state: &AppState, key: &str, map: &HashMap<String, Cached<T>>) {
    if let Ok(store) = state.store.as_ref() {
        let _ = store.set_setting(map, key);
    }
}

/// Fresh cache, else a new answer (saved), else the old answer marked with the problem.
async fn cached<T, F>(state: &AppState, key: &str, product_id: &str, refresh: bool, fetch: F) -> Result<Cached<T>>
where
    T: Clone + Serialize + for<'de> Deserialize<'de>,
    F: std::future::Future<Output = std::result::Result<T, String>>,
{
    let mut map: HashMap<String, Cached<T>> = load_cache(state, key);
    let now = now_ms();
    if let Some(hit) = map.get(product_id).filter(|c| is_fresh(c.fetched_at, now, refresh)) {
        return Ok(hit.clone());
    }
    match fetch.await {
        Ok(data) => {
            let entry = Cached {
                data,
                fetched_at: now,
                problem: None,
            };
            map.insert(product_id.to_owned(), entry.clone());
            save_cache(state, key, &map);
            Ok(entry)
        }
        Err(problem) => match map.remove(product_id) {
            Some(old) => Ok(Cached {
                problem: Some(problem),
                ..old
            }),
            None => Err(problem.into()),
        },
    }
}

/// Installs, ratings, support, downloads and version share from WordPress.org (cached for an hour).
#[tauri::command]
pub async fn directory_stats(
    state: State<'_, AppState>,
    product_id: String,
    refresh: Option<bool>,
) -> Result<Cached<DirectoryStats>> {
    let product = product(&state, &product_id)?;
    let service = directory().ok_or("WordPress.org can't be reached from this computer.")?;
    cached(&state, STATS_KEY, &product_id, refresh == Some(true), async {
        service
            .directory_stats(&product.slug, product.product_type, 90)
            .await
            .map_err(|e| e.to_string())
    })
    .await
}

/// New support threads and reviews from the directory forums (cached for an hour).
#[tauri::command]
pub async fn directory_feed(
    state: State<'_, AppState>,
    product_id: String,
    refresh: Option<bool>,
) -> Result<Cached<Vec<FeedItem>>> {
    let product = product(&state, &product_id)?;
    let service = directory().ok_or("WordPress.org can't be reached from this computer.")?;
    let forum = url::Url::parse("https://wordpress.org/").map_err(|e| e.to_string())?;
    cached(&state, FEED_KEY, &product_id, refresh == Some(true), async {
        service
            .directory_feed(&forum, &product.slug, product.product_type)
            .await
            .map_err(|e| e.to_string())
    })
    .await
}

// MARK: Checks

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadmeFacts {
    tested: Option<String>,
    stable_tag: Option<String>,
    short_description_length: Option<usize>,
    tags: usize,
    bytes: Option<usize>,
    /// The changelog entries of the Stable tag's version, as written in readme.txt.
    changelog: Vec<String>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductHealth {
    /// Stable tag, tag readme and Tested up to (plugins).
    release: Vec<ValidationResult>,
    readme: Vec<ValidationResult>,
    readme_facts: ReadmeFacts,
    /// Banners, icons, screenshots and blueprint (plugins with an /assets folder in the working copy).
    assets: Vec<ValidationResult>,
    /// How many major WordPress releases Tested up to is behind, when known.
    majors_behind: Option<u32>,
    current_wordpress: Option<String>,
}

/// Tag folder names in the working copy (tags are checked out as immediates: names only).
fn local_tags(wc: &Path) -> Vec<String> {
    let mut tags: Vec<String> = std::fs::read_dir(wc.join("tags"))
        .map(|dir| {
            dir.filter_map(|e| e.ok())
                .filter(|e| e.path().is_dir())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| !n.starts_with('.'))
                .collect()
        })
        .unwrap_or_default();
    tags.sort_by(|a, b| rd_versioning::php_version::compare(b, a).cmp(&0));
    tags
}

/// Release, readme and asset checks for the Overview, Releases and Files tabs. Local except for
/// one `svn cat` of the released tag's readme; `current_wordpress` comes from the cached stats.
#[tauri::command]
pub async fn product_health(state: State<'_, AppState>, product_id: String) -> Result<ProductHealth> {
    let product = product(&state, &product_id)?;
    let wc = product.working_copy_dir();
    let readme_dir = match product.product_type {
        ProductType::Plugin => wc.join("trunk"),
        ProductType::Theme => wc.clone(),
    };
    let readme_path = readme_in(&readme_dir);
    let trunk_readme = readme_path.as_ref().and_then(|p| std::fs::read_to_string(p).ok());
    let readme_name = readme_path
        .as_ref()
        .and_then(|p| p.file_name())
        .map_or("readme.txt".to_owned(), |n| n.to_string_lossy().into_owned());
    let parsed = trunk_readme.as_deref().map(rd_versioning::readme::parse);
    let mut health = ProductHealth::default();
    if let Some(readme) = &parsed {
        health.readme = readme_rules::check(
            readme,
            Some("readme.txt"),
            product.current_version.as_deref(),
            product.product_type,
        );
        health.readme_facts = ReadmeFacts {
            tested: readme.tested_up_to().map(str::to_owned),
            stable_tag: readme.stable_tag(),
            short_description_length: readme
                .short_description
                .as_deref()
                .map(|s| unicode_length(&readme_rules::plain_text(s))),
            tags: readme.tags().len(),
            bytes: trunk_readme.as_ref().map(String::len),
            changelog: readme
                .sections
                .get("changelog")
                .zip(readme.stable_tag())
                .map(|(text, version)| changelog_entries(text, &version))
                .unwrap_or_default(),
        };
    }
    let stats: HashMap<String, Cached<DirectoryStats>> = load_cache(&state, STATS_KEY);
    health.current_wordpress = stats.get(&product_id).and_then(|c| c.data.current_wordpress.clone());
    health.majors_behind = match (&health.readme_facts.tested, &health.current_wordpress) {
        (Some(tested), Some(current)) => majors_behind(tested, current),
        _ => None,
    };
    if product.product_type == ProductType::Plugin {
        let tags = local_tags(&wc);
        let stable = health.readme_facts.stable_tag.clone();
        let tag_readme = match stable
            .as_deref()
            .filter(|t| *t != "trunk" && tags.iter().any(|x| x == t))
        {
            Some(tag) => {
                let url = format!(
                    "{}/tags/{tag}/{readme_name}",
                    product.svn_repository_url.trim_end_matches('/')
                );
                state
                    .svn
                    .cat(&url)
                    .await
                    .ok()
                    .map(|b| String::from_utf8_lossy(&b).into_owned())
            }
            None => None,
        };
        let tag_main = match stable
            .as_deref()
            .filter(|t| *t != "trunk" && tags.iter().any(|x| x == t))
        {
            Some(tag) => tag_main_file(&state, &product, tag).await,
            None => None,
        };
        health.release = release_checks(&ReleaseFacts {
            stable_tag: stable.as_deref(),
            tags: &tags,
            trunk_readme: trunk_readme.as_deref(),
            tag_readme: tag_readme.as_deref(),
            tag_main_file: tag_main.as_ref().map(|(file, version)| (file.as_str(), version.as_str())),
            tested: health.readme_facts.tested.as_deref(),
            current_wordpress: health.current_wordpress.as_deref(),
            majors_behind: health.majors_behind,
        });
        let assets = wc.join("assets");
        if assets.is_dir()
            && let Ok(report) = AssetInspector::new().inspect(&assets)
        {
            health.assets = rd_inspection::asset_rules::check(&report);
        }
    }
    Ok(health)
}

/// The lines under a version's heading in a readme changelog (`= 1.0.24 =`, `#### 1.0.24`,
/// `= 1.0.24 - 2026-11-25 =`), without list markers, until the next heading.
fn changelog_entries(section: &str, version: &str) -> Vec<String> {
    let is_heading = |line: &str| {
        let t = line.trim();
        (t.starts_with('=') && t.ends_with('=') && t.len() > 2) || t.starts_with('#')
    };
    let names_version = |line: &str| {
        let t = line
            .trim()
            .trim_matches(|c: char| c == '=' || c == '#' || c == ' ' || c == '*');
        let t = t.strip_prefix('v').or_else(|| t.strip_prefix("Version ")).unwrap_or(t);
        t == version
            || t.starts_with(&format!("{version} "))
            || t.starts_with(&format!("{version}-"))
            || t.starts_with(&format!("{version}:"))
    };
    section
        .lines()
        .skip_while(|line| !(is_heading(line) && names_version(line)))
        .skip(1)
        .take_while(|line| !is_heading(line))
        .map(|line| line.trim().trim_start_matches(['*', '-', '•']).trim().to_owned())
        .filter(|line| !line.is_empty())
        .take(30)
        .collect()
}

/// readme.txt in any case (WordPress.org accepts README.txt too).
fn readme_in(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir)
        .ok()?
        .filter_map(|e| e.ok())
        .find(|e| e.file_name().to_string_lossy().eq_ignore_ascii_case("readme.txt"))
        .map(|e| e.path())
}

fn unicode_length(text: &str) -> usize {
    text.chars().count()
}

// MARK: Activity

/// Commits to the product after version `from` up to version `to` ("trunk" for now), from one
/// scoped `svn log` (never the whole shared repository).
#[tauri::command]
pub async fn commits_between(
    state: State<'_, AppState>,
    product_id: String,
    from: String,
    to: String,
) -> Result<Vec<ActivityEntry>> {
    let product = product(&state, &product_id)?;
    let revision_of = |which: &str| {
        let url = version_url(&product.svn_repository_url, which);
        let svn = state.svn.clone();
        let trunk = which == "trunk";
        async move {
            if trunk {
                return Ok(None);
            }
            let url = url.ok_or("Choose a released version or trunk.")?;
            let info = svn
                .info(&url)
                .await
                .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
            Ok::<_, CommandError>(info.last_changed_revision.or(Some(info.revision)))
        }
    };
    let low = revision_of(&from).await?.unwrap_or(0);
    let high = revision_of(&to).await?;
    let entries = state
        .svn
        .log(&product.svn_repository_url, 200)
        .await
        .map_err(|e| e.to_string())?;
    let within: Vec<_> = entries
        .into_iter()
        .filter(|e| e.revision > low && high.is_none_or(|h| e.revision <= h))
        .collect();
    Ok(activity_entries(within, &product.svn_repository_url))
}

/// What one commit changed in this product (`svn diff -c`), cut at about 400 KB.
#[tauri::command]
pub async fn commit_diff(state: State<'_, AppState>, product_id: String, revision: i64) -> Result<String> {
    let product = product(&state, &product_id)?;
    let mut diff = state
        .svn
        .diff_revision(&product.svn_repository_url, revision)
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    const LIMIT: usize = 400 * 1024;
    if diff.len() > LIMIT {
        let mut cut = LIMIT;
        while !diff.is_char_boundary(cut) {
            cut -= 1;
        }
        diff.truncate(cut);
        diff.push_str("\n… (cut: the change is too large to show here)\n");
    }
    Ok(diff)
}

/// The main plugin file of `tags/<tag>` on WordPress.org and its `Version:` header: the configured main file, or
/// the top-level PHP file with a `Plugin Name:` header (the one named after the slug when several have one).
async fn tag_main_file(state: &AppState, product: &Product, tag: &str) -> Option<(String, String)> {
    let base = format!("{}/tags/{tag}", product.svn_repository_url.trim_end_matches('/'));
    let mut files: Vec<String> = match &product.main_plugin_file {
        Some(file) => vec![file.clone()],
        None => state
            .svn
            .list(&base, false)
            .await
            .ok()?
            .into_iter()
            .filter(|e| e.kind == SvnNodeKind::File && e.name.to_lowercase().ends_with(".php"))
            .map(|e| e.name)
            .collect(),
    };
    let slug_file = format!("{}.php", product.slug);
    files.sort_by_key(|f| *f != slug_file);
    for file in files.into_iter().take(15) {
        let Ok(bytes) = state.svn.cat(&format!("{base}/{file}")).await else {
            continue;
        };
        let text = String::from_utf8_lossy(&bytes);
        let headers = rd_versioning::headers::parse(&text, rd_versioning::headers::PLUGIN_HEADERS);
        if headers.contains_key("Plugin Name") {
            return headers.get("Version").map(|v| (file, v.clone()));
        }
    }
    None
}

/// Commits chosen work-in-progress files to trunk without releasing them (see the pipeline's checks).
#[tauri::command]
pub async fn commit_to_trunk(
    state: State<'_, AppState>,
    product_id: String,
    paths: Vec<String>,
    message: String,
) -> Result<i64> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(pipeline.commit_to_trunk(id, &paths, &message).await?)
}

/// Commits the chosen changes in trunk/ and assets/ as one revision (see the pipeline's checks).
#[tauri::command]
pub async fn commit_changes(
    state: State<'_, AppState>,
    product_id: String,
    paths: Vec<String>,
    message: String,
) -> Result<i64> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(pipeline.commit_changes(id, &paths, &message).await?)
}

/// Backs up the chosen changes and reverts only them; returns the backup's path.
#[tauri::command]
pub async fn revert_files(state: State<'_, AppState>, product_id: String, paths: Vec<String>) -> Result<String> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(pipeline.revert_files(id, &paths).await?.to_string_lossy().into_owned())
}

/// Deletes one unchanged file from `assets/` and commits just that (see the pipeline's checks).
#[tauri::command]
pub async fn delete_asset(
    state: State<'_, AppState>,
    product_id: String,
    path: String,
    message: String,
) -> Result<i64> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    Ok(pipeline.delete_asset(id, &path, &message).await?)
}

/// Moves one working-copy file that isn't in SVN to the Trash. Nothing changes on WordPress.org.
#[tauri::command]
pub async fn trash_file(state: State<'_, AppState>, product_id: String, path: String) -> Result<()> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let pipeline = state.pipeline.clone().ok_or("Releases are unavailable.")?;
    let file = pipeline.trashable_file(id, &path).await?;
    let trash = crate::product_menu::TRASH;
    tauri::async_runtime::spawn_blocking(move || trash::delete(&file))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{path} couldn't be moved to the {trash}: {e}").into())
}

/// The product's local assets folder copy of `assets/<name>`, if it has one: the next release
/// mirrors that folder, so a file deleted only on the server would come back.
#[tauri::command]
pub fn asset_folder_copy(state: State<'_, AppState>, product_id: String, path: String) -> Result<Option<String>> {
    let product = product(&state, &product_id)?;
    let Some(folder) = product.assets_path.as_deref() else {
        return Ok(None);
    };
    let Some(relative) = path.strip_prefix("assets/") else {
        return Ok(None);
    };
    let parts = rd_support::path_safety::validate_relative_path(relative).map_err(|_| "Invalid path.")?;
    let copy = rd_support::path_safety::resolve(&parts, Path::new(folder)).map_err(|_| "Invalid path.")?;
    Ok(copy.is_file().then(|| copy.to_string_lossy().into_owned()))
}

// MARK: Files

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeEntry {
    /// Relative to the working copy, with `/`.
    path: String,
    name: String,
    depth: usize,
    dir: bool,
    size: Option<u64>,
    /// When the file on disk last changed, in milliseconds since 1970.
    modified: Option<f64>,
    /// Local status; None when unchanged.
    status: Option<SvnItemStatus>,
    /// Last changed revision.
    revision: Option<i64>,
    /// A folder with changed items somewhere inside.
    changes_inside: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingCopyTree {
    exists: bool,
    entries: Vec<TreeEntry>,
    /// More items than the tree shows.
    truncated: bool,
}

const TREE_LIMIT: usize = 5000;

/// Ignored files (e.g. .DS_Store) are not changes here; the release flow reports them where they matter.
fn is_change(status: SvnItemStatus) -> bool {
    !matches!(
        status,
        SvnItemStatus::None | SvnItemStatus::Normal | SvnItemStatus::External | SvnItemStatus::Ignored
    )
}

/// Folders first, then files, by name ignoring case; `trunk`, `assets` and `tags` at the top in that order.
fn walk(
    root: &Path,
    dir: &Path,
    depth: usize,
    descend: &dyn Fn(&str, usize) -> bool,
    out: &mut Vec<(PathBuf, usize, bool, Option<u64>)>,
) {
    let Ok(read) = std::fs::read_dir(dir) else { return };
    let mut items: Vec<(String, PathBuf, bool, Option<u64>)> = read
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name() != ".svn")
        .map(|e| {
            let meta = std::fs::symlink_metadata(e.path()).ok();
            let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
            (
                e.file_name().to_string_lossy().into_owned(),
                e.path(),
                is_dir,
                meta.filter(|m| m.is_file()).map(|m| m.len()),
            )
        })
        .collect();
    let rank = |name: &str| match (depth, name) {
        (0, "trunk") => 0,
        (0, "assets") => 1,
        (0, "tags") => 2,
        _ => 3,
    };
    items.sort_by_key(|a| (rank(&a.0), !a.2, a.0.to_lowercase()));
    for (_, path, is_dir, size) in items {
        if out.len() > TREE_LIMIT {
            return;
        }
        let relative = path
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        out.push((path.clone(), depth, is_dir, size));
        if is_dir && descend(&relative, depth) {
            walk(root, &path, depth + 1, descend, out);
        }
    }
}

/// The tree for a working copy, given local statuses and last-changed revisions keyed by relative path.
fn build_tree(
    wc: &Path,
    product_type: ProductType,
    statuses: &BTreeMap<String, SvnItemStatus>,
    revisions: &HashMap<String, i64>,
) -> (Vec<TreeEntry>, bool) {
    // Plugins: trunk and assets in full, tags by name only (they are checked out empty).
    let descend = move |relative: &str, depth: usize| match product_type {
        ProductType::Plugin => !(depth > 0 && relative.starts_with("tags/")),
        ProductType::Theme => true,
    };
    let mut found = Vec::new();
    walk(wc, wc, 0, &descend, &mut found);
    let truncated = found.len() > TREE_LIMIT;
    let relative = |p: &Path| {
        p.strip_prefix(wc)
            .map(|r| r.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default()
    };
    let mut entries: Vec<TreeEntry> = found
        .into_iter()
        .take(TREE_LIMIT)
        .map(|(path, depth, dir, size)| {
            let rel = relative(&path);
            let status = statuses.get(&rel).copied().filter(|s| is_change(*s));
            let changes_inside = dir
                && statuses
                    .iter()
                    .any(|(p, s)| p.starts_with(&format!("{rel}/")) && is_change(*s));
            TreeEntry {
                name: path
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                revision: revisions.get(&rel).copied(),
                modified: (!dir)
                    .then(|| std::fs::metadata(&path).and_then(|m| m.modified()).ok())
                    .flatten()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_secs_f64() * 1000.0),
                path: rel,
                depth,
                dir,
                size,
                status,
                changes_inside,
            }
        })
        .collect();
    // Deleted or missing files are not on disk; list them under their folder's position at the end.
    for (rel, status) in statuses {
        if matches!(status, SvnItemStatus::Missing | SvnItemStatus::Deleted) && !entries.iter().any(|e| &e.path == rel)
        {
            entries.push(TreeEntry {
                name: rel.rsplit('/').next().unwrap_or(rel).to_owned(),
                path: rel.clone(),
                depth: rel.matches('/').count(),
                dir: false,
                size: None,
                modified: None,
                status: Some(*status),
                revision: revisions.get(rel).copied(),
                changes_inside: false,
            });
        }
    }
    (entries, truncated)
}

/// The working copy as a tree with local status and last-changed revision (local only; fast).
#[tauri::command]
pub async fn working_copy_tree(state: State<'_, AppState>, product_id: String) -> Result<WorkingCopyTree> {
    let product = product(&state, &product_id)?;
    let wc = product.working_copy_dir();
    if !wc.join(".svn").exists() {
        return Ok(WorkingCopyTree {
            exists: false,
            entries: Vec::new(),
            truncated: false,
        });
    }
    let svn_error = |e| CommandError::from(rd_pipeline::ReleaseError::Svn(e));
    let root = wc.to_string_lossy().into_owned();
    let rel = |p: &str| {
        p.strip_prefix(&root)
            .unwrap_or(p)
            .trim_start_matches(['/', '\\'])
            .replace('\\', "/")
    };
    let statuses: BTreeMap<String, SvnItemStatus> = state
        .svn
        .status(&wc, false)
        .await
        .map_err(svn_error)?
        .into_iter()
        .map(|e| (rel(&e.path), e.item))
        .collect();
    let revisions: HashMap<String, i64> = state
        .svn
        .info_recursive(&wc)
        .await
        .map(|items| {
            items
                .into_iter()
                .filter(|(_, info)| info.kind == SvnNodeKind::File)
                .filter_map(|(path, info)| info.last_changed_revision.map(|r| (rel(&path), r)))
                .collect()
        })
        .unwrap_or_default();
    let (entries, truncated) = build_tree(&wc, product.product_type, &statuses, &revisions);
    Ok(WorkingCopyTree {
        exists: true,
        entries,
        truncated,
    })
}

/// A path inside the working copy, refusing anything that climbs out of it.
fn inside(product: &Product, relative: &str) -> Result<PathBuf> {
    let wc = product.working_copy_dir();
    let parts = rd_support::path_safety::validate_relative_path(relative).map_err(|_| "Invalid path.")?;
    rd_support::path_safety::resolve(&parts, &wc).map_err(|_| "Invalid path.".into())
}

/// What Update would bring to one file: its diff from BASE to the server's latest revision.
#[tauri::command]
pub async fn incoming_diff(state: State<'_, AppState>, product_id: String, path: String) -> Result<String> {
    let product = product(&state, &product_id)?;
    let target = inside(&product, &path)?;
    state
        .svn
        .diff_incoming(&target)
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))
}

/// The repository URL of a working-copy path such as `trunk/includes/a b.php`.
fn file_url(repository: &str, path: &str) -> String {
    let encoded: String = path
        .chars()
        .map(|c| match c {
            ' ' => "%20".to_owned(),
            '#' => "%23".to_owned(),
            '%' => "%25".to_owned(),
            '?' => "%3F".to_owned(),
            c => c.to_string(),
        })
        .collect();
    format!("{}/{}", repository.trim_end_matches('/'), encoded.trim_start_matches('/'))
}

/// Every commit that changed one file (or folder), newest first, as Activity shows them.
#[tauri::command]
pub async fn file_history(
    state: State<'_, AppState>,
    product_id: String,
    path: String,
    limit: Option<usize>,
) -> Result<Vec<ActivityEntry>> {
    let product = product(&state, &product_id)?;
    inside(&product, &path)?;
    let entries = state
        .svn
        .log(&file_url(&product.svn_repository_url, &path), limit.unwrap_or(50))
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    Ok(activity_entries(entries, &product.svn_repository_url))
}

/// `svn diff` of one file or folder.
#[tauri::command]
pub async fn file_diff(state: State<'_, AppState>, product_id: String, path: String) -> Result<String> {
    let product = product(&state, &product_id)?;
    let target = inside(&product, &path)?;
    state
        .svn
        .diff(&target)
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))
}

fn image_mime(path: &str) -> Option<&'static str> {
    let lower = path.to_lowercase();
    [
        (".png", "image/png"),
        (".jpg", "image/jpeg"),
        (".jpeg", "image/jpeg"),
        (".gif", "image/gif"),
        (".svg", "image/svg+xml"),
        (".webp", "image/webp"),
    ]
    .into_iter()
    .find(|(ext, _)| lower.ends_with(ext))
    .map(|(_, mime)| mime)
}

const IMAGE_LIMIT: usize = 12 * 1024 * 1024;

/// An image as a data URL: the working-copy file, or with `base` the version from the last update.
#[tauri::command]
pub async fn file_image(
    state: State<'_, AppState>,
    product_id: String,
    path: String,
    base: bool,
) -> Result<Option<String>> {
    let product = product(&state, &product_id)?;
    let mime = image_mime(&path).ok_or("Not an image.")?;
    let target = inside(&product, &path)?;
    let bytes = if base {
        match state.svn.cat_base(&target).await {
            Ok(bytes) => bytes,
            Err(_) => return Ok(None),
        }
    } else {
        match std::fs::read(&target) {
            Ok(bytes) => bytes,
            Err(_) => return Ok(None),
        }
    };
    if bytes.len() > IMAGE_LIMIT {
        return Ok(None);
    }
    Ok(Some(format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_url_joins_and_escapes_the_path() {
        assert_eq!(
            file_url("https://plugins.svn.wordpress.org/x/", "trunk/a b#1.php"),
            "https://plugins.svn.wordpress.org/x/trunk/a%20b%231.php"
        );
        assert_eq!(file_url("file:///r/x", "assets/icon.png"), "file:///r/x/assets/icon.png");
    }

    #[test]
    fn the_cache_lasts_an_hour_unless_refreshed() {
        assert!(is_fresh(0.0, DIRECTORY_TTL_MS - 1.0, false));
        assert!(!is_fresh(0.0, DIRECTORY_TTL_MS + 1.0, false));
        assert!(!is_fresh(0.0, 1.0, true));
    }

    #[test]
    fn the_tree_lists_trunk_and_assets_in_full_and_tags_by_name() {
        let root = std::env::temp_dir().join(format!("rd-tree-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for dir in ["trunk/includes", "assets", "tags/1.0.0", "tags/1.0.1", ".svn"] {
            std::fs::create_dir_all(root.join(dir)).expect("folder");
        }
        for (file, text) in [
            ("trunk/readme.txt", "r"),
            ("trunk/includes/a.php", "a"),
            ("trunk/B.php", "b"),
            ("assets/icon.png", "i"),
            ("tags/1.0.0/x.php", "x"),
        ] {
            std::fs::write(root.join(file), text).expect("write");
        }
        let statuses = BTreeMap::from([
            ("trunk/includes/a.php".to_owned(), SvnItemStatus::Modified),
            ("trunk/gone.php".to_owned(), SvnItemStatus::Missing),
            ("trunk/readme.txt".to_owned(), SvnItemStatus::Normal),
        ]);
        let revisions = HashMap::from([("trunk/readme.txt".to_owned(), 7)]);
        let (entries, truncated) = build_tree(&root, ProductType::Plugin, &statuses, &revisions);
        let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
        assert_eq!(
            paths,
            [
                "trunk",
                "trunk/includes",
                "trunk/includes/a.php",
                "trunk/B.php",
                "trunk/readme.txt",
                "assets",
                "assets/icon.png",
                "tags",
                "tags/1.0.0",
                "tags/1.0.1",
                "trunk/gone.php",
            ]
        );
        assert!(!truncated);
        let find = |p: &str| entries.iter().find(|e| e.path == p).expect("entry");
        assert!(find("trunk").changes_inside && find("trunk/includes").changes_inside);
        assert!(!find("assets").changes_inside);
        assert_eq!(find("trunk/includes/a.php").status, Some(SvnItemStatus::Modified));
        assert_eq!(find("trunk/readme.txt").status, None, "normal is not a change");
        assert_eq!(find("trunk/readme.txt").revision, Some(7));
        assert_eq!(find("trunk/readme.txt").size, Some(1));
        assert_eq!(find("trunk/gone.php").status, Some(SvnItemStatus::Missing));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn reads_the_changelog_of_one_version() {
        let section =
            "= 1.0.24 - 2026-11-25 =\n* New: AI assistant.\n* Fix: double booking.\n\n= 1.0.23 =\n* Old entry\n";
        assert_eq!(
            changelog_entries(section, "1.0.24"),
            ["New: AI assistant.", "Fix: double booking."]
        );
        assert_eq!(changelog_entries(section, "1.0.23"), ["Old entry"]);
        assert!(changelog_entries(section, "1.0.2").is_empty(), "1.0.2 is not 1.0.23");
        assert_eq!(changelog_entries("#### 2.0\n- One\n#### 1.9\n- Two", "2.0"), ["One"]);
    }

    #[test]
    fn finds_the_readme_in_any_case() {
        let dir = std::env::temp_dir().join(format!("rd-readme-{}", std::process::id()));
        std::fs::create_dir_all(&dir).expect("folder");
        assert_eq!(readme_in(&dir), None);
        std::fs::write(dir.join("README.txt"), "=== X ===").expect("write");
        assert_eq!(
            readme_in(&dir)
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
                .as_deref(),
            Some("README.txt")
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_images_are_served_as_data_urls() {
        assert_eq!(image_mime("assets/Banner-1544x500.PNG"), Some("image/png"));
        assert_eq!(image_mime("assets/icon.svg"), Some("image/svg+xml"));
        assert_eq!(image_mime("trunk/readme.txt"), None);
    }
}
