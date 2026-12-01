//! New support threads and reviews from the directory's forum feeds, for the Activity tab.
//! Fixtures are the first items of the real classic-editor feeds, fetched on 2026-12-01.
#![allow(clippy::unwrap_used)]

mod common;

use common::http::{MockResponse, MockServer};
use rd_integrations::WordPressOrgService;
use rd_integrations::directory_feed::{FeedItem, FeedKind, parse_feed};
use rd_model::ProductType;

const SUPPORT: &str = include_str!("fixtures/wordpress_org/support_feed_classic_editor.xml");
const REVIEWS: &str = include_str!("fixtures/wordpress_org/reviews_feed_classic_editor.xml");

#[test]
fn parses_support_threads() {
    let items = parse_feed(SUPPORT, FeedKind::Support);
    assert_eq!(items.len(), 2);
    let first = &items[0];
    assert_eq!(first.kind, FeedKind::Support);
    assert_eq!(
        first.title, "Classic Editor 1.7.0 with WordPress 7.1.5:",
        "the [Plugin] prefix is dropped"
    );
    assert_eq!(first.author.as_deref(), Some("seyda66"));
    assert_eq!(
        first.link,
        "https://wordpress.org/support/topic/classic-editor-1-7-0-with-wordpress-7-1-5/"
    );
    assert_eq!(first.stars, None);
    assert_eq!(first.replies, Some(0));
    assert_eq!(first.date, Some(1_796_108_957), "Tue, 01 Dec 2026 07:09:17 +0000");
}

#[test]
fn parses_reviews_with_their_stars() {
    let items = parse_feed(REVIEWS, FeedKind::Review);
    assert_eq!(items.len(), 2);
    assert_eq!(items[1].title, "Much simpler", "the (5 stars) suffix is dropped");
    assert_eq!(items[1].stars, Some(5));
    assert_eq!(items[0].title, "Отлично работает.");
}

#[test]
fn decodes_entities_and_ignores_garbage() {
    let xml = "<rss><channel><item><title>[X] Tom &amp; Jerry&#8217;s &#187; plan</title>\
               <link>https://wordpress.org/support/topic/a/</link></item></channel></rss>";
    let items = parse_feed(xml, FeedKind::Support);
    assert_eq!(items[0].title, "Tom & Jerry\u{2019}s \u{bb} plan");
    assert_eq!(items[0].date, None);
    assert!(parse_feed("<html>not a feed</html>", FeedKind::Review).is_empty());
}

#[tokio::test]
async fn fetches_both_feeds_newest_first() {
    let server = MockServer::start().await;
    server.respond(|request| match request.target.as_str() {
        "/support/plugin/classic-editor/feed/" => MockResponse::new(200).body(SUPPORT),
        "/support/plugin/classic-editor/reviews/feed/" => MockResponse::new(200).body(REVIEWS),
        _ => MockResponse::new(404),
    });
    let service = WordPressOrgService::new().unwrap();
    let items: Vec<FeedItem> = service
        .directory_feed(&server.base_url, "classic-editor", ProductType::Plugin)
        .await
        .unwrap();
    assert_eq!(items.len(), 4);
    assert!(items.windows(2).all(|w| w[0].date >= w[1].date), "newest first");
    assert_eq!(items[0].kind, FeedKind::Support);
}

#[tokio::test]
async fn themes_use_the_theme_forum() {
    let server = MockServer::start().await;
    server.respond(|request| match request.target.as_str() {
        "/support/theme/astra/feed/" => MockResponse::new(200).body(SUPPORT),
        "/support/theme/astra/reviews/feed/" => MockResponse::new(500),
        _ => MockResponse::new(404),
    });
    let service = WordPressOrgService::new().unwrap();
    let items = service
        .directory_feed(&server.base_url, "astra", ProductType::Theme)
        .await
        .unwrap();
    assert_eq!(items.len(), 2, "a failing reviews feed leaves the support threads");
}
