//! WordPress.org directory numbers for the product screen: installs, ratings, support threads,
//! downloads per day and the install share per version (`docs/research/PRODUCT_SCREEN_RESEARCH.md` §3).
//! Read-only and public; the shapes follow live responses fetched on 2026-12-01.

use crate::url_text::encode_allowing;
use crate::wordpress_org::{WordPressBranch, WordPressOrgError, WordPressOrgService, WordPressOrgServicing};
use rd_model::ProductType;
use rd_versioning::php_version;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// A product's listing in the plugin or theme directory.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryInfo {
    pub name: Option<String>,
    pub version: Option<String>,
    /// Plugins only; the directory adds the point release ("7.0.9").
    pub tested: Option<String>,
    pub requires: Option<String>,
    pub requires_php: Option<String>,
    /// Rounded by WordPress.org ("8,000,000+").
    pub active_installs: Option<u64>,
    pub downloaded: Option<u64>,
    /// 0–100.
    pub rating: Option<u32>,
    pub num_ratings: Option<u32>,
    /// Counts of one- to five-star ratings.
    pub ratings: [u32; 5],
    /// Plugins only: threads of the last two months, and how many are resolved.
    pub support_threads: Option<u32>,
    pub support_threads_resolved: Option<u32>,
    pub stable_tag: Option<String>,
    pub last_updated: Option<String>,
    /// Released versions, newest first, without trunk.
    pub versions: Vec<String>,
    pub preview_link: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadDay {
    /// `YYYY-MM-DD`.
    pub date: String,
    pub count: u64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSummary {
    pub today: u64,
    pub yesterday: u64,
    pub last_week: u64,
    pub all_time: u64,
}

/// The share of active installs on one major.minor version ("other" for the rest).
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionShare {
    pub version: String,
    pub percent: f64,
}

/// Everything the product screen shows from WordPress.org.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryStats {
    /// None when the directory has no such product (not approved yet, or closed).
    pub info: Option<DirectoryInfo>,
    /// Oldest first.
    pub downloads: Vec<DownloadDay>,
    pub summary: Option<DownloadSummary>,
    /// Newest version first, "other" last. Plugins only.
    pub version_share: Vec<VersionShare>,
    /// The current WordPress release, e.g. `7.1.5`.
    pub current_wordpress: Option<String>,
}

fn decoding(error: impl std::fmt::Display) -> WordPressOrgError {
    WordPressOrgError::Decoding(error.to_string())
}

/// A number, or a number written as a string (the stats endpoints use strings).
fn number(value: Option<&Value>) -> Option<u64> {
    match value? {
        Value::Number(n) => n.as_u64().or_else(|| n.as_f64().map(|f| f.max(0.0) as u64)),
        Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
}

fn small(value: Option<&Value>) -> Option<u32> {
    number(value).and_then(|n| u32::try_from(n).ok())
}

fn text(value: Option<&Value>) -> Option<String> {
    value
        .and_then(Value::as_str)
        .map(str::to_owned)
        .filter(|s| !s.is_empty())
}

/// The info endpoints' payload; `{"error": …}` means the directory has no such product.
pub fn parse_info(data: &[u8]) -> Result<Option<DirectoryInfo>, WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let object = value.as_object().ok_or_else(|| decoding("not an object"))?;
    if object.contains_key("error") {
        return Ok(None);
    }
    let mut ratings = [0u32; 5];
    if let Some(Value::Object(map)) = object.get("ratings") {
        for (stars, count) in map {
            if let Ok(stars) = stars.parse::<usize>()
                && (1..=5).contains(&stars)
            {
                ratings[stars - 1] = small(Some(count)).unwrap_or(0);
            }
        }
    }
    let mut versions: Vec<String> = match object.get("versions") {
        Some(Value::Object(map)) => map.keys().filter(|v| *v != "trunk").cloned().collect(),
        _ => Vec::new(),
    };
    versions.sort_by(|a, b| php_version::compare(b, a).cmp(&0));
    Ok(Some(DirectoryInfo {
        name: text(object.get("name")),
        version: text(object.get("version")),
        tested: text(object.get("tested")),
        requires: text(object.get("requires")),
        requires_php: text(object.get("requires_php")),
        active_installs: number(object.get("active_installs")),
        downloaded: number(object.get("downloaded")),
        rating: small(object.get("rating")),
        num_ratings: small(object.get("num_ratings")),
        ratings,
        support_threads: small(object.get("support_threads")),
        support_threads_resolved: small(object.get("support_threads_resolved")),
        stable_tag: text(object.get("stable_tag")),
        last_updated: text(object.get("last_updated")),
        versions,
        preview_link: text(object.get("preview_link")),
    }))
}

/// `{"2026-11-30": "21738", …}`, oldest first. An empty array means no data.
pub fn parse_downloads(data: &[u8]) -> Result<Vec<DownloadDay>, WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let mut days: Vec<DownloadDay> = match value {
        Value::Object(map) => map
            .iter()
            .filter_map(|(date, count)| {
                number(Some(count)).map(|count| DownloadDay {
                    date: date.clone(),
                    count,
                })
            })
            .collect(),
        Value::Array(list) if list.is_empty() => Vec::new(),
        _ => return Err(decoding("unexpected downloads payload")),
    };
    days.sort_by(|a, b| a.date.cmp(&b.date));
    Ok(days)
}

/// `{"today": "6942", "yesterday": …, "last_week": …, "all_time": …}`.
pub fn parse_summary(data: &[u8]) -> Result<DownloadSummary, WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let field = |name: &str| number(value.get(name)).ok_or_else(|| decoding(format!("missing {name}")));
    Ok(DownloadSummary {
        today: field("today")?,
        yesterday: field("yesterday")?,
        last_week: field("last_week")?,
        all_time: field("all_time")?,
    })
}

/// `{"1.6": 39.81, "1.7": 57.05, "other": 3.14}` → newest version first, "other" last.
pub fn parse_version_share(data: &[u8]) -> Result<Vec<VersionShare>, WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let map = match value {
        Value::Object(map) => map,
        Value::Array(list) if list.is_empty() => return Ok(Vec::new()),
        _ => return Err(decoding("unexpected version share payload")),
    };
    let mut shares: Vec<VersionShare> = map
        .iter()
        .filter_map(|(version, percent)| {
            percent.as_f64().map(|percent| VersionShare {
                version: version.clone(),
                percent,
            })
        })
        .collect();
    shares.sort_by(|a, b| match (a.version == "other", b.version == "other") {
        (true, false) => std::cmp::Ordering::Greater,
        (false, true) => std::cmp::Ordering::Less,
        _ => php_version::compare(&b.version, &a.version).cmp(&0),
    });
    Ok(shares)
}

/// How many major WordPress releases `tested` is behind `current`. Branches run x.0 … x.9 and
/// then (x+1).0, so 6.8 is three behind 7.1 — the point where the directory warns publicly.
pub fn majors_behind(tested: &str, current: &str) -> Option<u32> {
    let index = |version: &str| -> Option<i64> {
        let branch = WordPressBranch::of(version)?;
        let (major, minor) = branch.split_once('.')?;
        Some(major.parse::<i64>().ok()? * 10 + minor.parse::<i64>().ok()?)
    };
    let behind = index(current)? - index(tested)?;
    Some(u32::try_from(behind.max(0)).unwrap_or(0))
}

fn encoded(slug: &str) -> String {
    encode_allowing(&slug.to_lowercase(), |b| {
        b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_'
    })
}

impl WordPressOrgService {
    async fn optional(&self, path: &str) -> Option<Vec<u8>> {
        match self.get(path).await {
            Ok((200, data)) => Some(data),
            _ => None,
        }
    }

    /// The listing plus downloads for the last `days` days, the download summary, the install
    /// share per version (plugins) and the current WordPress release. Only the listing is
    /// required: when the others fail they come back empty.
    pub async fn directory_stats(
        &self,
        slug: &str,
        product_type: ProductType,
        days: u32,
    ) -> Result<DirectoryStats, WordPressOrgError> {
        let slug = encoded(slug);
        const F: &str = "request%5Bfields%5D";
        let (info_path, stats) = match product_type {
            ProductType::Plugin => (
                format!(
                    "plugins/info/1.2/?action=plugin_information&request%5Bslug%5D={slug}&{F}%5Bsections%5D=0&{F}%5Bdescription%5D=0&{F}%5Bdownloaded%5D=1&{F}%5Bstable_tag%5D=1"
                ),
                "stats/plugin/1.0",
            ),
            ProductType::Theme => (
                format!(
                    "themes/info/1.2/?action=theme_information&request%5Bslug%5D={slug}&{F}%5Bsections%5D=0&{F}%5Bversions%5D=1&{F}%5Bactive_installs%5D=1&{F}%5Bratings%5D=1&{F}%5Bdownloaded%5D=1"
                ),
                "stats/themes/1.0",
            ),
        };
        let downloads_path = format!("{stats}/downloads.php?slug={slug}&limit={days}");
        let summary_path = format!("{stats}/downloads.php?slug={slug}&historical_summary=1");
        let share_path = format!("stats/plugin/1.0/{slug}");
        let is_plugin = product_type == ProductType::Plugin;
        let (info, downloads, summary, share, current) = tokio::join!(
            self.get(&info_path),
            self.optional(&downloads_path),
            self.optional(&summary_path),
            async {
                if is_plugin {
                    self.optional(&share_path).await
                } else {
                    None
                }
            },
            self.latest_word_press_version(),
        );
        let info = match info? {
            (200, data) => parse_info(&data)?,
            (404, _) => None,
            (status, _) => return Err(WordPressOrgError::Http(status)),
        };
        Ok(DirectoryStats {
            info,
            downloads: downloads.and_then(|d| parse_downloads(&d).ok()).unwrap_or_default(),
            summary: summary.and_then(|d| parse_summary(&d).ok()),
            version_share: share.and_then(|d| parse_version_share(&d).ok()).unwrap_or_default(),
            current_wordpress: current.ok(),
        })
    }
}
