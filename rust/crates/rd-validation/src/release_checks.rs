//! The product screen's release checks (Releases tab and Overview's Needs attention): is the
//! released version actually what WordPress.org serves? Rules from the plugin handbook's
//! "How your readme.txt works" and "Alerts and Warnings" pages.

use rd_model::{ValidationCheckId, ValidationResult};

const CHECK: ValidationCheckId = ValidationCheckId::MetadataValidity;

/// What the checks look at; the caller reads it from the working copy and the server.
#[derive(Clone, Debug, Default)]
pub struct ReleaseFacts<'a> {
    /// `Stable tag` from trunk/readme.txt.
    pub stable_tag: Option<&'a str>,
    /// Every `tags/<version>` on the server.
    pub tags: &'a [String],
    pub trunk_readme: Option<&'a str>,
    /// readme.txt of `tags/<stable tag>`, when that tag exists.
    pub tag_readme: Option<&'a str>,
    /// The main plugin file of `tags/<stable tag>` and its `Version:` header.
    pub tag_main_file: Option<(&'a str, &'a str)>,
    /// `Tested up to` and the current WordPress release, with how many majors apart they are.
    pub tested: Option<&'a str>,
    pub current_wordpress: Option<&'a str>,
    pub majors_behind: Option<u32>,
}

/// Plugins only: themes have no Stable tag and no Tested up to warning.
pub fn release_checks(f: &ReleaseFacts<'_>) -> Vec<ValidationResult> {
    let mut results = Vec::new();
    match f.stable_tag {
        None => results.push(ValidationResult::warn(CHECK, "trunk/readme.txt has no Stable tag")),
        Some("trunk") => results.push(ValidationResult::warn(
            CHECK,
            "The Stable tag is trunk; WordPress.org doesn't recommend releasing from trunk",
        )),
        Some(tag) if !f.tags.iter().any(|t| t == tag) => results.push(ValidationResult::fail(
            CHECK,
            format!("The Stable tag {tag} has no tags/{tag} on WordPress.org, so the directory can't serve it"),
        )),
        Some(tag) => {
            results.push(ValidationResult::pass(
                CHECK,
                format!("Stable tag {tag} points to tags/{tag}"),
            ));
            match (f.trunk_readme, f.tag_readme) {
                (Some(trunk), Some(tagged)) if normalized(trunk) == normalized(tagged) => results.push(
                    ValidationResult::pass(CHECK, format!("tags/{tag}/readme.txt matches trunk")),
                ),
                (Some(_), Some(_)) => results.push(ValidationResult::warn(
                    CHECK,
                    format!("tags/{tag}/readme.txt differs from trunk; the directory shows the tag's copy"),
                )),
                _ => {}
            }
            // Sites compare the main file's Version with the Stable tag: if they differ, the update never ends.
            if let Some((file, version)) = f.tag_main_file {
                results.push(if version.trim() == tag {
                    ValidationResult::pass(CHECK, format!("tags/{tag}/{file} says Version {tag}"))
                } else {
                    ValidationResult::fail(
                        CHECK,
                        format!(
                            "tags/{tag}/{file} says Version {}, not {tag}: sites keep being offered the update. Release a new version whose Version and Stable tag match",
                            version.trim()
                        ),
                    )
                });
            }
        }
    }
    if let (Some(tested), Some(current), Some(behind)) = (f.tested, f.current_wordpress, f.majors_behind) {
        let current_branch = crate::WordPressBranch::of(current).unwrap_or_else(|| current.to_owned());
        results.push(match behind {
            0 | 1 => ValidationResult::pass(CHECK, format!("Tested up to {tested}")),
            2 => ValidationResult::warn(
                CHECK,
                format!("Tested up to {tested} is 2 major releases behind WordPress {current_branch}"),
            ),
            n => ValidationResult::fail(
                CHECK,
                format!(
                    "Tested up to {tested} is {n} major releases behind WordPress {current_branch}; the directory shows \u{201c}This plugin hasn\u{2019}t been tested with the latest 3 major releases of WordPress\u{201d}"
                ),
            ),
        });
    }
    results
}

/// Line endings and trailing space don't count as a difference.
fn normalized(text: &str) -> String {
    text.replace("\r\n", "\n")
        .lines()
        .map(str::trim_end)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rd_model::ValidationStatus;

    fn statuses(results: &[ValidationResult]) -> Vec<(ValidationStatus, String)> {
        results.iter().map(|r| (r.status, r.message.clone())).collect()
    }

    fn tags() -> Vec<String> {
        vec!["1.0.23".into(), "1.0.24".into()]
    }

    #[test]
    fn a_healthy_release_passes() {
        let tags = tags();
        let results = release_checks(&ReleaseFacts {
            stable_tag: Some("1.0.24"),
            tags: &tags,
            trunk_readme: Some("=== X ===\r\nStable tag: 1.0.24  \n"),
            tag_readme: Some("=== X ===\nStable tag: 1.0.24\n"),
            tag_main_file: Some(("x.php", "1.0.24")),
            tested: Some("7.1"),
            current_wordpress: Some("7.1.5"),
            majors_behind: Some(0),
        });
        assert!(
            results.iter().all(|r| r.status == ValidationStatus::Passed),
            "{:?}",
            statuses(&results)
        );
        assert_eq!(results.len(), 4);
    }

    #[test]
    fn the_tagged_main_file_must_say_the_stable_version() {
        let tags = tags();
        let check = |version: &str| {
            release_checks(&ReleaseFacts {
                stable_tag: Some("1.0.24"),
                tags: &tags,
                tag_main_file: Some(("news-ticker.php", version)),
                ..Default::default()
            })
        };
        let matching = check("1.0.24");
        assert!(
            matching
                .iter()
                .any(|r| r.status == ValidationStatus::Passed && r.message.contains("Version 1.0.24")),
            "{:?}",
            statuses(&matching)
        );
        let wrong = check("1.0.23");
        let failed: Vec<_> = wrong.iter().filter(|r| r.status == ValidationStatus::Failed).collect();
        assert_eq!(failed.len(), 1, "{:?}", statuses(&wrong));
        assert!(
            failed[0]
                .message
                .contains("tags/1.0.24/news-ticker.php says Version 1.0.23"),
            "{}",
            failed[0].message
        );
    }

    #[test]
    fn a_stable_tag_without_its_tag_fails() {
        let tags = tags();
        let results = release_checks(&ReleaseFacts {
            stable_tag: Some("1.0.25"),
            tags: &tags,
            ..Default::default()
        });
        assert_eq!(results[0].status, ValidationStatus::Failed);
        assert!(results[0].message.contains("no tags/1.0.25"));
    }

    #[test]
    fn trunk_and_missing_stable_tags_warn() {
        let tags = tags();
        let trunk = release_checks(&ReleaseFacts {
            stable_tag: Some("trunk"),
            tags: &tags,
            ..Default::default()
        });
        assert_eq!(trunk[0].status, ValidationStatus::Warning);
        let none = release_checks(&ReleaseFacts {
            tags: &tags,
            ..Default::default()
        });
        assert!(none[0].message.contains("no Stable tag"));
    }

    #[test]
    fn a_different_tag_readme_warns() {
        let tags = tags();
        let results = release_checks(&ReleaseFacts {
            stable_tag: Some("1.0.24"),
            tags: &tags,
            trunk_readme: Some("Tested up to: 7.1"),
            tag_readme: Some("Tested up to: 6.9"),
            ..Default::default()
        });
        assert_eq!(results[1].status, ValidationStatus::Warning);
        assert!(results[1].message.contains("differs from trunk"));
    }

    #[test]
    fn tested_up_to_warns_at_two_behind_and_fails_at_three() {
        let check = |tested, behind| {
            release_checks(&ReleaseFacts {
                tested: Some(tested),
                current_wordpress: Some("7.1.5"),
                majors_behind: Some(behind),
                stable_tag: Some("trunk"),
                ..Default::default()
            })
            .pop()
            .unwrap()
        };
        assert_eq!(check("7.0", 1).status, ValidationStatus::Passed);
        let two = check("6.9", 2);
        assert_eq!(
            (two.status, two.message.as_str()),
            (
                ValidationStatus::Warning,
                "Tested up to 6.9 is 2 major releases behind WordPress 7.1"
            )
        );
        let three = check("6.8", 3);
        assert_eq!(three.status, ValidationStatus::Failed);
        assert!(three.message.contains("latest 3 major releases"));
    }
}
