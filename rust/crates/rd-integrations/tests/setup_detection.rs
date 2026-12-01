//! Add Product's detected setup: development folder, directory-assets folder, build command and
//! GitHub repository, found on disk without running anything.
#![allow(clippy::unwrap_used)]

use rd_integrations::setup_detection::{
    assets_folder, build_command, development_folder, development_roots, github_repository,
};
use rd_model::ProductType;
use std::fs;
use std::path::Path;

fn write(path: &Path, text: &str) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

#[test]
fn finds_the_development_folder_by_its_header() {
    let home = tempfile::tempdir().unwrap();
    let h = home.path();
    // A folder with the right name but no plugin header doesn't count.
    write(&h.join("dev/tlp-food-menu/notes.txt"), "not a plugin");
    write(
        &h.join("Sites/clients/tlp-food-menu/tlp-food-menu.php"),
        "<?php\n/**\n * Plugin Name: Food Menu\n */",
    );
    let roots = development_roots(h);
    assert_eq!(
        development_folder("tlp-food-menu", ProductType::Plugin, &roots),
        Some(h.join("Sites/clients/tlp-food-menu"))
    );
    assert_eq!(development_folder("missing", ProductType::Plugin, &roots), None);
}

#[test]
fn finds_plugins_and_themes_inside_local_sites() {
    let home = tempfile::tempdir().unwrap();
    let h = home.path();
    write(
        &h.join("Local Sites/shop/app/public/wp-content/plugins/shopbuilder/shopbuilder.php"),
        "<?php /* Plugin Name: ShopBuilder */",
    );
    write(
        &h.join("Local Sites/shop/app/public/wp-content/themes/radius/style.css"),
        "/*\nTheme Name: Radius\n*/",
    );
    let roots = development_roots(h);
    assert!(
        development_folder("shopbuilder", ProductType::Plugin, &roots)
            .unwrap()
            .ends_with("plugins/shopbuilder")
    );
    assert!(
        development_folder("radius", ProductType::Theme, &roots)
            .unwrap()
            .ends_with("themes/radius")
    );
    assert_eq!(
        development_folder("radius", ProductType::Plugin, &roots),
        None,
        "a theme isn't a plugin"
    );
}

#[test]
fn finds_the_directory_assets_folder() {
    let dev = tempfile::tempdir().unwrap();
    let d = dev.path();
    write(&d.join("assets/js/app.js"), "");
    assert_eq!(
        assets_folder(d),
        None,
        "the plugin's own assets are not directory assets"
    );
    write(&d.join(".wordpress-org/banner-772x250.png"), "png");
    assert_eq!(assets_folder(d), Some(d.join(".wordpress-org")));
}

#[test]
fn an_assets_folder_with_directory_images_counts() {
    let dev = tempfile::tempdir().unwrap();
    write(&dev.path().join("assets/icon-256x256.png"), "png");
    assert_eq!(assets_folder(dev.path()), Some(dev.path().join("assets")));
}

#[test]
fn builds_the_build_command_from_the_package_files() {
    let dev = tempfile::tempdir().unwrap();
    let d = dev.path();
    assert_eq!(build_command(d), None);
    write(
        &d.join("package.json"),
        r#"{"scripts":{"dev":"vite","build":"vite build"}}"#,
    );
    assert_eq!(build_command(d).as_deref(), Some("npm run build"));
    write(&d.join("composer.json"), r#"{"require":{"php":">=7.4"}}"#);
    assert_eq!(
        build_command(d).as_deref(),
        Some("composer install --no-dev && npm run build")
    );
    write(&d.join("package.json"), r#"{"scripts":{"dev":"vite"}}"#);
    assert_eq!(
        build_command(d).as_deref(),
        Some("composer install --no-dev"),
        "no build script, no npm step"
    );
}

#[test]
fn reads_the_github_remote_without_running_git() {
    let dev = tempfile::tempdir().unwrap();
    let d = dev.path();
    assert_eq!(github_repository(d), None);
    write(
        &d.join(".git/config"),
        "[core]\n\tbare = false\n[remote \"upstream\"]\n\turl = https://github.com/other/x.git\n[remote \"origin\"]\n\turl = git@github.com:radiustheme/tlp-food-menu.git\n",
    );
    assert_eq!(
        github_repository(d).as_deref(),
        Some("https://github.com/radiustheme/tlp-food-menu")
    );
    write(
        &d.join(".git/config"),
        "[remote \"origin\"]\n\turl = https://gitlab.com/me/x.git\n",
    );
    assert_eq!(github_repository(d), None, "only GitHub");
}

#[test]
fn follows_a_git_file_to_its_folder() {
    let dev = tempfile::tempdir().unwrap();
    let d = dev.path();
    write(
        &d.join("real-git/config"),
        "[remote \"origin\"]\n\turl = https://github.com/radiustheme/team\n",
    );
    write(
        &d.join("plugin/.git"),
        &format!("gitdir: {}\n", d.join("real-git").display()),
    );
    assert_eq!(
        github_repository(&d.join("plugin")).as_deref(),
        Some("https://github.com/radiustheme/team")
    );
}
