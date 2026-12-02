//! Finding products in the WordPress.org directory for Add Product: by name or slug, and every
//! product of an author. Fixtures are trimmed responses from api.wordpress.org, 2026-12-01.
#![allow(clippy::unwrap_used)]

mod common;

use common::http::{MockResponse, MockServer};
use rd_integrations::WordPressOrgService;
use rd_integrations::directory_search::{DirectoryEntry, parse_query_plugins, parse_query_themes};
use rd_model::ProductType;

const AUTHOR: &str = include_str!("fixtures/wordpress_org/query_plugins_author_techlabpro1.json");
const SEARCH: &str = include_str!("fixtures/wordpress_org/query_plugins_search_food_menu.json");
const THEMES: &str = include_str!("fixtures/wordpress_org/query_themes_search_astra.json");

#[test]
fn parses_plugins_with_decoded_names_and_the_best_icon() {
    let (entries, pages) = parse_query_plugins(AUTHOR.as_bytes()).unwrap();
    assert_eq!(pages, 1);
    assert_eq!(entries.len(), 4);
    let food = entries.iter().find(|e| e.slug == "tlp-food-menu").unwrap();
    assert!(food.name.starts_with("Food Menu \u{2013} Restaurant"), "{}", food.name);
    assert_eq!(food.product_type, ProductType::Plugin);
    assert_eq!(food.active_installs, Some(2000));
    assert!(
        food.icon.as_deref().unwrap().contains("icon-256x256")
            || food.icon.as_deref().unwrap().contains("icon-128x128")
    );
    let logo = entries.iter().find(|e| e.slug == "rt-wp-logo-slider").unwrap();
    assert!(
        logo.icon.as_deref().unwrap().contains("icon-128x128"),
        "falls back to 1x"
    );
}

#[test]
fn parses_themes_with_their_screenshot() {
    let (entries, _) = parse_query_themes(THEMES.as_bytes()).unwrap();
    let astra = &entries[0];
    assert_eq!((astra.slug.as_str(), astra.product_type), ("astra", ProductType::Theme));
    assert_eq!(astra.active_installs, Some(1_000_000));
    assert!(
        astra.icon.as_deref().unwrap().starts_with("https://ts.w.org/"),
        "protocol-relative URLs get https"
    );
}

#[test]
fn garbage_is_an_error() {
    assert!(parse_query_plugins(b"<html>").is_err());
    assert!(parse_query_themes(b"{}").unwrap().0.is_empty());
}

#[tokio::test]
async fn searches_plugins_and_themes_together() {
    let server = MockServer::start().await;
    server.respond(|request| {
        let target = request.target.as_str();
        if target.starts_with("/plugins/info/1.2/") {
            assert!(
                target.contains("action=query_plugins") && target.contains("request%5Bsearch%5D=food%20menu"),
                "{target}"
            );
            MockResponse::new(200).body(SEARCH)
        } else if target.starts_with("/themes/info/1.2/") {
            MockResponse::new(200).body(r#"{"info":{"page":1,"pages":0,"results":0},"themes":[]}"#)
        } else {
            MockResponse::new(404)
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let found: Vec<DirectoryEntry> = service.search_directory("food menu").await.unwrap();
    assert_eq!(
        found.iter().map(|e| e.slug.as_str()).collect::<Vec<_>>(),
        ["tlp-food-menu", "food-and-drink-menu"]
    );
}

#[tokio::test]
async fn lists_every_product_of_an_author() {
    let server = MockServer::start().await;
    server.respond(|request| {
        let target = request.target.as_str();
        if target.starts_with("/plugins/info/1.2/") {
            assert!(target.contains("request%5Bauthor%5D=techlabpro1"), "{target}");
            MockResponse::new(200).body(AUTHOR)
        } else {
            MockResponse::new(200).body(r#"{"info":{"page":1,"pages":0,"results":0},"themes":[]}"#)
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let mine = service.products_by_author("techlabpro1").await.unwrap();
    assert_eq!(mine.len(), 4);
    assert!(
        mine.windows(2)
            .all(|w| w[0].name.to_lowercase() <= w[1].name.to_lowercase()),
        "sorted by name"
    );
}

#[tokio::test]
async fn an_unreachable_directory_is_an_error() {
    let server = MockServer::start().await;
    server.respond(|_| MockResponse::new(503));
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    assert!(service.search_directory("x").await.is_err());
}

/// WordPress.org search leaves out plugins not tested with the last three major WordPress
/// releases; a slug is also looked up directly, and an exact match comes first.
#[tokio::test]
async fn a_slug_finds_a_product_that_search_leaves_out() {
    let server = MockServer::start().await;
    server.respond(|request| {
        let target = request.target.as_str();
        if target.contains("action=plugin_information") {
            assert!(target.contains("request%5Bslug%5D=advanced-news-ticker"), "{target}");
            MockResponse::new(200).body(
                r#"{"name":"News Ticker for Elementor","slug":"advanced-news-ticker","version":"1.0.4","active_installs":30,
                "icons":{"1x":"https://ps.w.org/advanced-news-ticker/assets/icon-128x128.png","2x":"https://ps.w.org/advanced-news-ticker/assets/icon-256x256.png"}}"#,
            )
        } else if target.contains("action=theme_information") {
            MockResponse::new(404).body(r#"{"error":"Theme not found"}"#)
        } else if target.contains("action=query_plugins") {
            MockResponse::new(200).body(SEARCH)
        } else {
            MockResponse::new(200).body(r#"{"info":{"page":1,"pages":0,"results":0},"themes":[]}"#)
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let found = service.search_directory(" Advanced-News-Ticker ").await.unwrap();
    assert_eq!(
        found[0],
        DirectoryEntry {
            slug: "advanced-news-ticker".into(),
            name: "News Ticker for Elementor".into(),
            product_type: ProductType::Plugin,
            version: Some("1.0.4".into()),
            active_installs: Some(30),
            icon: Some("https://ps.w.org/advanced-news-ticker/assets/icon-256x256.png".into()),
        }
    );
    assert_eq!(
        found.iter().map(|e| e.slug.as_str()).collect::<Vec<_>>(),
        ["advanced-news-ticker", "tlp-food-menu", "food-and-drink-menu"],
        "the search results follow"
    );
}

#[tokio::test]
async fn an_exact_match_is_listed_once_and_names_are_not_looked_up() {
    let server = MockServer::start().await;
    let lookups = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counted = lookups.clone();
    server.respond(move |request| {
        let target = request.target.as_str();
        if target.contains("_information") {
            counted.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            return if target.contains("plugin_information") {
                MockResponse::new(200).body(r#"{"name":"Food Menu","slug":"tlp-food-menu","version":"5.0"}"#)
            } else {
                MockResponse::new(404)
            };
        }
        if target.contains("action=query_plugins") {
            MockResponse::new(200).body(SEARCH)
        } else {
            MockResponse::new(200).body(r#"{"info":{"page":1,"pages":0,"results":0},"themes":[]}"#)
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let found = service.search_directory("tlp-food-menu").await.unwrap();
    assert_eq!(
        found.iter().map(|e| e.slug.as_str()).collect::<Vec<_>>(),
        ["tlp-food-menu", "food-and-drink-menu"]
    );
    assert_eq!(lookups.load(std::sync::atomic::Ordering::SeqCst), 2, "plugin and theme");

    service.search_directory("food menu").await.unwrap();
    assert_eq!(
        lookups.load(std::sync::atomic::Ordering::SeqCst),
        2,
        "a name with a space is not a slug"
    );
}
