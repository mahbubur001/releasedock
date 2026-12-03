//! Edit a file in the working copy and commit it to trunk (design-preview/edit-file.html). The commit itself is
//! the pipeline's Commit to Trunk, so its rules hold: trunk only, never while the Stable tag is trunk, and
//! conflicted files are refused. This module reads and writes the file and says when editing would be wrong.

use crate::product_tabs::product;
use crate::release::CommandError;
use crate::state::AppState;
use rd_model::{Product, ProductType};
use rd_svn::SvnServicing;
use serde::Serialize;
use std::path::{Path, PathBuf};
use tauri::State;

type Result<T> = std::result::Result<T, CommandError>;

/// Files over this size open in Finder instead.
const MAX_BYTES: usize = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadOnly {
    /// `theme`, `tag`, `notTrunk`, `minified`, `vendor`, `stableTrunk` or `conflict`: the UI picks its button.
    kind: &'static str,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditableFile {
    /// The file as it is in the working copy, with `\n` line endings.
    text: String,
    /// The last committed version (`svn cat` of BASE), for the changed-line margin; None for a new file.
    base: Option<String>,
    crlf: bool,
    read_only: Option<ReadOnly>,
    /// trunk/readme.txt's Stable tag, for the line that says what sites get.
    stable_tag: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditCheck {
    /// `ok`, `warning` or `error`.
    state: &'static str,
    text: String,
}

/// Why this file can't be edited and committed here, if it can't.
pub fn read_only_reason(product_type: ProductType, path: &str, stable_tag: Option<&str>) -> Option<ReadOnly> {
    let ro = |kind, message: &str| Some(ReadOnly { kind, message: message.to_owned() });
    if product_type == ProductType::Theme {
        return ro("theme", "Themes have no trunk: every change is released as a new version.");
    }
    if path.starts_with("tags/") {
        return ro("tag", "Released versions don't change. To fix the live readme, use Update Readme & Assets.");
    }
    if !path.starts_with("trunk/") {
        return ro("notTrunk", "Only files in trunk can be edited and committed here.");
    }
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    if name.ends_with(".min.js") || name.ends_with(".min.css") {
        let source = path.replacen(".min.", ".", 1);
        return ro("minified", &format!("Minified file: edit {source} and rebuild."));
    }
    if path.starts_with("trunk/vendor/") || path.contains("/vendor/") {
        return ro("vendor", "Managed by Composer: run composer install instead of editing vendor/.");
    }
    if stable_tag.is_none_or(|tag| tag.eq_ignore_ascii_case("trunk")) {
        return ro("stableTrunk", "The Stable tag is trunk (or not set): a commit here would release it. Use New Release.");
    }
    None
}

/// The file's text with `\n` line endings, whether it used `\r\n`; refuses binary and large files.
pub fn decode(bytes: &[u8]) -> std::result::Result<(String, bool), &'static str> {
    if bytes.len() > MAX_BYTES {
        return Err("This file is over 1 MB, so it can't be edited here. Show in Finder opens it.");
    }
    if bytes.contains(&0) {
        return Err("This isn't a text file, so it can't be edited here. Show in Finder opens it.");
    }
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "This file isn't UTF-8 text, so it can't be edited here without changing it.")?;
    let crlf = text.contains("\r\n");
    Ok((if crlf { text.replace("\r\n", "\n") } else { text.to_owned() }, crlf))
}

/// The bytes to write: the editor's `\n` back to `\r\n` when the file used it.
pub fn encode(text: &str, crlf: bool) -> Vec<u8> {
    let text = text.replace("\r\n", "\n");
    if crlf { text.replace('\n', "\r\n").into_bytes() } else { text.into_bytes() }
}

fn stable_tag(wc: &Path) -> Option<String> {
    let readme = std::fs::read_to_string(wc.join("trunk").join("readme.txt")).ok()?;
    rd_versioning::readme::parse(&readme).stable_tag()
}

fn target(product: &Product, relative: &str) -> Result<PathBuf> {
    let parts = rd_support::path_safety::validate_relative_path(relative).map_err(|_| "Invalid path.")?;
    let path = rd_support::path_safety::resolve(&parts, &product.working_copy_dir()).map_err(|_| "Invalid path.")?;
    if !path.is_file() {
        return Err(format!("{relative} isn't a file in the working copy.").into());
    }
    Ok(path)
}

async fn conflicted(state: &AppState, path: &Path) -> bool {
    state.svn.status(path, false).await.is_ok_and(|entries| entries.iter().any(|e| e.is_conflict()))
}

#[tauri::command]
pub async fn read_editable_file(state: State<'_, AppState>, product_id: String, path: String) -> Result<EditableFile> {
    let product = product(&state, &product_id)?;
    let file = target(&product, &path)?;
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let (text, crlf) = decode(&bytes)?;
    let stable = stable_tag(&product.working_copy_dir());
    let mut read_only = read_only_reason(product.product_type, &path, stable.as_deref());
    if read_only.is_none() && conflicted(&state, &file).await {
        read_only = Some(ReadOnly { kind: "conflict", message: format!("{path} has a conflict. Resolve it before editing.") });
    }
    let base = state.svn.cat_base(&file).await.ok().and_then(|b| decode(&b).ok()).map(|(t, _)| t);
    Ok(EditableFile { text, base, crlf, read_only, stable_tag: stable })
}

/// Saves the editor's text to the working copy (nothing is committed).
#[tauri::command]
pub async fn write_editable_file(state: State<'_, AppState>, product_id: String, path: String, text: String) -> Result<()> {
    let product = product(&state, &product_id)?;
    let file = target(&product, &path)?;
    let current = std::fs::read(&file).map_err(|e| e.to_string())?;
    let (_, crlf) = decode(&current)?;
    let stable = stable_tag(&product.working_copy_dir());
    if let Some(reason) = read_only_reason(product.product_type, &path, stable.as_deref()) {
        return Err(reason.message.into());
    }
    let temporary = file.with_extension(format!("releasedock-{}.tmp", rd_model::Id::new()));
    std::fs::write(&temporary, encode(&text, crlf)).map_err(|e| e.to_string())?;
    std::fs::rename(&temporary, &file).map_err(|e| {
        let _ = std::fs::remove_file(&temporary);
        CommandError::from(format!("Couldn't save {path}: {e}"))
    })
}

/// The checks that fit the file, shown before the commit: PHP syntax, readme.txt, JSON, other local changes.
#[tauri::command]
pub async fn edit_checks(state: State<'_, AppState>, product_id: String, path: String) -> Result<Vec<EditCheck>> {
    let product = product(&state, &product_id)?;
    let file = target(&product, &path)?;
    let text = std::fs::read_to_string(&file).map_err(|e| e.to_string())?;
    let mut checks = Vec::new();
    let mut add = |state: &'static str, text: String| checks.push(EditCheck { state, text });
    let lower = path.to_lowercase();
    if lower.ends_with(".php") {
        let php = file.clone();
        let result = tauri::async_runtime::spawn_blocking(move || std::process::Command::new("php").arg("-l").arg(&php).output())
            .await
            .map_err(|e| e.to_string())?;
        match result {
            Ok(out) if out.status.success() => add("ok", "PHP syntax is valid (php -l)".into()),
            Ok(out) => {
                let said = String::from_utf8_lossy(&out.stdout).to_string() + &String::from_utf8_lossy(&out.stderr);
                let line = said.lines().find(|l| l.contains("error")).unwrap_or("php -l found an error").trim().to_owned();
                add("error", line.replace(&file.display().to_string(), &path));
            }
            Err(_) => add("warning", "PHP isn't installed here, so the syntax wasn't checked.".into()),
        }
    }
    if lower == "trunk/readme.txt" {
        let now = rd_versioning::readme::parse(&text).stable_tag();
        let before = state
            .svn
            .cat_base(&file)
            .await
            .ok()
            .map(|b| rd_versioning::readme::parse(&String::from_utf8_lossy(&b)).stable_tag());
        match (before.flatten(), now) {
            (_, None) => add("error", "readme.txt has no “Stable tag:” line. WordPress.org needs it to know which version sites get.".into()),
            (Some(old), Some(new)) if old != new => add("warning", format!("Stable tag changes from {old} to {new}: sites get {new} after this commit.")),
            (_, Some(tag)) => add("ok", format!("Stable tag stays {tag}")),
        }
    }
    if lower.ends_with(".json") {
        match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(_) => add("ok", "JSON is valid".into()),
            Err(e) => add("error", format!("This isn't valid JSON: {e}")),
        }
    }
    let others = state
        .svn
        .status(&product.working_copy_dir().join("trunk"), false)
        .await
        .map(|entries| {
            use rd_model::SvnItemStatus::{External, Ignored, None as Unchanged, Normal};
            let edited = file.display().to_string();
            entries
                .iter()
                .filter(|e| e.path != edited && !matches!(e.item, Normal | Unchanged | Ignored | External))
                .count()
        })
        .unwrap_or(0);
    add("ok", if others > 0 { format!("Only this file is committed (trunk has {others} other local change{})", if others == 1 { "" } else { "s" }) } else { "Only this file is committed".into() });
    Ok(checks)
}

/// One line of a file with who last changed it (`svn blame`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BlameLine {
    text: String,
    revision: Option<i64>,
    author: Option<String>,
    /// ISO 8601, as svn reports it.
    date: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    lines: Vec<BlameLine>,
    /// The first line of each commit's message, by revision (from the file's log; may miss very old ones).
    messages: std::collections::BTreeMap<i64, String>,
}

/// Show Authors (research feature #22): every line of a working-copy file with its last commit.
#[tauri::command]
pub async fn file_blame(state: State<'_, AppState>, product_id: String, path: String) -> Result<Blame> {
    let product = product(&state, &product_id)?;
    let file = target(&product, &path)?;
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let (text, _) = decode(&bytes)?;
    let blame = state
        .svn
        .blame(&file)
        .await
        .map_err(|e| CommandError::from(rd_pipeline::ReleaseError::Svn(e)))?;
    let messages = state
        .svn
        .log(&file.display().to_string(), 200)
        .await
        .map(|entries| {
            entries
                .into_iter()
                .map(|e| (e.revision, e.message.lines().next().unwrap_or_default().to_owned()))
                .collect()
        })
        .unwrap_or_default();
    let by_line: std::collections::HashMap<usize, &rd_svn::SvnBlameLine> = blame.iter().map(|b| (b.line, b)).collect();
    let lines = text
        .lines()
        .enumerate()
        .map(|(i, line)| {
            let who = by_line.get(&(i + 1));
            BlameLine {
                text: line.to_owned(),
                revision: who.and_then(|b| b.revision),
                author: who.and_then(|b| b.author.clone()),
                date: who.and_then(|b| b.date.clone()),
            }
        })
        .collect();
    Ok(Blame { lines, messages })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_why_a_file_is_read_only() {
        let kind = |t, p: &str, s: Option<&str>| read_only_reason(t, p, s).map(|r| r.kind);
        assert_eq!(kind(ProductType::Plugin, "trunk/readme.txt", Some("1.0.5")), None);
        assert_eq!(kind(ProductType::Plugin, "trunk/app/Init.php", Some("1.0.5")), None);
        assert_eq!(kind(ProductType::Plugin, "tags/1.0.5/readme.txt", Some("1.0.5")), Some("tag"));
        assert_eq!(kind(ProductType::Plugin, "assets/blueprint.json", Some("1.0.5")), Some("notTrunk"));
        assert_eq!(kind(ProductType::Plugin, "trunk/assets/js/scripts.min.js", Some("1.0.5")), Some("minified"));
        assert_eq!(kind(ProductType::Plugin, "trunk/vendor/autoload.php", Some("1.0.5")), Some("vendor"));
        assert_eq!(kind(ProductType::Plugin, "trunk/readme.txt", Some("trunk")), Some("stableTrunk"));
        assert_eq!(kind(ProductType::Plugin, "trunk/readme.txt", None), Some("stableTrunk"));
        assert_eq!(kind(ProductType::Theme, "1.2.0/style.css", None), Some("theme"));
        assert_eq!(
            read_only_reason(ProductType::Plugin, "trunk/assets/css/style.min.css", Some("1")).map(|r| r.message),
            Some("Minified file: edit trunk/assets/css/style.css and rebuild.".into())
        );
    }

    #[test]
    fn decodes_text_and_keeps_line_endings() {
        assert_eq!(decode(b"a\nb\n"), Ok(("a\nb\n".into(), false)));
        assert_eq!(decode(b"a\r\nb\r\n"), Ok(("a\nb\n".into(), true)));
        assert!(decode(b"\x89PNG\0\0").is_err());
        assert!(decode(&[0xff, 0xfe, 0x41]).is_err());
        assert!(decode(&vec![b'a'; MAX_BYTES + 1]).is_err());
        assert_eq!(encode("a\nb\n", true), b"a\r\nb\r\n");
        assert_eq!(encode("a\nb", false), b"a\nb");
        assert_eq!(encode("a\r\nb", false), b"a\nb");
    }
}
