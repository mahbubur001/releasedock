//! Search a product's whole history (research P2 #13): the log is kept in the store and topped up with only the
//! commits since the newest one kept, so a search reads WordPress.org once and then only what's new.

use crate::product_tabs::{ActivityEntry, activity_entries, product};
use crate::release::CommandError;
use crate::state::AppState;
use rd_store::SettingsRepository;
use rd_svn::SvnServicing;
use serde::Serialize;
use tauri::State;

type Result<T> = std::result::Result<T, CommandError>;

/// At most this many matches are returned, newest first.
const MAX_RESULTS: usize = 200;
/// A first read takes the whole history; plugins rarely have more.
const FULL_LOG_LIMIT: usize = 100_000;

/// A search: words and "quoted phrases" must all appear; `-word` must not; `r123` finds that revision.
#[derive(Debug, Default, PartialEq)]
pub struct LogQuery {
    include: Vec<String>,
    exclude: Vec<String>,
}

impl LogQuery {
    pub fn parse(text: &str) -> Self {
        let mut query = Self::default();
        let mut rest = text;
        while let Some(start) = rest.find('"') {
            let (before, after) = rest.split_at(start);
            query.add_words(before);
            let after = &after[1..];
            let (phrase, next) = after.split_once('"').unwrap_or((after, ""));
            let phrase = phrase.trim().to_lowercase();
            if !phrase.is_empty() {
                query.include.push(phrase);
            }
            rest = next;
        }
        query.add_words(rest);
        query
    }

    fn add_words(&mut self, text: &str) {
        for word in text.split_whitespace() {
            match word.strip_prefix('-') {
                Some(w) if !w.is_empty() => self.exclude.push(w.to_lowercase()),
                Some(_) => {}
                None => self.include.push(word.to_lowercase()),
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.include.is_empty() && self.exclude.is_empty()
    }

    /// Message, author, tag, changed paths and `r<revision>` are searched, ignoring case.
    pub fn matches(&self, entry: &ActivityEntry) -> bool {
        let mut haystack = format!(
            "r{} {} {} {}",
            entry.revision,
            entry.message,
            entry.author.as_deref().unwrap_or(""),
            entry.tag.as_deref().unwrap_or("")
        );
        for p in &entry.paths {
            haystack.push(' ');
            haystack.push_str(&p.path);
        }
        let haystack = haystack.to_lowercase();
        self.include.iter().all(|w| haystack.contains(w.as_str())) && !self.exclude.iter().any(|w| haystack.contains(w.as_str()))
    }
}

/// Newest first, without duplicates: `newer` (just read) goes before `kept`.
fn merged(newer: Vec<ActivityEntry>, kept: Vec<ActivityEntry>) -> Vec<ActivityEntry> {
    let mut all = newer;
    let newest_kept = kept.first().map(|e| e.revision);
    all.retain(|e| newest_kept.is_none_or(|n| e.revision > n));
    all.extend(kept);
    all.sort_by_key(|e| std::cmp::Reverse(e.revision));
    all
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSearch {
    entries: Vec<ActivityEntry>,
    /// How many commits were searched.
    searched: usize,
    /// More matched than were returned.
    truncated: bool,
    /// Set when WordPress.org couldn't be asked for new commits, so only the kept log was searched.
    problem: Option<String>,
}

fn cache_key(product_id: &str) -> String {
    format!("desktop.logCache.{product_id}")
}

/// Every commit to this product that matches `query`, newest first.
#[tauri::command]
pub async fn activity_search(state: State<'_, AppState>, product_id: String, query: String) -> Result<LogSearch> {
    let product = product(&state, &product_id)?;
    let key = cache_key(&product_id);
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let kept: Vec<ActivityEntry> = store.setting(&key).ok().flatten().unwrap_or_default();
    let url = &product.svn_repository_url;
    let read = match kept.first() {
        Some(newest) => state.svn.log_since(url, newest.revision).await,
        None => state.svn.log(url, FULL_LOG_LIMIT).await,
    };
    let (log, problem) = match read {
        Ok(entries) => {
            let all = merged(activity_entries(entries, url), kept);
            let _ = store.set_setting(&all, &key);
            (all, None)
        }
        Err(error) => (kept, Some(error.to_string())),
    };
    let query = LogQuery::parse(&query);
    let mut entries: Vec<ActivityEntry> = log.iter().filter(|e| !query.is_empty() && query.matches(e)).cloned().collect();
    let truncated = entries.len() > MAX_RESULTS;
    entries.truncate(MAX_RESULTS);
    Ok(LogSearch { entries, searched: log.len(), truncated, problem })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::product_tabs::ChangedPath;

    fn entry(revision: i64, message: &str, author: &str, path: &str) -> ActivityEntry {
        ActivityEntry {
            revision,
            author: Some(author.into()),
            date: None,
            message: message.into(),
            paths: vec![ChangedPath { action: "M".into(), path: path.into() }],
            tag: None,
            by_release_dock: false,
        }
    }

    #[test]
    fn words_phrases_and_exclusions() {
        let q = LogQuery::parse(r#"fix "news ticker" -typo"#);
        assert_eq!(q.include, ["fix", "news ticker"]);
        assert_eq!(q.exclude, ["typo"]);
        assert!(q.matches(&entry(3, "Fix the News Ticker speed", "habibjh", "trunk/a.php")));
        assert!(!q.matches(&entry(4, "Fix a typo in the news ticker", "habibjh", "trunk/a.php")));
        assert!(!q.matches(&entry(5, "Fix ticker news", "habibjh", "trunk/a.php")));
    }

    #[test]
    fn author_paths_and_revisions_are_searched() {
        let e = entry(3841498, "Release 1.0.5", "habibjh", "trunk/readme.txt");
        assert!(LogQuery::parse("HABIBJH").matches(&e));
        assert!(LogQuery::parse("readme.txt").matches(&e));
        assert!(LogQuery::parse("r3841498").matches(&e));
        assert!(LogQuery::parse("").is_empty());
        assert!(LogQuery::parse("-").is_empty());
    }

    #[test]
    fn new_commits_go_first_without_duplicates() {
        let kept = vec![entry(5, "b", "x", "p"), entry(3, "a", "x", "p")];
        let newer = vec![entry(7, "d", "x", "p"), entry(6, "c", "x", "p"), entry(5, "b", "x", "p")];
        let revisions: Vec<i64> = merged(newer, kept).iter().map(|e| e.revision).collect();
        assert_eq!(revisions, [7, 6, 5, 3]);
    }
}
