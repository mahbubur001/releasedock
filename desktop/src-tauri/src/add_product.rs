//! Add Product v2 (`design-preview/add-product-v2.html`): find products on WordPress.org (by name, or every
//! product of an author), identify a dropped folder or ZIP, and suggest the setup from what is on disk.
//! Adding itself reuses `find_repository`, `add_product` and `save_product`.

use crate::state::AppState;
use rd_integrations::WordPressOrgService;
use rd_integrations::directory_search::DirectoryEntry;
use rd_integrations::setup_detection::{
    assets_folder, build_command, development_folder, development_roots, github_repository,
};
use rd_keychain::{Keychain, KeychainItem};
use rd_model::{ProductType, ReleaseMode};
use rd_store::{ProductRepository, ProductService, ProductServicing};
use rd_svn::SvnServicing;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use tauri::State;

type CommandResult<T> = Result<T, String>;

fn directory() -> Result<&'static WordPressOrgService, String> {
    static SERVICE: OnceLock<Option<WordPressOrgService>> = OnceLock::new();
    SERVICE
        .get_or_init(|| WordPressOrgService::new().ok())
        .as_ref()
        .ok_or_else(|| "WordPress.org can't be reached from this computer.".to_owned())
}

fn service(state: &AppState) -> CommandResult<ProductService> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let paths = state
        .paths
        .clone()
        .ok_or("ReleaseDock could not find its data folder.")?;
    Ok(ProductService::new(store.clone(), paths))
}

/// `(slug, type)` of every product already in ReleaseDock.
fn added(state: &AppState) -> Vec<(String, ProductType)> {
    state
        .store
        .as_ref()
        .ok()
        .and_then(|s| s.all_products().ok())
        .unwrap_or_default()
        .into_iter()
        .map(|p| (p.slug, p.product_type))
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundProduct {
    #[serde(flatten)]
    entry: DirectoryEntry,
    /// Already in ReleaseDock.
    added: bool,
}

fn mark(state: &AppState, entries: Vec<DirectoryEntry>) -> Vec<FoundProduct> {
    let known = added(state);
    entries
        .into_iter()
        .map(|entry| {
            let added = known
                .iter()
                .any(|(slug, kind)| *slug == entry.slug && *kind == entry.product_type);
            FoundProduct { entry, added }
        })
        .collect()
}

/// Plugins and themes on WordPress.org matching a name or slug.
#[tauri::command]
pub async fn directory_search(state: State<'_, AppState>, query: String) -> CommandResult<Vec<FoundProduct>> {
    if query.trim().len() < 2 {
        return Ok(Vec::new());
    }
    let found = directory()?.search_directory(&query).await.map_err(|e| e.to_string())?;
    Ok(mark(&state, found))
}

/// Every plugin and theme of a WordPress.org username.
#[tauri::command]
pub async fn directory_author(state: State<'_, AppState>, username: String) -> CommandResult<Vec<FoundProduct>> {
    let found = directory()?
        .products_by_author(username.trim())
        .await
        .map_err(|e| e.to_string())?;
    Ok(mark(&state, found))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// The WordPress.org (SVN) username most products use.
    username: Option<String>,
    /// How many products use it.
    products: usize,
    /// Its SVN password is saved for plugins.svn.wordpress.org.
    password_saved: bool,
}

fn most_common<T: std::hash::Hash + Eq + Clone>(items: impl Iterator<Item = T>) -> Option<(T, usize)> {
    let mut counts: HashMap<T, usize> = HashMap::new();
    let mut order = Vec::new();
    for item in items {
        let n = counts.entry(item.clone()).or_insert(0);
        if *n == 0 {
            order.push(item.clone());
        }
        *n += 1;
    }
    // The first value seen wins a tie.
    order
        .into_iter()
        .map(|i| {
            let n = counts[&i];
            (i, n)
        })
        .fold(None, |best, item| match best {
            Some((_, n)) if n >= item.1 => best,
            _ => Some(item),
        })
}

fn password_saved(state: &AppState, host: &str, username: &str) -> bool {
    matches!(state.keychain.password(&KeychainItem::svn(host, username)), Ok(Some(_)))
}

/// The account the other products use, to fill in for new ones.
#[tauri::command]
pub fn account_guess(state: State<'_, AppState>) -> Account {
    let products = state
        .store
        .as_ref()
        .ok()
        .and_then(|s| s.all_products().ok())
        .unwrap_or_default();
    match most_common(
        products
            .iter()
            .filter_map(|p| p.svn_username.clone())
            .filter(|u| !u.is_empty()),
    ) {
        Some((username, n)) => Account {
            password_saved: password_saved(&state, "plugins.svn.wordpress.org", &username)
                || password_saved(&state, "themes.svn.wordpress.org", &username),
            username: Some(username),
            products: n,
        },
        None => Account {
            username: None,
            products: 0,
            password_saved: false,
        },
    }
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SetupSuggestion {
    /// Where a new checkout goes.
    destination: String,
    /// The destination already holds a working copy of this product.
    existing_checkout: bool,
    /// The destination exists and holds something else.
    destination_busy: bool,
    development_folder: Option<String>,
    /// The version in the development folder's header.
    development_version: Option<String>,
    assets_folder: Option<String>,
    build_command: Option<String>,
    github: Option<String>,
    username: Option<String>,
    password_saved: bool,
    /// The release mode most products use.
    release_mode: Option<ReleaseMode>,
    already_added: bool,
}

/// The setup for a product found on WordPress.org, from what is on disk (no network).
#[tauri::command]
pub async fn suggest_setup(
    state: State<'_, AppState>,
    slug: String,
    product_type: ProductType,
    development: Option<String>,
) -> CommandResult<SetupSuggestion> {
    let service = service(&state)?;
    let products = state
        .store
        .as_ref()
        .ok()
        .and_then(|st| st.all_products().ok())
        .unwrap_or_default();
    // New checkouts go where the other products' working copies are (e.g. ~/svn/<slug>), else to the data folder.
    let destination = most_common(
        products
            .iter()
            .filter_map(|p| PathBuf::from(&p.working_copy_path).parent().map(Path::to_path_buf)),
    )
    .filter(|(parent, _)| parent.is_dir())
    .map(|(parent, _)| parent.join(&slug).display().to_string())
    .unwrap_or_else(|| service.default_working_copy_path(&slug, product_type));
    let dest = PathBuf::from(&destination);
    let mut s = SetupSuggestion {
        destination: destination.clone(),
        ..Default::default()
    };
    if dest.join(".svn").is_dir() {
        let expected = format!(
            "{}.svn.wordpress.org/{slug}",
            if product_type == ProductType::Plugin {
                "plugins"
            } else {
                "themes"
            }
        );
        s.existing_checkout = state
            .svn
            .info(&destination)
            .await
            .is_ok_and(|info| info.url.contains(&expected));
        s.destination_busy = !s.existing_checkout;
    } else if dest.is_dir() {
        s.destination_busy =
            std::fs::read_dir(&dest).is_ok_and(|d| d.filter_map(Result::ok).any(|e| e.file_name() != ".DS_Store"));
    }
    let dev = development.map(PathBuf::from).or_else(|| {
        let home = std::env::var_os("HOME")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(PathBuf::from)?;
        development_folder(&slug, product_type, &development_roots(&home))
    });
    if let Some(dev) = dev.filter(|d| d.is_dir()) {
        s.development_version = service.suggestion(&dev).ok().and_then(|x| x.version);
        s.assets_folder = (product_type == ProductType::Plugin)
            .then(|| assets_folder(&dev))
            .flatten()
            .map(|p| p.display().to_string());
        s.build_command = build_command(&dev);
        s.github = github_repository(&dev);
        s.development_folder = Some(dev.display().to_string());
    }
    let products = state
        .store
        .as_ref()
        .ok()
        .and_then(|st| st.all_products().ok())
        .unwrap_or_default();
    s.already_added = products
        .iter()
        .any(|p| p.slug == slug && p.product_type == product_type);
    s.release_mode = most_common(products.iter().map(|p| p.release_mode)).map(|(m, _)| m);
    if let Some((username, _)) = most_common(
        products
            .iter()
            .filter_map(|p| p.svn_username.clone())
            .filter(|u| !u.is_empty()),
    ) {
        let host = if product_type == ProductType::Plugin {
            "plugins.svn.wordpress.org"
        } else {
            "themes.svn.wordpress.org"
        };
        s.password_saved = password_saved(&state, host, &username);
        s.username = Some(username);
    }
    Ok(s)
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Identified {
    /// "workingCopy", "development", "zip" or "unknown".
    kind: String,
    slug: Option<String>,
    product_type: Option<ProductType>,
    name: Option<String>,
    version: Option<String>,
    /// For a working copy: its repository URL and revision.
    repository_url: Option<String>,
    revision: Option<i64>,
    message: Option<String>,
}

/// `https://plugins.svn.wordpress.org/<slug>/trunk` → (`<slug>`, plugin).
fn slug_of_url(url: &str) -> Option<(String, ProductType)> {
    let rest = url.split_once("://")?.1;
    let (host, path) = rest.split_once('/')?;
    let kind = if host.starts_with("plugins.svn.") {
        ProductType::Plugin
    } else if host.starts_with("themes.svn.") {
        ProductType::Theme
    } else {
        return None;
    };
    let slug = path.split('/').next().filter(|s| !s.is_empty())?;
    Some((slug.to_owned(), kind))
}

/// What a dropped or chosen path is: a working copy, a development folder, or a release ZIP.
#[tauri::command]
pub async fn identify_path(state: State<'_, AppState>, path: String) -> CommandResult<Identified> {
    let p = Path::new(&path);
    let mut out = Identified {
        kind: "unknown".into(),
        ..Default::default()
    };
    if p.is_dir() && p.join(".svn").exists() {
        let info = state.svn.info(&path).await.map_err(|e| e.to_string())?;
        out.kind = "workingCopy".into();
        if let Some((slug, kind)) = slug_of_url(&info.url) {
            out.slug = Some(slug);
            out.product_type = Some(kind);
        } else {
            out.message =
                Some("This working copy isn't from plugins.svn.wordpress.org or themes.svn.wordpress.org.".into());
        }
        out.repository_url = Some(info.url);
        out.revision = Some(info.revision);
    } else if p.is_dir() {
        match service(&state)?.suggestion(p) {
            Ok(found) => {
                out.kind = "development".into();
                out.slug = Some(found.slug);
                out.product_type = Some(found.product_type);
                out.name = Some(found.name);
                out.version = found.version;
            }
            Err(error) => out.message = Some(error.to_string()),
        }
    } else if path.to_lowercase().ends_with(".zip") {
        let archive = rd_inspection::ZipArchive::open(p).map_err(|e| e.to_string())?;
        let names: Vec<String> = archive.entries.iter().filter_map(|e| e.name.clone()).collect();
        let top = names
            .iter()
            .filter_map(|n| n.split('/').next())
            .find(|t| !t.is_empty() && !t.starts_with("__MACOSX"));
        out.kind = "zip".into();
        if let Some(top) = top {
            out.slug = Some(top.to_owned());
            out.product_type = Some(if names.iter().any(|n| n == &format!("{top}/style.css")) {
                ProductType::Theme
            } else {
                ProductType::Plugin
            });
        } else {
            out.message = Some("The ZIP has no top-level folder, so its slug can't be read.".into());
        }
    } else {
        out.message = Some("Choose a folder or a .zip file.".into());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_slugs_from_wordpress_org_urls() {
        assert_eq!(
            slug_of_url("https://plugins.svn.wordpress.org/radius-booking/trunk"),
            Some(("radius-booking".into(), ProductType::Plugin))
        );
        assert_eq!(
            slug_of_url("https://themes.svn.wordpress.org/astra"),
            Some(("astra".into(), ProductType::Theme))
        );
        assert_eq!(slug_of_url("https://example.com/svn/x"), None);
    }

    #[test]
    fn picks_the_most_common_value_first_seen_on_ties() {
        assert_eq!(most_common(["a", "b", "b", "a", "c"].into_iter()), Some(("a", 2)));
        assert_eq!(most_common(["x", "y", "y"].into_iter()), Some(("y", 2)));
        assert_eq!(most_common(std::iter::empty::<&str>()), None);
    }
}
