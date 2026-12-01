//! New support threads and reviews from the directory's forum feeds (bbPress RSS), shown in the
//! product's Activity tab. Read-only and public. The feeds are plain RSS 2.0, so a small tag
//! reader is enough; anything that doesn't look like an item is skipped.

use crate::wordpress_org::{WordPressOrgError, WordPressOrgService};
use rd_model::ProductType;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use url::Url;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FeedKind {
    Support,
    Review,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedItem {
    pub kind: FeedKind,
    /// Without the "[Plugin Name] " prefix and the " (5 stars)" suffix.
    pub title: String,
    pub link: String,
    pub author: Option<String>,
    /// Seconds since 1970.
    pub date: Option<i64>,
    /// Reviews only.
    pub stars: Option<u8>,
    pub replies: Option<u32>,
}

static ITEM: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(r"(?s)<item>(.*?)</item>").expect("valid item pattern")
});
static PREFIX: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(r"^\[[^\]]*\]\s*").expect("valid prefix pattern")
});
static STARS: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(r"\s*\((\d) stars?\)\s*$").expect("valid stars pattern")
});
static REPLIES: LazyLock<Regex> = LazyLock::new(|| {
    #[allow(clippy::expect_used)]
    Regex::new(r"Replies:\s*(\d+)").expect("valid replies pattern")
});

/// The text of the first `<name>…</name>` in `xml`, entities decoded.
fn element(xml: &str, name: &str) -> Option<String> {
    let open = format!("<{name}>");
    let start = xml.find(&open)? + open.len();
    let end = start + xml[start..].find(&format!("</{name}>"))?;
    let raw = xml[start..end].trim();
    let raw = raw
        .strip_prefix("<![CDATA[")
        .and_then(|r| r.strip_suffix("]]>"))
        .unwrap_or(raw);
    Some(decode_entities(raw.trim())).filter(|s| !s.is_empty())
}

/// `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&#39;`, `&#8217;` and `&#x2019;`.
pub(crate) fn decode_entities(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let tail = &rest[at..];
        let Some(end) = tail.find(';').filter(|&e| e <= 10) else {
            out.push('&');
            rest = &tail[1..];
            continue;
        };
        let entity = &tail[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            _ => entity
                .strip_prefix("#x")
                .or_else(|| entity.strip_prefix("#X"))
                .and_then(|hex| u32::from_str_radix(hex, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|dec| dec.parse().ok()))
                .and_then(char::from_u32),
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &tail[end + 1..];
            }
            None => {
                out.push('&');
                rest = &tail[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// The items of one forum feed.
pub fn parse_feed(xml: &str, kind: FeedKind) -> Vec<FeedItem> {
    ITEM.captures_iter(xml)
        .filter_map(|captures| {
            let item = captures.get(1)?.as_str();
            let link = element(item, "link")?;
            let full_title = element(item, "title")?;
            let without_prefix = PREFIX.replace(&full_title, "").into_owned();
            let stars = STARS
                .captures(&without_prefix)
                .and_then(|c| c.get(1))
                .and_then(|m| m.as_str().parse().ok());
            let title = STARS.replace(&without_prefix, "").trim().to_owned();
            let date = element(item, "pubDate")
                .and_then(|d| chrono::DateTime::parse_from_rfc2822(&d).ok())
                .map(|d| d.timestamp());
            let replies = element(item, "description").and_then(|d| {
                REPLIES
                    .captures(&d)
                    .and_then(|c| c.get(1))
                    .and_then(|m| m.as_str().parse().ok())
            });
            Some(FeedItem {
                kind,
                title,
                link,
                author: element(item, "dc:creator"),
                date,
                stars,
                replies,
            })
        })
        .collect()
}

impl WordPressOrgService {
    /// New support threads and reviews for a product, newest first. `forum_base` is
    /// `https://wordpress.org/`. A feed that fails is left out; only both failing is an error.
    pub async fn directory_feed(
        &self,
        forum_base: &Url,
        slug: &str,
        product_type: ProductType,
    ) -> Result<Vec<FeedItem>, WordPressOrgError> {
        let kind = match product_type {
            ProductType::Plugin => "plugin",
            ProductType::Theme => "theme",
        };
        let slug: String = slug
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
            .collect();
        let fetch = |path: String| {
            let url = forum_base.join(&path);
            async move {
                let url = url.map_err(|_| WordPressOrgError::InvalidResponse)?;
                self.get_absolute(url).await
            }
        };
        let (support, reviews) = tokio::join!(
            fetch(format!("support/{kind}/{slug}/feed/")),
            fetch(format!("support/{kind}/{slug}/reviews/feed/")),
        );
        let mut items = Vec::new();
        let mut failure = None;
        for (result, feed_kind) in [(support, FeedKind::Support), (reviews, FeedKind::Review)] {
            match result {
                Ok((200, body)) => items.extend(parse_feed(&String::from_utf8_lossy(&body), feed_kind)),
                Ok((status, _)) => failure = Some(WordPressOrgError::Http(status)),
                Err(error) => failure = Some(error),
            }
        }
        if items.is_empty()
            && let Some(error) = failure
        {
            return Err(error);
        }
        items.sort_by_key(|item| std::cmp::Reverse(item.date));
        Ok(items)
    }
}
