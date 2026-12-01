//! Add Product's detected setup: where the product is developed, its directory-assets folder,
//! its build command and its GitHub repository. Reads files only; never runs git, npm or composer.

use rd_model::ProductType;
use std::fs;
use std::path::{Path, PathBuf};

/// Folders people keep code in, under the home folder, in the order they are searched.
pub fn development_roots(home: &Path) -> Vec<PathBuf> {
    [
        "dev",
        "Developer",
        "Sites",
        "Projects",
        "Code",
        "code",
        "www",
        "src",
        "GitHub",
        "Documents/GitHub",
        "Local Sites",
    ]
    .iter()
    .map(|name| home.join(name))
    .filter(|path| path.is_dir())
    .collect()
}

/// The first `limit` bytes of a file as text.
fn head(path: &Path, limit: usize) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    Some(String::from_utf8_lossy(&bytes[..bytes.len().min(limit)]).into_owned())
}

/// A folder holding a plugin (a top-level PHP file with "Plugin Name:") or a theme (style.css with "Theme Name:").
fn is_product(folder: &Path, product_type: ProductType) -> bool {
    match product_type {
        ProductType::Theme => head(&folder.join("style.css"), 8192).is_some_and(|t| t.contains("Theme Name:")),
        ProductType::Plugin => fs::read_dir(folder)
            .map(|dir| {
                dir.filter_map(Result::ok)
                    .filter(|e| e.path().extension().is_some_and(|x| x == "php"))
                    .take(40)
                    .any(|e| head(&e.path(), 8192).is_some_and(|t| t.contains("Plugin Name:")))
            })
            .unwrap_or(false),
    }
}

fn children(folder: &Path) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = fs::read_dir(folder)
        .map(|dir| {
            dir.filter_map(Result::ok)
                .filter(|e| e.path().is_dir() && !e.file_name().to_string_lossy().starts_with('.'))
                .map(|e| e.path())
                .take(300)
                .collect()
        })
        .unwrap_or_default();
    dirs.sort();
    dirs
}

/// Where `slug` is developed: `<root>/<slug>`, `<root>/<any>/<slug>`, or a Local site's
/// `wp-content/plugins|themes/<slug>`, checked by the product's header.
pub fn development_folder(slug: &str, product_type: ProductType, roots: &[PathBuf]) -> Option<PathBuf> {
    let kind = match product_type {
        ProductType::Plugin => "plugins",
        ProductType::Theme => "themes",
    };
    for root in roots {
        let mut candidates = vec![root.join(slug)];
        for child in children(root) {
            candidates.push(child.join(slug));
            candidates.push(child.join("app/public/wp-content").join(kind).join(slug));
            candidates.push(child.join("wp-content").join(kind).join(slug));
        }
        if let Some(found) = candidates
            .into_iter()
            .find(|c| c.is_dir() && is_product(c, product_type))
        {
            return Some(found);
        }
    }
    None
}

fn has_directory_images(folder: &Path) -> bool {
    fs::read_dir(folder)
        .map(|dir| {
            dir.filter_map(Result::ok).any(|e| {
                let name = e.file_name().to_string_lossy().to_lowercase();
                name.starts_with("banner-")
                    || name.starts_with("icon-")
                    || name.starts_with("screenshot-")
                    || name == "icon.svg"
            })
        })
        .unwrap_or(false)
}

/// The folder mirrored to the directory's `/assets`: `.wordpress-org` and similar, or an
/// `assets` folder that holds banners, icons or screenshots.
pub fn assets_folder(dev: &Path) -> Option<PathBuf> {
    [
        ".wordpress-org",
        ".wordpress.org",
        ".wporg",
        "wporg",
        "wordpress-org",
        "wp-assets",
        "assets-wporg",
        ".assets",
        "assets",
    ]
    .iter()
    .map(|name| dev.join(name))
    .find(|folder| folder.is_dir() && has_directory_images(folder))
}

/// `composer install --no-dev` when there is a composer.json with requirements, then
/// `npm run build` when package.json has a build script.
pub fn build_command(dev: &Path) -> Option<String> {
    let json = |name: &str| {
        fs::read(dev.join(name))
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
    };
    let mut steps = Vec::new();
    if json("composer.json").is_some_and(|c| {
        c.get("require")
            .is_some_and(|r| r.as_object().is_some_and(|o| !o.is_empty()))
    }) {
        steps.push("composer install --no-dev");
    }
    if json("package.json").is_some_and(|p| p.pointer("/scripts/build").is_some()) {
        steps.push("npm run build");
    }
    (!steps.is_empty()).then(|| steps.join(" && "))
}

/// `git@github.com:owner/repo.git` or `https://github.com/owner/repo(.git)` → `https://github.com/owner/repo`.
fn github_url(remote: &str) -> Option<String> {
    let rest = remote
        .strip_prefix("git@github.com:")
        .or_else(|| remote.strip_prefix("ssh://git@github.com/"))
        .or_else(|| remote.strip_prefix("https://github.com/"))
        .or_else(|| remote.strip_prefix("http://github.com/"))?;
    let path = rest.trim_end_matches('/').trim_end_matches(".git");
    let mut parts = path.split('/');
    let (owner, repo) = (parts.next()?, parts.next()?);
    (!owner.is_empty() && !repo.is_empty()).then(|| format!("https://github.com/{owner}/{repo}"))
}

/// The GitHub repository of the `origin` remote, read from `.git/config` (following a `.git` file).
pub fn github_repository(dev: &Path) -> Option<String> {
    let git = dev.join(".git");
    let folder = if git.is_file() {
        let text = fs::read_to_string(&git).ok()?;
        let target = text.trim().strip_prefix("gitdir:")?.trim();
        let target = Path::new(target);
        if target.is_absolute() {
            target.to_path_buf()
        } else {
            dev.join(target)
        }
    } else {
        git
    };
    let config = fs::read_to_string(folder.join("config")).ok()?;
    let mut in_origin = false;
    for line in config.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_origin = line == "[remote \"origin\"]";
        } else if in_origin
            && let Some(url) = line
                .strip_prefix("url")
                .map(str::trim)
                .and_then(|l| l.strip_prefix('='))
        {
            return github_url(url.trim());
        }
    }
    None
}
