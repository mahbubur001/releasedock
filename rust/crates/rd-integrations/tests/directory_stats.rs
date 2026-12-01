//! WordPress.org directory numbers for the product screen (Rust-only; the Swift app had none).
//! Fixtures are trimmed responses fetched from api.wordpress.org on 2026-12-01.
#![allow(clippy::unwrap_used)]

mod common;

use common::http::{MockResponse, MockServer};
use rd_integrations::directory_stats::{
    DirectoryStats, DownloadDay, DownloadSummary, VersionShare, majors_behind, parse_downloads, parse_info,
    parse_summary, parse_version_share,
};
use rd_integrations::{WordPressOrgError, WordPressOrgService};
use rd_model::ProductType;

const PLUGIN: &str = include_str!("fixtures/wordpress_org/plugin_info_classic_editor.json");
const THEME: &str = include_str!("fixtures/wordpress_org/theme_info_astra.json");
const MISSING: &str = include_str!("fixtures/wordpress_org/plugin_info_missing.json");
const DOWNLOADS: &str = include_str!("fixtures/wordpress_org/downloads_classic_editor.json");
const SUMMARY: &str = include_str!("fixtures/wordpress_org/downloads_summary_classic_editor.json");
const SHARE: &str = include_str!("fixtures/wordpress_org/version_share_classic_editor.json");

#[test]
fn parses_plugin_information() {
    let info = parse_info(PLUGIN.as_bytes()).unwrap().unwrap();
    assert_eq!(info.version.as_deref(), Some("1.7.0"));
    assert_eq!(info.tested.as_deref(), Some("7.0.9"));
    assert_eq!(info.requires.as_deref(), Some("4.9"));
    assert_eq!(info.requires_php.as_deref(), Some("5.2.4"));
    assert_eq!(info.active_installs, Some(8_000_000));
    assert_eq!(info.downloaded, Some(94_699_055));
    assert_eq!(info.rating, Some(98));
    assert_eq!(info.num_ratings, Some(1252));
    assert_eq!(info.ratings, [16, 3, 14, 28, 1191], "one to five stars");
    assert_eq!(info.support_threads, Some(1));
    assert_eq!(info.support_threads_resolved, Some(0));
    assert_eq!(info.stable_tag.as_deref(), Some("1.7.0"));
    assert_eq!(info.last_updated.as_deref(), Some("2026-05-28 1:51am GMT"));
    assert_eq!(
        info.versions,
        ["1.7.0", "1.6.7", "1.6.6"],
        "newest first, without trunk"
    );
    assert!(info.preview_link.as_deref().unwrap().ends_with("?preview=1"));
}

#[test]
fn parses_theme_information() {
    let info = parse_info(THEME.as_bytes()).unwrap().unwrap();
    assert_eq!(info.version.as_deref(), Some("4.14.3"));
    assert_eq!(info.tested, None, "themes have no Tested up to");
    assert_eq!(info.support_threads, None);
    assert_eq!(info.active_installs, Some(1_000_000));
    assert_eq!(info.ratings, [104, 18, 28, 90, 6323]);
    assert_eq!(info.versions.len(), 4);
}

#[test]
fn a_missing_product_is_none_and_garbage_is_an_error() {
    assert_eq!(parse_info(MISSING.as_bytes()).unwrap(), None);
    assert!(matches!(parse_info(b"<html>"), Err(WordPressOrgError::Decoding(_))));
}

#[test]
fn products_without_ratings_parse() {
    // PHP encodes an empty map as `[]`.
    let json = r#"{"name":"New","slug":"new","version":"1.0","ratings":[],"versions":[],"rating":0,"num_ratings":0}"#;
    let info = parse_info(json.as_bytes()).unwrap().unwrap();
    assert_eq!(info.ratings, [0; 5]);
    assert!(info.versions.is_empty());
}

#[test]
fn parses_downloads_oldest_first() {
    let days = parse_downloads(DOWNLOADS.as_bytes()).unwrap();
    assert_eq!(days.len(), 4);
    assert_eq!(
        days[0],
        DownloadDay {
            date: "2026-11-27".into(),
            count: 18_081
        }
    );
    assert_eq!(days[3].count, 21_738);
    assert!(parse_downloads(b"[]").unwrap().is_empty());
}

#[test]
fn parses_download_summary() {
    assert_eq!(
        parse_summary(SUMMARY.as_bytes()).unwrap(),
        DownloadSummary {
            today: 6942,
            yesterday: 21_738,
            last_week: 136_696,
            all_time: 94_722_448
        }
    );
}

#[test]
#[allow(clippy::approx_constant)] // 3.14 is WordPress.org's real "other" share, not π.
fn parses_version_share_newest_first_with_other_last() {
    assert_eq!(
        parse_version_share(SHARE.as_bytes()).unwrap(),
        [
            VersionShare {
                version: "1.7".into(),
                percent: 57.05
            },
            VersionShare {
                version: "1.6".into(),
                percent: 39.81
            },
            VersionShare {
                version: "other".into(),
                percent: 3.14
            },
        ]
    );
}

#[test]
fn counts_major_releases_behind() {
    // WordPress branches run x.0 … x.9, then (x+1).0.
    assert_eq!(majors_behind("7.1", "7.1.5"), Some(0));
    assert_eq!(majors_behind("7.0.9", "7.1.5"), Some(1));
    assert_eq!(majors_behind("6.9", "7.1.5"), Some(2));
    assert_eq!(
        majors_behind("6.8", "7.1.5"),
        Some(3),
        "the directory's public warning shows from here"
    );
    assert_eq!(majors_behind("7.2", "7.1.5"), Some(0), "ahead counts as current");
    assert_eq!(majors_behind("soon", "7.1"), None);
}

#[tokio::test]
async fn fetches_everything_for_a_plugin() {
    let server = MockServer::start().await;
    server.respond(|request| {
        let path = request.target.as_str();
        if path.starts_with("/plugins/info/1.2/") {
            assert!(path.contains("request%5Bslug%5D=classic-editor"), "{path}");
            assert!(path.contains("request%5Bfields%5D%5Bdownloaded%5D=1"), "{path}");
            MockResponse::new(200).body(PLUGIN)
        } else if path.starts_with("/stats/plugin/1.0/downloads.php") && path.contains("historical_summary=1") {
            MockResponse::new(200).body(SUMMARY)
        } else if path.starts_with("/stats/plugin/1.0/downloads.php") {
            assert!(path.contains("limit=90"), "{path}");
            MockResponse::new(200).body(DOWNLOADS)
        } else if path.starts_with("/stats/plugin/1.0/classic-editor") {
            MockResponse::new(200).body(SHARE)
        } else if path.starts_with("/core/version-check/1.7/") {
            MockResponse::new(200).body(r#"{"offers":[{"current":"7.1.5"}]}"#)
        } else {
            MockResponse::new(404).body("{}")
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let stats: DirectoryStats = service
        .directory_stats("classic-editor", ProductType::Plugin, 90)
        .await
        .unwrap();
    assert_eq!(stats.info.unwrap().active_installs, Some(8_000_000));
    assert_eq!(stats.downloads.len(), 4);
    assert_eq!(stats.summary.unwrap().all_time, 94_722_448);
    assert_eq!(stats.version_share.len(), 3);
    assert_eq!(stats.current_wordpress.as_deref(), Some("7.1.5"));
}

#[tokio::test]
async fn a_theme_skips_the_plugin_only_endpoints() {
    let server = MockServer::start().await;
    server.respond(|request| {
        let path = request.target.as_str();
        assert!(!path.starts_with("/stats/plugin/"), "themes use stats/themes: {path}");
        if path.starts_with("/themes/info/1.2/") {
            MockResponse::new(200).body(THEME)
        } else if path.starts_with("/stats/themes/1.0/downloads.php") {
            MockResponse::new(200).body(DOWNLOADS)
        } else {
            MockResponse::new(404).body("{}")
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let stats = service.directory_stats("astra", ProductType::Theme, 30).await.unwrap();
    assert_eq!(stats.info.unwrap().version.as_deref(), Some("4.14.3"));
    assert!(stats.version_share.is_empty());
    assert_eq!(stats.downloads.len(), 4);
}

#[tokio::test]
async fn a_failing_info_request_is_an_error_but_missing_stats_are_not() {
    let server = MockServer::start().await;
    server.respond(|request| {
        if request.target.starts_with("/plugins/info/") {
            MockResponse::new(200).body(PLUGIN)
        } else {
            MockResponse::new(500).body("oops")
        }
    });
    let service = WordPressOrgService::with_base_url(server.base_url.clone()).unwrap();
    let stats = service
        .directory_stats("classic-editor", ProductType::Plugin, 90)
        .await
        .unwrap();
    assert!(stats.info.is_some());
    assert!(stats.downloads.is_empty() && stats.summary.is_none() && stats.version_share.is_empty());

    let down = MockServer::start().await;
    down.respond(|_| MockResponse::new(503).body("busy"));
    let service = WordPressOrgService::with_base_url(down.base_url.clone()).unwrap();
    assert!(matches!(
        service.directory_stats("classic-editor", ProductType::Plugin, 90).await,
        Err(WordPressOrgError::Http(503))
    ));
}
