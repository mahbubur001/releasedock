//! Live progress for working-copy actions (design-preview/menu-action-progress.html): counts the per-file lines
//! `svn update`, `svn checkout` and `svn revert` print, and sends them to the window as `working-copy-progress`.

use serde::Serialize;
use std::future::Future;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WcProgress {
    pub product_id: String,
    /// "update" (svn update or checkout lines) or "revert" (`Reverted '…'`), once svn has said which.
    pub phase: Option<&'static str>,
    pub files: usize,
    pub added: usize,
    pub updated: usize,
    pub deleted: usize,
    pub conflicted: usize,
    pub reverted: usize,
    /// The latest path svn reported.
    pub path: Option<String>,
    #[serde(skip)]
    partial: String,
}

impl WcProgress {
    pub fn new(product_id: &str) -> Self {
        Self { product_id: product_id.to_owned(), ..Self::default() }
    }

    /// Takes a chunk of svn's output; returns whether anything was counted.
    pub fn feed(&mut self, chunk: &[u8]) -> bool {
        self.partial.push_str(&String::from_utf8_lossy(chunk));
        let mut changed = false;
        while let Some(end) = self.partial.find('\n') {
            let line: String = self.partial.drain(..=end).collect();
            changed |= self.line(line.trim_end_matches(['\r', '\n']));
        }
        changed
    }

    fn line(&mut self, line: &str) -> bool {
        if let Some(rest) = line.strip_prefix("Reverted '") {
            self.phase = Some("revert");
            self.reverted += 1;
            self.path = Some(rest.trim_end_matches('\'').to_owned());
            return true;
        }
        if line.starts_with("Updating '") {
            self.phase = Some("update");
            return true;
        }
        // `U    trunk/a.php`: four status columns (content, properties, lock, tree conflict), a space, the path.
        let bytes = line.as_bytes();
        if bytes.len() < 6 || bytes[4] != b' ' {
            return false;
        }
        let columns = &line[..4];
        if columns.trim().is_empty() || !columns.chars().all(|c| "ADUCGERB ".contains(c)) {
            return false;
        }
        let path = line[5..].trim();
        if path.is_empty() {
            return false;
        }
        self.phase = Some("update");
        self.files += 1;
        let first = columns.chars().find(|c| *c != ' ').unwrap_or(' ');
        if columns.contains('C') {
            self.conflicted += 1;
        } else {
            match first {
                'A' | 'E' => self.added += 1,
                'D' => self.deleted += 1,
                _ => self.updated += 1,
            }
        }
        self.path = Some(path.to_owned());
        true
    }
}

/// Runs `future` with svn's output counted and sent as `working-copy-progress` (at most every 150 ms, plus a
/// last update), and returns its result and the final counts.
pub async fn observed<F: Future>(app: &AppHandle, product_id: &str, future: F) -> (F::Output, WcProgress) {
    let state = Arc::new(Mutex::new((WcProgress::new(product_id), None::<Instant>)));
    let observer: rd_svn::OutputObserver = {
        let state = state.clone();
        let app = app.clone();
        Arc::new(move |chunk: &[u8]| {
            let mut guard = state.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
            let (progress, last) = &mut *guard;
            if progress.feed(chunk) && last.is_none_or(|at| at.elapsed() >= Duration::from_millis(150)) {
                *last = Some(Instant::now());
                let _ = app.emit("working-copy-progress", progress.clone());
            }
        })
    };
    let output = rd_svn::with_output_observer(observer, future).await;
    let progress = state.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).0.clone();
    let _ = app.emit("working-copy-progress", progress.clone());
    (output, progress)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_update_and_checkout_lines() {
        let mut p = WcProgress::new("x");
        let out = "Updating '.':\nU    trunk/a.php\nA    trunk/b.php\nD    trunk/old\n U   trunk\nC    trunk/readme.txt\nG    trunk/c.php\nUpdated to revision 12.\n";
        // Split mid-line, as svn's output arrives in chunks.
        assert!(p.feed(&out.as_bytes()[..20]));
        p.feed(&out.as_bytes()[20..]);
        assert_eq!((p.files, p.added, p.updated, p.deleted, p.conflicted), (6, 1, 3, 1, 1));
        assert_eq!(p.phase, Some("update"));
        assert_eq!(p.path.as_deref(), Some("trunk/c.php"));

        let mut c = WcProgress::new("x");
        c.feed(b"A    /wc/trunk\nA    /wc/trunk/x.php\r\nChecked out revision 3.\n");
        assert_eq!((c.files, c.added), (2, 2));
    }

    #[test]
    fn counts_reverted_files_and_ignores_other_lines() {
        let mut p = WcProgress::new("x");
        p.feed(b"Reverted 'trunk/a.php'\nReverted 'trunk/b.php'\nAt revision 9.\nSummary of conflicts:\n  Text conflicts: 1\n");
        assert_eq!((p.reverted, p.files), (2, 0));
        assert_eq!(p.phase, Some("revert"));
        assert_eq!(p.path.as_deref(), Some("trunk/b.php"));
    }
}
