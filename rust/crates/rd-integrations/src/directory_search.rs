//! Finding products in the WordPress.org directory for Add Product: a search by name or slug, and
//! every plugin and theme of a WordPress.org author (`query_plugins` / `query_themes`).

use crate::directory_feed::decode_entities;
use crate::url_text::encode_allowing;
use crate::wordpress_org::{WordPressOrgError, WordPressOrgService};
use rd_model::ProductType;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// One product as the directory lists it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectoryEntry {
    pub slug: String,
    /// Entities decoded ("Food Menu – Restaurant Menu…").
    pub name: String,
    pub product_type: ProductType,
    pub version: Option<String>,
    /// Rounded by WordPress.org.
    pub active_installs: Option<u64>,
    /// The plugin icon (2x, then 1x, then the SVG) or the theme screenshot, as an https URL.
    pub icon: Option<String>,
}

fn decoding(error: impl std::fmt::Display) -> WordPressOrgError {
    WordPressOrgError::Decoding(error.to_string())
}

fn https(url: &str) -> String {
    match url.strip_prefix("//") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_owned(),
    }
}

fn entry(item: &Value, product_type: ProductType, icon: Option<String>) -> Option<DirectoryEntry> {
    let text = |name: &str| {
        item.get(name)
            .and_then(Value::as_str)
            .map(str::to_owned)
            .filter(|s| !s.is_empty())
    };
    Some(DirectoryEntry {
        slug: text("slug")?,
        name: decode_entities(&text("name")?),
        product_type,
        version: text("version"),
        active_installs: item.get("active_installs").and_then(Value::as_u64),
        icon,
    })
}

/// `query_plugins`: the plugins and how many pages there are.
pub fn parse_query_plugins(data: &[u8]) -> Result<(Vec<DirectoryEntry>, u64), WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let pages = value.pointer("/info/pages").and_then(Value::as_u64).unwrap_or(0);
    let entries = value
        .get("plugins")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|item| {
                    let icons = item.get("icons");
                    let icon = ["2x", "1x", "svg", "default"]
                        .iter()
                        .find_map(|k| icons.and_then(|i| i.get(*k)).and_then(Value::as_str))
                        .map(https);
                    entry(item, ProductType::Plugin, icon)
                })
                .collect()
        })
        .unwrap_or_default();
    Ok((entries, pages))
}

/// `query_themes`: the themes and how many pages there are.
pub fn parse_query_themes(data: &[u8]) -> Result<(Vec<DirectoryEntry>, u64), WordPressOrgError> {
    let value: Value = serde_json::from_slice(data).map_err(decoding)?;
    let pages = value.pointer("/info/pages").and_then(Value::as_u64).unwrap_or(0);
    let entries = value
        .get("themes")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|item| {
                    let icon = item.get("screenshot_url").and_then(Value::as_str).map(https);
                    entry(item, ProductType::Theme, icon)
                })
                .collect()
        })
        .unwrap_or_default();
    Ok((entries, pages))
}

fn encode(text: &str) -> String {
    encode_allowing(text.trim(), |b| {
        b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.'
    })
}

const PLUGIN_FIELDS: &str = "&request%5Bfields%5D%5Bicons%5D=1&request%5Bfields%5D%5Bsections%5D=0&request%5Bfields%5D%5Bdescription%5D=0&request%5Bfields%5D%5Bshort_description%5D=0&request%5Bfields%5D%5Bversions%5D=0&request%5Bfields%5D%5Bscreenshots%5D=0&request%5Bfields%5D%5Bbanners%5D=0&request%5Bfields%5D%5Btags%5D=0&request%5Bfields%5D%5Bcontributors%5D=0&request%5Bfields%5D%5Bratings%5D=0";
const THEME_FIELDS: &str = "&request%5Bfields%5D%5Bactive_installs%5D=1&request%5Bfields%5D%5Bdescription%5D=0";

impl WordPressOrgService {
    async fn json(&self, path: &str) -> Result<Vec<u8>, WordPressOrgError> {
        match self.get(path).await? {
            (200, data) => Ok(data),
            (status, _) => Err(WordPressOrgError::Http(status)),
        }
    }

    /// Plugins, then themes, matching `query` (the directory's own ranking within each).
    pub async fn search_directory(&self, query: &str) -> Result<Vec<DirectoryEntry>, WordPressOrgError> {
        let q = encode(query);
        let plugins = format!(
            "plugins/info/1.2/?action=query_plugins&request%5Bsearch%5D={q}&request%5Bper_page%5D=12{PLUGIN_FIELDS}"
        );
        let themes = format!(
            "themes/info/1.2/?action=query_themes&request%5Bsearch%5D={q}&request%5Bper_page%5D=6{THEME_FIELDS}"
        );
        let (plugins, themes) = tokio::join!(self.json(&plugins), self.json(&themes));
        let mut found = parse_query_plugins(&plugins?)?.0;
        if let Ok(data) = themes {
            found.extend(parse_query_themes(&data).map(|(t, _)| t).unwrap_or_default());
        }
        Ok(found)
    }

    /// Every plugin and theme of a WordPress.org username, sorted by name.
    pub async fn products_by_author(&self, username: &str) -> Result<Vec<DirectoryEntry>, WordPressOrgError> {
        let user = encode(username);
        let mut found = Vec::new();
        let mut page = 1;
        loop {
            let path = format!(
                "plugins/info/1.2/?action=query_plugins&request%5Bauthor%5D={user}&request%5Bper_page%5D=100&request%5Bpage%5D={page}{PLUGIN_FIELDS}"
            );
            let (entries, pages) = parse_query_plugins(&self.json(&path).await?)?;
            found.extend(entries);
            if page >= pages || page >= 5 {
                break;
            }
            page += 1;
        }
        let themes = format!(
            "themes/info/1.2/?action=query_themes&request%5Bauthor%5D={user}&request%5Bper_page%5D=100{THEME_FIELDS}"
        );
        if let Ok(data) = self.json(&themes).await {
            found.extend(parse_query_themes(&data).map(|(t, _)| t).unwrap_or_default());
        }
        found.sort_by_key(|e| e.name.to_lowercase());
        found.dedup_by(|a, b| a.slug == b.slug && a.product_type == b.product_type);
        Ok(found)
    }
}
