//! Commands behind the Add Product and Edit Product sheet (`design-preview/product-sheet.html`),
//! ported from the Swift app's `AddProductModel` and `ProductEditorModel`. Messages are copied
//! from Swift; validation and saving go through `ProductService` in `rd-store`.

use crate::state::AppState;
use rd_integrations::{RepositoryDescription, RepositorySetupService};
use rd_keychain::{Keychain, KeychainItem};
use rd_model::{Id, Product, ProductType, ValidationCheckId};
use rd_store::{ProductRepository, ProductService, ProductServicing, ProductValidationIssue};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::State;

type CommandResult<T> = Result<T, String>;

fn service(state: &AppState) -> CommandResult<ProductService> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let paths = state
        .paths
        .clone()
        .ok_or("ReleaseDock could not find its data folder.")?;
    Ok(ProductService::new(store.clone(), paths))
}

fn products_folder(state: &AppState) -> String {
    state
        .paths
        .as_ref()
        .map(|p| p.products().to_string_lossy().into_owned())
        .unwrap_or_default()
}

// MARK: Editor

/// The editor's state: the product plus the fields Swift keeps as text until saving.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductDraft {
    pub product: Product,
    pub is_new: bool,
    #[serde(rename = "svnURLText")]
    pub svn_url_text: String,
    pub github_text: String,
    pub exclude_patterns_text: String,
    #[serde(default)]
    pub detection_message: Option<String>,
}

impl ProductDraft {
    /// Swift `ProductEditorModel.init`.
    pub fn new(product: Option<Product>) -> Self {
        let is_new = product.is_none();
        let product = product
            .unwrap_or_else(|| Product::new("", "", ProductType::Plugin, "https://plugins.svn.wordpress.org/", ""));
        Self {
            svn_url_text: if is_new {
                String::new()
            } else {
                product.svn_repository_url.clone()
            },
            github_text: product.github_repository_url.clone().unwrap_or_default(),
            exclude_patterns_text: product.validation.exclude_patterns.join("\n"),
            product,
            is_new,
            detection_message: None,
        }
    }

    /// Swift `fillDefaults()`: for new products, derives the WordPress.org URL and the default
    /// working copy from the slug, without overwriting values the user customised.
    pub fn fill_defaults(&mut self, products_folder: &str, default_working_copy: impl Fn(&str, ProductType) -> String) {
        if !self.is_new || self.product.slug.is_empty() {
            return;
        }
        let host = url_host(&self.svn_url_text).unwrap_or_default();
        if self.svn_url_text.is_empty() || host.ends_with(".svn.wordpress.org") {
            self.svn_url_text = self.product.product_type.default_repository_url(&self.product.slug);
        }
        let working_copy = &self.product.working_copy_path;
        if working_copy.is_empty() || (!products_folder.is_empty() && working_copy.starts_with(products_folder)) {
            self.product.working_copy_path = default_working_copy(&self.product.slug, self.product.product_type);
        }
        if self.product.expected_header_name.is_empty() {
            self.product.expected_header_name = self.product.name.clone();
        }
    }

    /// Swift `save()` before validation: turns the text fields into product values and clears
    /// empty optionals. Fails with Swift's message when the SVN URL has no scheme.
    pub fn prepared(&self) -> Result<Product, ProductValidationIssue> {
        use rd_store::ProductField;
        let url = self.svn_url_text.trim();
        if !has_scheme(url) {
            return Err(ProductValidationIssue::new(
                ProductField::SvnUrl,
                "Enter a valid SVN URL.",
                true,
            ));
        }
        let mut product = self.product.clone();
        product.svn_repository_url = url.to_owned();
        let github = self.github_text.trim();
        product.github_repository_url = match github {
            "" => None,
            g if g.contains("://") => Some(g.to_owned()),
            g => Some(format!("https://github.com/{g}")),
        };
        product.validation.exclude_patterns = self
            .exclude_patterns_text
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(str::to_owned)
            .collect();
        product.build_command = product.effective_build_command().map(str::to_owned);
        for field in [
            &mut product.local_development_path,
            &mut product.assets_path,
            &mut product.main_plugin_file,
            &mut product.svn_username,
        ] {
            if field.as_deref() == Some("") {
                *field = None;
            }
        }
        if product.product_type == ProductType::Theme {
            product.assets_path = None;
            product.main_plugin_file = None;
        }
        if product.expected_header_name.is_empty() {
            product.expected_header_name = product.name.clone();
        }
        Ok(product)
    }
}

/// True when `url` starts with a URL scheme (`https:`, `file:`…), as Swift's `URL.scheme`.
fn has_scheme(url: &str) -> bool {
    let Some((scheme, _)) = url.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic())
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
}

fn url_host(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next()?;
    let host = host.rsplit_once('@').map_or(host, |(_, h)| h);
    Some(host.split(':').next()?.to_owned()).filter(|h| !h.is_empty())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    field: &'static str,
    message: String,
    is_error: bool,
}

impl From<&ProductValidationIssue> for Issue {
    fn from(issue: &ProductValidationIssue) -> Self {
        Self {
            field: issue.field.raw_value(),
            message: issue.message.clone(),
            is_error: issue.is_error,
        }
    }
}

#[tauri::command]
pub fn product_draft(state: State<'_, AppState>, product_id: Option<String>) -> CommandResult<ProductDraft> {
    let Some(product_id) = product_id else {
        return Ok(ProductDraft::new(None));
    };
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let product = store
        .product(id)
        .map_err(|e| e.to_string())?
        .ok_or("The product no longer exists.")?;
    Ok(ProductDraft::new(Some(product)))
}

/// Re-applies the defaults after the slug or type changed (Swift's `onChange` handlers).
#[tauri::command]
pub fn fill_product_defaults(state: State<'_, AppState>, mut draft: ProductDraft) -> CommandResult<ProductDraft> {
    let service = service(&state)?;
    draft.fill_defaults(&products_folder(&state), |slug, kind| {
        service.default_working_copy_path(slug, kind)
    });
    Ok(draft)
}

/// Swift `detect(from:)`: fills identity fields from a development folder's headers.
#[tauri::command]
pub fn detect_product(
    state: State<'_, AppState>,
    mut draft: ProductDraft,
    folder: String,
) -> CommandResult<ProductDraft> {
    let service = service(&state)?;
    draft.product.local_development_path = Some(folder.clone());
    match service.suggestion(Path::new(&folder)) {
        Ok(suggestion) => {
            let product = &mut draft.product;
            product.product_type = suggestion.product_type;
            if product.name.is_empty() {
                product.name = suggestion.name.clone();
            }
            product.expected_header_name = suggestion.name.clone();
            if product.slug.is_empty() {
                product.slug = suggestion.slug.clone();
            }
            if suggestion.product_type == ProductType::Plugin
                && let Some(main) = suggestion.main_file.filter(|m| *m != format!("{}.php", product.slug))
            {
                product.main_plugin_file = Some(main);
            }
            draft.fill_defaults(&products_folder(&state), |slug, kind| {
                service.default_working_copy_path(slug, kind)
            });
            draft.detection_message = Some(format!(
                "Detected {} “{}” version {}.",
                suggestion.product_type.display_name().to_lowercase(),
                suggestion.name,
                suggestion.version.as_deref().unwrap_or("unknown")
            ));
        }
        Err(error) => draft.detection_message = Some(error.to_string()),
    }
    Ok(draft)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOutcome {
    saved: bool,
    issues: Vec<Issue>,
}

/// Swift `save()`: validates, saves, and stores the SVN password when one was entered.
#[tauri::command]
pub fn save_product(state: State<'_, AppState>, draft: ProductDraft, password: String) -> CommandResult<SaveOutcome> {
    let service = service(&state)?;
    let product = match draft.prepared() {
        Ok(product) => product,
        Err(issue) => {
            return Ok(SaveOutcome {
                saved: false,
                issues: vec![Issue::from(&issue)],
            });
        }
    };
    let issues = service.validate(&product);
    if issues.iter().any(|i| i.is_error) {
        return Ok(SaveOutcome {
            saved: false,
            issues: issues.iter().map(Issue::from).collect(),
        });
    }
    let saved = service
        .save(&product)
        .map_err(|e| e.to_string())
        .and_then(|()| match &product.svn_username {
            Some(username) if !password.is_empty() => store_credentials(&state, &product, username, &password),
            _ => Ok(()),
        });
    Ok(match saved {
        Ok(()) => SaveOutcome {
            saved: true,
            issues: Vec::new(),
        },
        Err(message) => SaveOutcome {
            saved: false,
            issues: vec![Issue {
                field: "name",
                message,
                is_error: true,
            }],
        },
    })
}

/// Swift `AppModel.storeCredentials`: the password goes to the keychain under the repository
/// host; a previous username's password is removed.
fn store_credentials(state: &AppState, product: &Product, username: &str, password: &str) -> CommandResult<()> {
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let host = url_host(&product.svn_repository_url).ok_or("The product's SVN URL has no host.")?;
    let mut stored = store
        .product(product.id)
        .map_err(|e| e.to_string())?
        .unwrap_or_else(|| product.clone());
    if let Some(previous) = stored.svn_username.as_deref().filter(|p| *p != username) {
        let all = store.all_products().map_err(|e| e.to_string())?;
        if sharing_password(&all, product.id, &host, previous).is_empty() {
            let _ = state.keychain.delete_password(&KeychainItem::svn(&host, previous));
        }
    }
    state
        .keychain
        .set_password(password, &KeychainItem::svn(&host, username))
        .map_err(|e| e.to_string())?;
    stored.svn_username = Some(username.to_owned());
    store.save_product(&stored).map_err(|e| e.to_string())
}

#[derive(Serialize)]
pub struct CheckOption {
    id: ValidationCheckId,
    title: &'static str,
}

/// The optional checks a product can turn off, in Swift's order.
#[tauri::command]
pub fn optional_checks() -> Vec<CheckOption> {
    ValidationCheckId::ALL
        .into_iter()
        .filter(|c| !c.is_required())
        .map(|id| CheckOption { id, title: id.title() })
        .collect()
}

// MARK: Add from a repository

/// `RepositoryDescription` for the UI.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    url: String,
    slug: String,
    #[serde(rename = "type")]
    product_type: Option<ProductType>,
    product_name: Option<String>,
    current_version: Option<String>,
    versions: Vec<String>,
    revision: Option<i64>,
    notes: Vec<String>,
}

impl From<RepositoryDescription> for Repository {
    fn from(d: RepositoryDescription) -> Self {
        Self {
            url: d.url,
            slug: d.slug,
            product_type: d.product_type,
            product_name: d.product_name,
            current_version: d.current_version,
            versions: d.versions,
            revision: d.revision,
            notes: d.notes,
        }
    }
}

impl From<Repository> for RepositoryDescription {
    fn from(r: Repository) -> Self {
        let mut d = RepositoryDescription::new(r.url, r.slug, r.product_type);
        d.product_name = r.product_name;
        d.current_version = r.current_version;
        d.versions = r.versions;
        d.revision = r.revision;
        d.notes = r.notes;
        d
    }
}

fn setup(state: &AppState) -> RepositorySetupService {
    RepositorySetupService::new(state.svn.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundRepository {
    repository: Repository,
    /// The default working copy folder for the detected slug and type.
    destination: String,
}

/// Swift `findRepository()`.
#[tauri::command]
pub async fn find_repository(
    state: State<'_, AppState>,
    input: String,
    product_type: ProductType,
) -> CommandResult<FoundRepository> {
    let url = RepositorySetupService::repository_url(&input, product_type).map_err(|e| e.to_string())?;
    let description = setup(&state)
        .describe_remote(&url, Some(product_type))
        .await
        .map_err(|e| e.to_string())?;
    let destination =
        service(&state)?.default_working_copy_path(&description.slug, description.product_type.unwrap_or(product_type));
    Ok(FoundRepository {
        repository: description.into(),
        destination,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingCopy {
    path: String,
    repository: Repository,
    revision: i64,
    local_changes: Vec<String>,
}

/// Swift `useExisting(_:)`, first part: reads the checkout from disk only (no network).
#[tauri::command]
pub async fn read_working_copy(state: State<'_, AppState>, path: String) -> CommandResult<WorkingCopy> {
    let description = setup(&state)
        .describe_working_copy_locally(Path::new(&path))
        .await
        .map_err(|e| e.to_string())?;
    Ok(WorkingCopy {
        path: description.path.to_string_lossy().into_owned(),
        repository: description.repository.into(),
        revision: description.revision,
        local_changes: description.local_changes,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerCheck {
    repository: Repository,
    status: String,
    up_to_date: bool,
}

/// Swift `refreshFromServer(_:)`: the released version and name from the server, merged into
/// the local description. A server that can't be reached is not an error.
#[tauri::command]
pub async fn check_working_copy_server(
    state: State<'_, AppState>,
    repository: Repository,
    revision: i64,
) -> CommandResult<ServerCheck> {
    let local: RepositoryDescription = repository.clone().into();
    Ok(
        match setup(&state).describe_remote(&local.url, local.product_type).await {
            Ok(remote) => {
                let server_revision = remote.revision;
                let merged = RepositorySetupService::merge(&local, remote);
                match server_revision.filter(|r| *r > revision) {
                    Some(newer) => ServerCheck {
                        repository: merged.into(),
                        status: format!(
                            "The server has newer changes (r{newer}); ReleaseDock updates the working copy before each release."
                        ),
                        up_to_date: false,
                    },
                    None => ServerCheck {
                        repository: merged.into(),
                        status: "Up to date with the server.".into(),
                        up_to_date: true,
                    },
                }
            }
            Err(error) => ServerCheck {
                repository,
                status: format!("Server not reachable; using details from the local copy. ({error})"),
                up_to_date: false,
            },
        },
    )
}

#[derive(Deserialize)]
// `rename_all` renames only the variants; `rename_all_fields` is what makes `productType` match.
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum AddSource {
    /// Check out into `destination` first.
    Checkout {
        repository: Repository,
        product_type: ProductType,
        destination: String,
    },
    /// Use the checkout at `path` as it is.
    Existing {
        repository: Repository,
        product_type: ProductType,
        path: String,
    },
}

/// Swift `add()`: checks out if needed, detects everything from the checkout, saves the
/// product and stores the credentials. Returns the new product's id.
#[tauri::command]
pub async fn add_product(
    state: State<'_, AppState>,
    source: AddSource,
    username: String,
    password: String,
) -> CommandResult<String> {
    let setup = setup(&state);
    let (description, product_type, working_copy): (RepositoryDescription, ProductType, PathBuf) = match source {
        AddSource::Checkout {
            repository,
            product_type,
            destination,
        } => {
            let description: RepositoryDescription = repository.into();
            let product_type = description.product_type.unwrap_or(product_type);
            let destination = PathBuf::from(destination);
            setup
                .checkout(&description, product_type, &destination)
                .await
                .map_err(|e| e.to_string())?;
            (description, product_type, destination)
        }
        AddSource::Existing {
            repository,
            product_type,
            path,
        } => {
            let description: RepositoryDescription = repository.into();
            let product_type = description.product_type.unwrap_or(product_type);
            // A checkout over plain http from WordPress.org moves to https with the product.
            rd_pipeline::working_copy::secure_working_copy(Path::new(&path), &description.url, state.svn.as_ref())
                .await
                .map_err(|e| e.to_string())?;
            (description, product_type, PathBuf::from(path))
        }
    };
    let mut product = setup.make_product(&description, product_type, &working_copy);
    let user = username.trim();
    if !user.is_empty() {
        product.svn_username = Some(user.to_owned());
    }
    service(&state)?.save(&product).map_err(|e| e.to_string())?;
    if !user.is_empty() && !password.is_empty() {
        store_credentials(&state, &product, user, &password)?;
    }
    Ok(product.id.to_string())
}

/// Debug builds only: `RELEASEDOCK_UI_TEST_SHEET` opens the product sheet at launch:
/// `add`, `checkout`, `manual`, `existing|<path>` or `edit|<product id>`. Used to check the UI.
#[derive(Serialize)]
pub struct UiTestSheet {
    screen: String,
    argument: Option<String>,
}

#[tauri::command]
pub fn ui_test_sheet() -> Option<UiTestSheet> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let spec = std::env::var("RELEASEDOCK_UI_TEST_SHEET").ok()?;
    let (screen, argument) = match spec.split_once('|') {
        Some((screen, argument)) => (screen.to_owned(), Some(argument.to_owned())),
        None => (spec, None),
    };
    Some(UiTestSheet { screen, argument })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_password_is_shared_by_products_with_the_same_server_and_username() {
        let product = |name: &str, url: &str, user: Option<&str>| {
            let mut p = draft(name).product;
            p.id = Id::new();
            p.name = name.into();
            p.svn_repository_url = url.into();
            p.svn_username = user.map(Into::into);
            p
        };
        let me = product("Classified Listing", "https://plugins.svn.wordpress.org/classified-listing", Some("radius"));
        let all = vec![
            me.clone(),
            product("Booking", "https://plugins.svn.wordpress.org/booking", Some("radius")),
            product("Theme", "https://themes.svn.wordpress.org/theme", Some("radius")),
            product("Other", "https://plugins.svn.wordpress.org/other", Some("someone")),
            product("None", "https://plugins.svn.wordpress.org/none", None),
        ];
        assert_eq!(sharing_password(&all, me.id, "plugins.svn.wordpress.org", "radius"), vec!["Booking"]);
        assert!(sharing_password(&all[..1], me.id, "plugins.svn.wordpress.org", "radius").is_empty());
    }

    /// The exact shape `productsApi.add` sends (desktop/src/api.ts `AddSource`).
    #[test]
    fn add_source_reads_the_ui_payload() {
        let repository = r#"{"url":"https://plugins.svn.wordpress.org/x","slug":"x","type":"plugin","productName":null,
            "currentVersion":"1.0","versions":[],"revision":3,"notes":[]}"#;
        let existing = format!(r#"{{"kind":"existing","repository":{repository},"productType":"plugin","path":"/tmp/wc"}}"#);
        assert!(matches!(serde_json::from_str::<AddSource>(&existing), Ok(AddSource::Existing { .. })));
        let checkout = format!(r#"{{"kind":"checkout","repository":{repository},"productType":"theme","destination":"/tmp/wc"}}"#);
        assert!(matches!(serde_json::from_str::<AddSource>(&checkout), Ok(AddSource::Checkout { .. })));
    }

    fn draft(slug: &str) -> ProductDraft {
        let mut d = ProductDraft::new(None);
        d.product.name = "Sample".into();
        d.product.slug = slug.into();
        d
    }

    fn default_wc(slug: &str, kind: ProductType) -> String {
        format!(
            "/data/Products/{}/{slug}",
            if kind == ProductType::Plugin {
                "plugins"
            } else {
                "themes"
            }
        )
    }

    #[test]
    fn new_draft_matches_swift_init() {
        let d = ProductDraft::new(None);
        assert!(d.is_new);
        assert_eq!(d.svn_url_text, "");
        assert_eq!(d.product.product_type, ProductType::Plugin);
    }

    #[test]
    fn defaults_follow_the_slug_until_customised() {
        let mut d = draft("my-plugin");
        d.fill_defaults("/data/Products", default_wc);
        assert_eq!(d.svn_url_text, "https://plugins.svn.wordpress.org/my-plugin");
        assert_eq!(d.product.working_copy_path, "/data/Products/plugins/my-plugin");
        assert_eq!(d.product.expected_header_name, "Sample");

        d.product.slug = "renamed".into();
        d.fill_defaults("/data/Products", default_wc);
        assert_eq!(d.svn_url_text, "https://plugins.svn.wordpress.org/renamed");
        assert_eq!(d.product.working_copy_path, "/data/Products/plugins/renamed");

        d.svn_url_text = "https://svn.example.com/repo".into();
        d.product.working_copy_path = "/Users/me/svn/custom".into();
        d.product.slug = "again".into();
        d.fill_defaults("/data/Products", default_wc);
        assert_eq!(d.svn_url_text, "https://svn.example.com/repo");
        assert_eq!(d.product.working_copy_path, "/Users/me/svn/custom");
    }

    #[test]
    fn defaults_leave_existing_products_alone() {
        let mut d = ProductDraft::new(Some(Product::new(
            "A",
            "a",
            ProductType::Plugin,
            "https://x.org/a",
            "/wc",
        )));
        d.product.slug = "b".into();
        d.fill_defaults("/data/Products", default_wc);
        assert_eq!(d.svn_url_text, "https://x.org/a");
        assert_eq!(d.product.working_copy_path, "/wc");
    }

    #[test]
    fn prepared_needs_a_url_with_a_scheme() {
        let mut d = draft("a");
        d.svn_url_text = "plugins.svn.wordpress.org/a".into();
        assert_eq!(
            d.prepared().map_err(|i| i.message),
            Err("Enter a valid SVN URL.".into())
        );
        d.svn_url_text = "  https://plugins.svn.wordpress.org/a ".into();
        assert_eq!(
            d.prepared().expect("valid").svn_repository_url,
            "https://plugins.svn.wordpress.org/a"
        );
    }

    #[test]
    fn prepared_turns_text_fields_into_values_like_swift() {
        let mut d = draft("a");
        d.svn_url_text = "https://plugins.svn.wordpress.org/a".into();
        d.github_text = " owner/repo ".into();
        d.exclude_patterns_text = " node_modules \n\n*.map\n".into();
        d.product.build_command = Some("   ".into());
        d.product.svn_username = Some(String::new());
        d.product.assets_path = Some(String::new());
        d.product.expected_header_name = String::new();
        let p = d.prepared().expect("valid");
        assert_eq!(
            p.github_repository_url.as_deref(),
            Some("https://github.com/owner/repo")
        );
        assert_eq!(p.validation.exclude_patterns, vec!["node_modules", "*.map"]);
        assert_eq!(p.build_command, None);
        assert_eq!(p.svn_username, None);
        assert_eq!(p.assets_path, None);
        assert_eq!(p.expected_header_name, "Sample");

        d.github_text = "https://github.com/o/r".into();
        assert_eq!(
            d.prepared().expect("valid").github_repository_url.as_deref(),
            Some("https://github.com/o/r")
        );
    }

    #[test]
    fn themes_drop_plugin_only_fields() {
        let mut d = draft("t");
        d.svn_url_text = "https://themes.svn.wordpress.org/t".into();
        d.product.product_type = ProductType::Theme;
        d.product.assets_path = Some("/assets".into());
        d.product.main_plugin_file = Some("t.php".into());
        let p = d.prepared().expect("valid");
        assert_eq!(p.assets_path, None);
        assert_eq!(p.main_plugin_file, None);
    }

    #[test]
    fn scheme_detection() {
        assert!(has_scheme("https://x"));
        assert!(has_scheme("file:///tmp/repo"));
        assert!(has_scheme("svn+ssh://host/repo"));
        assert!(!has_scheme("owner/name"));
        assert!(!has_scheme(""));
        assert!(!has_scheme("1abc://x"));
    }

    #[test]
    fn draft_json_round_trips_with_swift_field_names() {
        let d = draft("a");
        let value = serde_json::to_value(&d).expect("encodes");
        assert!(value.get("svnURLText").is_some());
        assert!(value["product"].get("svnRepositoryURL").is_some());
        let back: ProductDraft = serde_json::from_value(value).expect("decodes");
        assert_eq!(back.product, d.product);
    }

    #[test]
    fn optional_checks_are_swifts_eight() {
        let titles: Vec<_> = optional_checks().iter().map(|c| c.title).collect();
        assert_eq!(
            titles,
            [
                "Changelog entry",
                "Tested up to",
                "Package size",
                "Git working tree",
                "Portable file names",
                "PHP syntax",
                "Plugin Check",
                "Directory assets"
            ]
        );
    }
}

/// Swift's “Delete Product and History”: the stored SVN password, then the product and its
/// release history. The working copy and release manifests on disk are kept, unless
/// `trash_working_copy` asks to move the working copy to the Trash first.
#[tauri::command]
pub fn delete_product(state: State<'_, AppState>, product_id: String, trash_working_copy: Option<bool>) -> CommandResult<()> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let store = state.store.as_ref().map_err(Clone::clone)?;
    if trash_working_copy == Some(true)
        && let Some(product) = store.product(id).map_err(|e| e.to_string())?
    {
        crate::product_menu::trash_working_copy(&product.working_copy_dir())?;
    }
    if let Some(product) = store.product(id).map_err(|e| e.to_string())?
        && let (Some(username), Some(host)) = (product.svn_username.as_deref(), url_host(&product.svn_repository_url))
    {
        // The password belongs to the server and username, so other products may still need it.
        let all = store.all_products().map_err(|e| e.to_string())?;
        if sharing_password(&all, id, &host, username).is_empty() {
            let _ = state.keychain.delete_password(&KeychainItem::svn(&host, username));
        }
    }
    service(&state)?.delete(id).map_err(|e| e.to_string())
}

/// The other products whose saved SVN password is the same item (same server, same username).
fn sharing_password(products: &[Product], except: Id, host: &str, username: &str) -> Vec<String> {
    let mut names: Vec<String> = products
        .iter()
        .filter(|p| p.id != except)
        .filter(|p| p.svn_username.as_deref() == Some(username))
        .filter(|p| url_host(&p.svn_repository_url).as_deref() == Some(host))
        .map(|p| p.name.clone())
        .collect();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// The products that also use this product's saved password; shown before removing it.
#[tauri::command]
pub fn products_sharing_password(state: State<'_, AppState>, product_id: String) -> CommandResult<Vec<String>> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let Some(product) = store.product(id).map_err(|e| e.to_string())? else { return Ok(Vec::new()) };
    let (Some(username), Some(host)) = (product.svn_username.as_deref(), url_host(&product.svn_repository_url)) else {
        return Ok(Vec::new());
    };
    Ok(sharing_password(&store.all_products().map_err(|e| e.to_string())?, id, &host, username))
}

/// Removes the saved SVN password for this product's server and username (the username stays).
/// Every product that shares it will ask for the password at its next commit.
#[tauri::command]
pub fn remove_stored_password(state: State<'_, AppState>, product_id: String) -> CommandResult<()> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let product = store.product(id).map_err(|e| e.to_string())?.ok_or("The product no longer exists.")?;
    let (Some(username), Some(host)) = (product.svn_username.as_deref(), url_host(&product.svn_repository_url)) else {
        return Ok(());
    };
    state
        .keychain
        .delete_password(&KeychainItem::svn(&host, username))
        .map_err(|e| e.to_string())
}

/// Swift `hasStoredPassword`: the product's SVN password is in the system credential store.
#[tauri::command]
pub fn has_stored_password(state: State<'_, AppState>, product_id: String) -> CommandResult<bool> {
    let id = Id::parse(&product_id).ok_or("Invalid product id")?;
    let store = state.store.as_ref().map_err(Clone::clone)?;
    let Some(product) = store.product(id).map_err(|e| e.to_string())? else { return Ok(false) };
    let (Some(username), Some(host)) = (product.svn_username.as_deref(), url_host(&product.svn_repository_url)) else {
        return Ok(false);
    };
    Ok(matches!(state.keychain.password(&KeychainItem::svn(&host, username)), Ok(Some(_))))
}

/// On launch: products saved with an `http` WordPress.org URL (for example by an older app) switch
/// to `https`, and their working copies are relocated, so the SVN password never goes out unencrypted.
pub async fn secure_wordpress_urls(store: std::sync::Arc<rd_store::Store>, svn: std::sync::Arc<rd_svn::SvnService>) {
    let Ok(products) = store.all_products() else { return };
    for mut product in products {
        let Some(secure) = rd_model::https_wordpress_url(&product.svn_repository_url) else { continue };
        let secure = secure.trim_end_matches('/').to_owned();
        product.svn_repository_url = secure.clone();
        if let Err(error) = store.save_product(&product) {
            eprintln!("ReleaseDock: Could not switch {} to https: {error}", product.name);
            continue;
        }
        if let Err(error) =
            rd_pipeline::working_copy::secure_working_copy(&product.working_copy_dir(), &secure, svn.as_ref()).await
        {
            // The release check relocates it later; until then the mismatch blocks releases.
            eprintln!("ReleaseDock: Could not relocate {} to https: {error}", product.name);
        }
    }
}
