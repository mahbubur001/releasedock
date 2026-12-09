//! `WorkingCopyOperations` and `FileMirror` from `Release/ReleaseStrategy.swift`: the shared
//! working-copy helpers of both strategies. `catIfExists`, `localChanges` and `changes` are
//! in `rd_integrations::repository_layout` and re-exported here.

use crate::error::{ReleaseError, io_error};
use crate::fs_util::{file_exists, file_exists_is_dir, remove_item, standardized};
use rd_model::{EntryKind, PackageEntry};
use rd_records::StagedCandidate;
use rd_support::{hashing, path_safety};
use rd_svn::{SvnItemStatus, SvnNodeKind, SvnServicing};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub use rd_integrations::repository_layout::{cat_if_exists, changes, local_changes};

/// Makes `target` contain exactly the candidate files (ignoring `.svn`), then schedules
/// unversioned paths for addition and missing paths for deletion.
pub async fn mirror(candidate: &StagedCandidate, target: &Path, svn: &dyn SvnServicing) -> Result<(), ReleaseError> {
    // Paths that change between file and directory must be scheduled for deletion first;
    // replacing them on disk alone leaves svn with an "obstructed" node.
    let type_changes = file_mirror::type_changes(&candidate.entries, target);
    if !type_changes.is_empty() {
        svn.delete(&type_changes).await?;
    }
    file_mirror::mirror(&candidate.root_dir(), &candidate.entries, target)?;
    if !type_changes.is_empty() {
        svn.add(&type_changes).await?;
    }
    schedule_adds_and_deletes(target, svn).await
}

pub async fn schedule_adds_and_deletes(target: &Path, svn: &dyn SvnServicing) -> Result<(), ReleaseError> {
    let mut status = svn.status(target, false).await?;
    let obstructed: Vec<String> = status
        .iter()
        .filter(|e| e.item == SvnItemStatus::Obstructed)
        .map(|e| e.path.clone())
        .collect();
    if !obstructed.is_empty() {
        return Err(ReleaseError::WorkingCopyObstructed(obstructed));
    }
    if record_renames(&status, svn).await? > 0 {
        status = svn.status(target, false).await?;
    }
    let unversioned: Vec<PathBuf> = status
        .iter()
        .filter(|e| matches!(e.item, SvnItemStatus::Unversioned | SvnItemStatus::Ignored))
        .map(|e| PathBuf::from(&e.path))
        .collect();
    let missing: Vec<PathBuf> = status
        .iter()
        .filter(|e| e.item == SvnItemStatus::Missing)
        .map(|e| PathBuf::from(&e.path))
        .collect();
    svn.add(&unversioned).await?;
    svn.delete(&missing).await?;
    Ok(())
}

/// Research feature #15: a file that went missing and a new file with exactly the same content are a rename; so
/// is a pair that is clearly the most alike (`similar_pairs`), for files renamed and edited in one release.
/// Each such pair is scheduled as `svn move` (history follows the file on Trac) instead of a delete and an add.
/// Only unambiguous pairs count: the content must be non-empty and appear once among the missing files and once
/// among the new ones. The new file's bytes are put back after the move, so the commit is unchanged otherwise.
/// Returns how many moves were scheduled.
pub async fn record_renames(status: &[rd_svn::SvnStatusEntry], svn: &dyn SvnServicing) -> Result<usize, ReleaseError> {
    let missing: Vec<&str> = status
        .iter()
        .filter(|e| e.item == SvnItemStatus::Missing)
        .map(|e| e.path.as_str())
        .collect();
    if missing.is_empty() {
        return Ok(0);
    }
    let unversioned_roots: Vec<PathBuf> = status
        .iter()
        .filter(|e| e.item == SvnItemStatus::Unversioned)
        .map(|e| PathBuf::from(&e.path))
        .collect();
    let mut new_files = Vec::new();
    for root in &unversioned_roots {
        collect_files(root, &mut new_files);
    }
    if new_files.is_empty() {
        return Ok(0);
    }
    // Content → paths, for the missing files (their last committed content) and the new ones.
    let mut gone: BTreeMap<String, Vec<PathBuf>> = BTreeMap::new();
    let mut gone_text: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    for path in &missing {
        // Directories and unreadable files are left to the delete step.
        let Ok(bytes) = svn.cat_base(Path::new(path)).await else {
            continue;
        };
        if !bytes.is_empty() {
            gone.entry(hashing::sha256(&bytes))
                .or_default()
                .push(PathBuf::from(path));
            gone_text.push((PathBuf::from(path), bytes));
        }
    }
    let mut added: BTreeMap<String, Vec<PathBuf>> = BTreeMap::new();
    for path in new_files {
        if fs::metadata(&path).is_ok_and(|m| m.len() > 0) {
            if let Ok(sha) = hashing::sha256_file(&path) {
                added.entry(sha).or_default().push(path);
            }
        }
    }
    let mut pairs: Vec<(PathBuf, PathBuf)> = gone
        .iter()
        .filter_map(
            |(sha, from)| match (from.as_slice(), added.get(sha).map(Vec::as_slice)) {
                ([from], Some([to])) => Some((from.clone(), to.clone())),
                _ => None,
            },
        )
        .collect();
    // Then files renamed and edited in the same release: clearly the most alike text files of the same kind.
    let left_gone: Vec<(PathBuf, Vec<u8>)> = gone_text
        .into_iter()
        .filter(|(p, _)| !pairs.iter().any(|(from, _)| from == p))
        .collect();
    let left_added: Vec<(PathBuf, Vec<u8>)> = added
        .values()
        .flatten()
        .filter(|p| !pairs.iter().any(|(_, to)| to == *p))
        .filter(|p| fs::metadata(p).is_ok_and(|m| m.len() <= SIMILAR_MAX_BYTES))
        .filter_map(|p| fs::read(p).ok().map(|bytes| (p.clone(), bytes)))
        .collect();
    pairs.extend(similar_pairs(&left_gone, &left_added));
    let aside = std::env::temp_dir().join(format!("releasedock-moves-{}", rd_model::Id::new()));
    fs::create_dir_all(&aside).map_err(io_error(&aside))?;
    let mut added_roots: HashSet<PathBuf> = HashSet::new();
    let result = async {
        for (index, (from, to)) in pairs.iter().enumerate() {
            let kept = aside.join(index.to_string());
            fs::copy(to, &kept).map_err(io_error(to))?;
            fs::remove_file(to).map_err(io_error(to))?;
            // A new folder the file sits in must be versioned before something can move into it.
            if let Some(root) = unversioned_roots
                .iter()
                .find(|r| r.is_dir() && to.starts_with(r) && to != *r)
            {
                if added_roots.insert(root.clone()) {
                    svn.add(std::slice::from_ref(root)).await?;
                }
            }
            svn.revert(from).await?;
            svn.move_item(from, to).await?;
            fs::copy(&kept, to).map_err(io_error(to))?;
        }
        Ok::<usize, ReleaseError>(pairs.len())
    }
    .await;
    let _ = fs::remove_dir_all(&aside);
    result
}

/// Files larger than this aren't compared line by line.
const SIMILAR_MAX_BYTES: u64 = 512 * 1024;
/// Share of lines two files must have in common to count as one renamed file.
const SIMILAR_MIN: f64 = 0.6;
/// The best match must beat the next best by this much, either way round.
const SIMILAR_MARGIN: f64 = 0.15;
/// Files with fewer distinct lines are too small to tell apart.
const SIMILAR_MIN_LINES: usize = 4;

/// How alike two texts are: lines in common (counted with repeats) over all lines, from 0 to 1.
fn similarity(a: &str, b: &str) -> f64 {
    let mut counts: std::collections::HashMap<&str, i64> = std::collections::HashMap::new();
    let (mut total_a, mut total_b, mut common) = (0usize, 0usize, 0usize);
    for line in a.lines().map(str::trim_end) {
        *counts.entry(line).or_default() += 1;
        total_a += 1;
    }
    for line in b.lines().map(str::trim_end) {
        total_b += 1;
        if let Some(n) = counts.get_mut(line).filter(|n| **n > 0) {
            *n -= 1;
            common += 1;
        }
    }
    if total_a + total_b == 0 {
        return 0.0;
    }
    (2 * common) as f64 / (total_a + total_b) as f64
}

/// Renamed-and-edited files: pairs of a missing and a new text file with the same extension whose contents are
/// mostly the same, where each is clearly the other's best match. Anything doubtful stays a delete and an add.
fn similar_pairs(gone: &[(PathBuf, Vec<u8>)], added: &[(PathBuf, Vec<u8>)]) -> Vec<(PathBuf, PathBuf)> {
    let text = |bytes: &[u8]| {
        std::str::from_utf8(bytes)
            .ok()
            .filter(|t| t.lines().collect::<HashSet<_>>().len() >= SIMILAR_MIN_LINES)
            .map(str::to_owned)
    };
    let extension = |p: &Path| p.extension().map(|e| e.to_ascii_lowercase());
    let gone: Vec<(&PathBuf, String)> = gone.iter().filter_map(|(p, b)| text(b).map(|t| (p, t))).collect();
    let added: Vec<(&PathBuf, String)> = added.iter().filter_map(|(p, b)| text(b).map(|t| (p, t))).collect();
    let score = |g: usize, a: usize| {
        if extension(gone[g].0) == extension(added[a].0) {
            similarity(&gone[g].1, &added[a].1)
        } else {
            0.0
        }
    };
    let scores: Vec<Vec<f64>> = (0..gone.len())
        .map(|g| (0..added.len()).map(|a| score(g, a)).collect())
        .collect();
    // The best score in a list, and whether it beats every other entry by the margin.
    let clear_best = |values: &[f64]| -> Option<usize> {
        let (best, value) = values.iter().enumerate().max_by(|x, y| x.1.total_cmp(y.1))?;
        let runner_up = values
            .iter()
            .enumerate()
            .filter(|(i, _)| *i != best)
            .map(|(_, v)| *v)
            .fold(0.0, f64::max);
        (*value >= SIMILAR_MIN && value - runner_up >= SIMILAR_MARGIN).then_some(best)
    };
    let mut pairs = Vec::new();
    for (g, row) in scores.iter().enumerate() {
        let Some(a) = clear_best(row) else { continue };
        let column: Vec<f64> = scores.iter().map(|r| r[a]).collect();
        if clear_best(&column) == Some(g) {
            pairs.push((gone[g].0.clone(), added[a].0.clone()));
        }
    }
    pairs
}

#[cfg(test)]
mod similarity_tests {
    use super::*;

    fn lines(n: usize, tag: &str) -> String {
        (0..n).map(|i| format!("line {i} {tag}\n")).collect()
    }

    #[test]
    fn similarity_counts_shared_lines() {
        assert!((similarity("a\nb\nc\nd\n", "a\nb\nc\nd\n") - 1.0).abs() < 1e-9);
        assert!((similarity("a\nb\nc\nd\n", "a\nb\nx\ny\n") - 0.5).abs() < 1e-9);
        assert!(similarity("", "") < 1e-9);
    }

    #[test]
    fn an_edited_rename_pairs_only_when_clear() {
        let base = lines(10, "same");
        let edited = base.replace("line 3 same", "line 3 changed");
        let gone = vec![(PathBuf::from("old.php"), base.clone().into_bytes())];
        let added = vec![
            (PathBuf::from("new.php"), edited.clone().into_bytes()),
            (PathBuf::from("other.php"), lines(10, "different").into_bytes()),
            (PathBuf::from("new.txt"), base.clone().into_bytes()),
        ];
        assert_eq!(
            similar_pairs(&gone, &added),
            vec![(PathBuf::from("old.php"), PathBuf::from("new.php"))]
        );

        // Two equally good candidates: no pair.
        let tied = vec![
            (PathBuf::from("a.php"), edited.clone().into_bytes()),
            (PathBuf::from("b.php"), edited.into_bytes()),
        ];
        assert!(similar_pairs(&gone, &tied).is_empty());

        // Tiny files are never paired.
        let small = vec![(PathBuf::from("index.php"), b"<?php\n// Silence is golden.\n".to_vec())];
        let small_new = vec![(PathBuf::from("index2.php"), b"<?php\n// Silence is golden\n".to_vec())];
        assert!(similar_pairs(&small, &small_new).is_empty());
    }
}

fn collect_files(path: &Path, into: &mut Vec<PathBuf>) {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() => into.push(path.to_path_buf()),
        Ok(meta) if meta.is_dir() => {
            for entry in fs::read_dir(path).into_iter().flatten().flatten() {
                collect_files(&entry.path(), into);
            }
        }
        _ => {}
    }
}

/// Files missing from, unexpected on, and differing (SHA-256) on the server.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TreeDifferences {
    pub missing: Vec<String>,
    pub unexpected: Vec<String>,
    pub mismatched: Vec<String>,
}

/// Lists all versioned files under a remote URL and compares them (and their SHA-256
/// after export) with the candidate.
pub async fn verify_remote_tree(
    url: &str,
    candidate: &StagedCandidate,
    svn: &dyn SvnServicing,
    scratch: &Path,
) -> Result<TreeDifferences, ReleaseError> {
    let listing = svn.list(url, true).await?;
    let remote_files: BTreeSet<String> = listing
        .into_iter()
        .filter(|e| e.kind == SvnNodeKind::File)
        .map(|e| e.name)
        .collect();
    let expected: BTreeSet<String> = candidate
        .entries
        .iter()
        .filter(|e| e.kind == EntryKind::File)
        .map(|e| e.path.clone())
        .collect();
    let missing = expected.difference(&remote_files).cloned().collect();
    let unexpected = remote_files.difference(&expected).cloned().collect();

    let export_dir = scratch.join(format!("verify-{}", rd_model::Id::new()));
    let _ = remove_item(&export_dir);
    svn.export(url, &export_dir).await?;
    let mut mismatched = Vec::new();
    for entry in &candidate.entries {
        if entry.kind != EntryKind::File || !remote_files.contains(&entry.path) {
            continue;
        }
        let sha = hashing::sha256_file(&export_dir.join(&entry.path)).ok();
        if sha != entry.sha256 {
            mismatched.push(entry.path.clone());
        }
    }
    let _ = remove_item(&export_dir);
    Ok(TreeDifferences {
        missing,
        unexpected,
        mismatched,
    })
}

/// Returns a mismatch description if `path` is a working copy of a different URL.
/// The URL to relocate a working copy to: its `http` WordPress.org URL is the `https` product URL.
pub fn https_relocation(working_copy_url: &str, expected: &str) -> Option<String> {
    let normalize = |s: &str| s.strip_suffix('/').unwrap_or(s).to_owned();
    let secure = rd_model::https_wordpress_url(working_copy_url)?;
    (normalize(&secure) == normalize(expected)).then(|| normalize(&secure))
}

/// Moves a working copy checked out over plain `http` from WordPress.org to `https` (`svn relocate`),
/// so the SVN password is never sent unencrypted. Returns whether it relocated.
pub async fn secure_working_copy(path: &Path, expected: &str, svn: &dyn SvnServicing) -> Result<bool, ReleaseError> {
    if !file_exists(&path.join(".svn")) {
        return Ok(false);
    }
    let info = svn.info(&path.to_string_lossy()).await?;
    match https_relocation(&info.url, expected) {
        Some(to) => {
            svn.relocate(path, &to).await?;
            Ok(true)
        }
        None => Ok(false),
    }
}

pub async fn working_copy_mismatch(
    path: &Path,
    expected: &str,
    svn: &dyn SvnServicing,
) -> Result<Option<String>, ReleaseError> {
    if !file_exists(&path.join(".svn")) {
        let is_empty = fs::read_dir(path).map_or(true, |mut entries| entries.next().is_none());
        return Ok(
            (!is_empty).then(|| format!("{} exists, is not empty and is not an SVN working copy", path.display()))
        );
    }
    let info = svn.info(&path.to_string_lossy()).await?;
    let normalize = |s: &str| s.strip_suffix('/').unwrap_or(s).to_owned();
    if normalize(&info.url) != normalize(expected) {
        return Ok(Some(format!(
            "Working copy at {} is a checkout of {}, not {expected}",
            path.display(),
            info.url
        )));
    }
    Ok(None)
}

/// Candidate files (other than `ignoring`) that are missing from, or differ from, the
/// checked-out `released_tree`, plus released files the candidate no longer has.
pub fn differences(
    candidate: &StagedCandidate,
    released_tree: &Path,
    ignoring: &HashSet<String>,
) -> Result<Vec<String>, ReleaseError> {
    let mut released: BTreeSet<String> = BTreeSet::new();
    collect_regular_files(released_tree, "", &mut released)?;
    let mut differences = Vec::new();
    let files: Vec<&PackageEntry> = candidate
        .entries
        .iter()
        .filter(|e| e.kind == EntryKind::File && !ignoring.contains(&e.path))
        .collect();
    for entry in &files {
        let file = released_tree.join(&entry.path);
        if !released.contains(&entry.path) || hashing::sha256_file(&file).ok() != entry.sha256 {
            differences.push(entry.path.clone());
        }
    }
    let file_paths: HashSet<&str> = files.iter().map(|e| e.path.as_str()).collect();
    differences.extend(
        released
            .iter()
            .filter(|p| !file_paths.contains(p.as_str()) && !ignoring.contains(*p))
            .cloned(),
    );
    differences.sort();
    Ok(differences)
}

/// Regular files (not symlinks) below `dir`, skipping `.svn`, as `/`-separated relative paths.
fn collect_regular_files(dir: &Path, prefix: &str, out: &mut BTreeSet<String>) -> Result<(), ReleaseError> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Ok(());
    };
    for entry in entries {
        let entry = entry.map_err(io_error(dir))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if name == ".svn" {
            continue;
        }
        let relative = if prefix.is_empty() {
            name
        } else {
            format!("{prefix}/{name}")
        };
        let file_type = entry.file_type().map_err(io_error(&entry.path()))?;
        if file_type.is_dir() {
            collect_regular_files(&entry.path(), &relative, out)?;
        } else if file_type.is_file() {
            out.insert(relative);
        }
    }
    Ok(())
}

/// Replaces `destination` with `source`, scheduling it for addition when it is new.
pub async fn replace_file(destination: &Path, source: &Path, svn: &dyn SvnServicing) -> Result<(), ReleaseError> {
    let existed = file_exists(destination);
    if existed {
        if hashing::sha256_file(destination).ok() == hashing::sha256_file(source).ok() {
            return Ok(());
        }
        remove_item(destination).map_err(io_error(destination))?;
    }
    fs::copy(source, destination).map_err(io_error(source))?;
    if !existed {
        svn.add(&[destination.to_path_buf()]).await?;
    }
    Ok(())
}

/// Filesystem mirroring with content comparison. Never follows symlinks and never
/// touches `.svn` administrative directories.
pub mod file_mirror {
    use super::*;

    /// Existing paths under `target` whose kind (file vs directory) differs in the candidate.
    /// Only the outermost path of each change is returned.
    pub fn type_changes(entries: &[PackageEntry], target: &Path) -> Vec<PathBuf> {
        let mut sorted: Vec<&PackageEntry> = entries.iter().collect();
        sorted.sort_by_key(|e| e.path.chars().count());
        let mut changes: Vec<(String, PathBuf)> = Vec::new();
        for entry in sorted {
            if entry.kind == EntryKind::Symlink {
                continue;
            }
            if changes
                .iter()
                .any(|(relative, _)| entry.path.starts_with(&format!("{relative}/")))
            {
                continue;
            }
            let url = target.join(&entry.path);
            let (exists, is_directory) = file_exists_is_dir(&url);
            if !exists {
                continue;
            }
            if is_directory != (entry.kind == EntryKind::Directory) {
                changes.push((entry.path.clone(), url));
            }
        }
        changes.into_iter().map(|(_, url)| url).collect()
    }

    pub fn mirror(source: &Path, entries: &[PackageEntry], target: &Path) -> Result<(), ReleaseError> {
        fs::create_dir_all(target).map_err(io_error(target))?;
        let wanted_files: BTreeMap<&str, &PackageEntry> = entries
            .iter()
            .filter(|e| e.kind == EntryKind::File)
            .map(|e| (e.path.as_str(), e))
            .collect();
        let wanted_dirs: BTreeSet<&str> = entries
            .iter()
            .filter(|e| e.kind == EntryKind::Directory)
            .map(|e| e.path.as_str())
            .collect();

        // Remove what should not be there (deepest first).
        let mut existing: Vec<(String, bool)> = Vec::new();
        collect_existing(&standardized(target), "", &mut existing)?;
        existing.sort_by_key(|(path, _)| std::cmp::Reverse(path.chars().count()));
        for (path, is_dir) in existing {
            let keep = if is_dir {
                wanted_dirs.contains(path.as_str())
            } else {
                wanted_files.contains_key(path.as_str())
            };
            if !keep {
                let url = target.join(&path);
                remove_item(&url).map_err(io_error(&url))?;
            }
        }

        for dir in &wanted_dirs {
            let url = path_safety::resolve(&path_safety::validate_relative_path(dir)?, target)?;
            fs::create_dir_all(&url).map_err(io_error(&url))?;
        }
        for (path, entry) in &wanted_files {
            let destination = path_safety::resolve(&path_safety::validate_relative_path(path)?, target)?;
            let source_file = source.join(path);
            if file_exists(&destination)
                && entry
                    .sha256
                    .as_ref()
                    .is_some_and(|sha| hashing::sha256_file(&destination).ok().as_ref() == Some(sha))
            {
                continue;
            }
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).map_err(io_error(parent))?;
            }
            if fs::symlink_metadata(&destination).is_ok() {
                remove_item(&destination).map_err(io_error(&destination))?;
            }
            fs::copy(&source_file, &destination).map_err(io_error(&source_file))?;
        }
        Ok(())
    }

    /// Everything below `dir` except `.svn` (and its contents): relative path and whether it
    /// is a real directory (a symlink to a directory counts as a file).
    fn collect_existing(dir: &Path, prefix: &str, out: &mut Vec<(String, bool)>) -> Result<(), ReleaseError> {
        let entries = fs::read_dir(dir).map_err(io_error(dir))?;
        for entry in entries {
            let entry = entry.map_err(io_error(dir))?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == ".svn" {
                continue;
            }
            let relative = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            let is_dir = entry.file_type().map_err(io_error(&entry.path()))?.is_dir();
            out.push((relative.clone(), is_dir));
            if is_dir {
                collect_existing(&entry.path(), &relative, out)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod https_tests {
    use super::https_relocation;

    #[test]
    fn only_the_http_form_of_the_product_url_is_relocated() {
        let product = "https://plugins.svn.wordpress.org/classified-listing";
        assert_eq!(
            https_relocation("http://plugins.svn.wordpress.org/classified-listing", product).as_deref(),
            Some(product)
        );
        assert_eq!(
            https_relocation("http://plugins.svn.wordpress.org/classified-listing/", product).as_deref(),
            Some(product)
        );
        assert_eq!(
            https_relocation("http://plugins.svn.wordpress.org/other-plugin", product),
            None
        );
        assert_eq!(https_relocation(product, product), None);
    }
}
