//! Rust-only: the released version on the server when it is newer than the saved one, so a
//! release made on another computer shows here. Tests that need `svn`/`svnadmin` skip
//! themselves (print `skipped: …` and pass) when either is missing.

mod common;

use common::{LocalSvnRepository, make_product};
use rd_integrations::repository_layout::{newer_released_version, newer_version};
use rd_model::ProductType;
use rd_records::RepositorySnapshot;
use rd_svn::SvnService;

fn snapshot(current: Option<&str>) -> RepositorySnapshot {
    RepositorySnapshot {
        current_version: current.map(str::to_owned),
        ..Default::default()
    }
}

#[test]
fn only_a_newer_server_version_is_taken() {
    assert_eq!(
        newer_version(Some("6.3.1"), &snapshot(Some("6.3.2"))).as_deref(),
        Some("6.3.2")
    );
    assert_eq!(newer_version(Some("6.3.2"), &snapshot(Some("6.3.2"))), None);
    // Never lower: a release here saves its version after committing, and a check that read
    // the server just before must not undo it.
    assert_eq!(newer_version(Some("6.3.3"), &snapshot(Some("6.3.2"))), None);
    assert_eq!(newer_version(None, &snapshot(Some("1.0.0"))).as_deref(), Some("1.0.0"));
    assert_eq!(newer_version(Some("1.0.0"), &snapshot(None)), None);
}

#[test]
fn a_repository_with_structure_problems_says_nothing() {
    let mut broken = snapshot(Some("2.0.0"));
    broken
        .structure_problems
        .push("Repository has no /tags directory".into());
    assert_eq!(newer_version(Some("1.0.0"), &broken), None);
}

#[tokio::test]
async fn a_plugin_released_elsewhere_is_found() {
    let Some(repo) = LocalSvnRepository::new_or_skip() else {
        return;
    };
    repo.create_plugin("sample-plugin", Some("1.1.0"), "Sample Plugin")
        .unwrap();
    let svn = SvnService::new();
    let mut product = make_product(ProductType::Plugin);
    product.svn_repository_url = format!("{}/sample-plugin", repo.url());

    product.current_version = Some("1.0.0".into());
    assert_eq!(
        newer_released_version(&product, &svn).await.unwrap().as_deref(),
        Some("1.1.0")
    );
    product.current_version = Some("1.1.0".into());
    assert_eq!(newer_released_version(&product, &svn).await.unwrap(), None);
    product.current_version = Some("1.2.0".into());
    assert_eq!(newer_released_version(&product, &svn).await.unwrap(), None);
}

#[tokio::test]
async fn a_theme_released_elsewhere_is_found() {
    let Some(repo) = LocalSvnRepository::new_or_skip() else {
        return;
    };
    repo.create_theme("sample-theme", Some("1.1.0"), "Sample Theme")
        .unwrap();
    let svn = SvnService::new();
    let mut product = make_product(ProductType::Theme);
    product.svn_repository_url = format!("{}/sample-theme", repo.url());
    product.current_version = Some("1.0.0".into());
    assert_eq!(
        newer_released_version(&product, &svn).await.unwrap().as_deref(),
        Some("1.1.0")
    );
}
