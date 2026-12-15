//! Sidebar groups (design-preview/sidebar-groups.html) and the product order you drag products
//! into (design-preview/sidebar-reorder.html). Each product keeps its own `group`; the order of the
//! groups, empty ones included, is stored under `sidebar.groups`, and the order of the products
//! under `sidebar.productOrder`. Both only organize the sidebar: WordPress.org never sees them, and
//! no change here removes a product.

use crate::product_menu::group_name;
use crate::release::CommandError;
use crate::state::AppState;
use rd_model::{Id, Product};
use rd_store::{ProductRepository, SettingsRepository};
use serde::{Deserialize, Serialize};
use tauri::State;

pub const GROUPS_KEY: &str = "sidebar.groups";
pub const PRODUCT_ORDER_KEY: &str = "sidebar.productOrder";

type Result<T> = std::result::Result<T, CommandError>;

/// One product's new group; `None` takes it out of its group.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupChange {
    pub product_id: String,
    pub group: Option<String>,
}

/// The sidebar's order: the groups, empty ones included, and every product's id.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidebarLayout {
    pub groups: Vec<String>,
    pub products: Vec<String>,
}

/// The products in sidebar order: the saved order first, then products it doesn't have yet (new
/// ones) in the order they're listed. Ids of products that are gone are dropped.
pub fn product_order(saved: &[String], products: &[Product]) -> Vec<String> {
    let known: Vec<String> = products.iter().map(|p| p.id.to_string()).collect();
    let mut order: Vec<String> = Vec::new();
    for id in saved.iter().chain(&known) {
        if known.contains(id) && !order.contains(id) {
            order.push(id.clone());
        }
    }
    order
}

/// The groups in sidebar order: the saved order first, then groups only a product names, A–Z.
pub fn group_order(saved: &[String], products: &[Product]) -> Vec<String> {
    let mut order: Vec<String> = Vec::new();
    for name in saved {
        if let Ok(Some(name)) = group_name(Some(name))
            && !order.contains(&name)
        {
            order.push(name);
        }
    }
    let mut unsaved: Vec<String> = products
        .iter()
        .filter_map(|p| p.group.clone())
        .filter(|g| !order.contains(g))
        .collect();
    unsaved.sort_by_key(|g| g.to_lowercase());
    unsaved.dedup();
    order.extend(unsaved);
    order
}

/// What applying `changes`, `order` and (when given) `products_order` writes: the products whose
/// group changes, and the new layout (every group a product is in is part of it). Names follow the
/// usual group rules.
pub fn plan(
    products: &[Product],
    changes: &[GroupChange],
    order: &[String],
    products_order: &[String],
) -> std::result::Result<(Vec<Product>, SidebarLayout), String> {
    let mut after: Vec<Product> = products.to_vec();
    for change in changes {
        let group = group_name(change.group.as_deref()).map_err(str::to_owned)?;
        let id = Id::parse(&change.product_id).ok_or("Invalid product id")?;
        let product = after
            .iter_mut()
            .find(|p| p.id == id)
            .ok_or("A product in this change no longer exists. Refresh and try again.")?;
        product.group = group;
    }
    let mut names: Vec<String> = Vec::new();
    for name in order {
        let name = group_name(Some(name))
            .map_err(str::to_owned)?
            .ok_or("A group needs a name.")?;
        if !names.contains(&name) {
            names.push(name);
        }
    }
    let layout = SidebarLayout {
        groups: group_order(&names, &after),
        products: product_order(products_order, &after),
    };
    let written = after
        .into_iter()
        .zip(products)
        .filter(|(new, old)| new.group != old.group)
        .map(|(new, _)| new)
        .collect();
    Ok((written, layout))
}

fn store(state: &State<'_, AppState>) -> Result<std::sync::Arc<rd_store::Store>> {
    state.store.clone().map_err(CommandError::from)
}

fn saved(store: &rd_store::Store, key: &str) -> Vec<String> {
    store.setting(key).ok().flatten().unwrap_or_default()
}

/// The groups in sidebar order, empty ones included, and the products in sidebar order.
#[tauri::command]
pub fn sidebar_groups(state: State<'_, AppState>) -> Result<SidebarLayout> {
    let store = store(&state)?;
    let products = store.all_products().map_err(|e| CommandError::from(e.to_string()))?;
    Ok(SidebarLayout {
        groups: group_order(&saved(&store, GROUPS_KEY), &products),
        products: product_order(&saved(&store, PRODUCT_ORDER_KEY), &products),
    })
}

/// Moves products between groups and saves the group and product order, in one transaction, so
/// a rename, a merge or a move to a new spot never stops halfway. Without `product_order` the
/// saved product order is kept.
#[tauri::command]
pub fn apply_sidebar_groups(
    state: State<'_, AppState>,
    changes: Vec<GroupChange>,
    order: Vec<String>,
    product_order: Option<Vec<String>>,
) -> Result<SidebarLayout> {
    let store = store(&state)?;
    let products = store.all_products().map_err(|e| CommandError::from(e.to_string()))?;
    let products_order = product_order.unwrap_or_else(|| saved(&store, PRODUCT_ORDER_KEY));
    let (changed, layout) = plan(&products, &changes, &order, &products_order)?;
    let encode = |v: &Vec<String>| rd_store::encode(v).map_err(|e| CommandError::from(e.to_string()));
    let settings = [
        (GROUPS_KEY, encode(&layout.groups)?),
        (PRODUCT_ORDER_KEY, encode(&layout.products)?),
    ];
    store
        .save_products(&changed, &settings)
        .map_err(|e| CommandError::from(e.to_string()))?;
    Ok(layout)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rd_model::ProductType;

    fn product(slug: &str, group: Option<&str>) -> Product {
        let mut p = Product::new(
            slug,
            slug,
            ProductType::Plugin,
            &format!("https://plugins.svn.wordpress.org/{slug}"),
            "/tmp/wc",
        );
        p.group = group.map(str::to_owned);
        p
    }
    fn change(p: &Product, group: Option<&str>) -> GroupChange {
        GroupChange {
            product_id: p.id.to_string(),
            group: group.map(str::to_owned),
        }
    }
    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn saved_order_comes_first_then_unsaved_groups_a_to_z() {
        let products = [
            product("a", Some("Zeta")),
            product("b", Some("alpha")),
            product("c", Some("Clients")),
            product("d", None),
        ];
        assert_eq!(
            group_order(&names(&["Clients", "Empty"]), &products),
            names(&["Clients", "Empty", "alpha", "Zeta"])
        );
    }

    #[test]
    fn saved_order_drops_bad_and_repeated_names() {
        assert_eq!(
            group_order(&names(&["A", " ", "A", "two\nlines", " B "]), &[]),
            names(&["A", "B"])
        );
    }

    #[test]
    fn moving_writes_only_products_that_change() {
        let a = product("a", Some("Clients"));
        let b = product("b", None);
        let (written, order) = plan(
            &[a.clone(), b.clone()],
            &[change(&a, Some("Clients")), change(&b, Some("Clients"))],
            &names(&["Clients"]),
            &[],
        )
        .unwrap();
        assert_eq!(written.iter().map(|p| p.id).collect::<Vec<_>>(), [b.id]);
        assert_eq!(written[0].group.as_deref(), Some("Clients"));
        assert_eq!(order.groups, names(&["Clients"]));
    }

    #[test]
    fn a_new_group_joins_the_order_and_empty_groups_stay() {
        let a = product("a", Some("Old"));
        let (written, order) = plan(
            std::slice::from_ref(&a),
            &[change(&a, Some("New"))],
            &names(&["Old"]),
            &[],
        )
        .unwrap();
        assert_eq!(written[0].group.as_deref(), Some("New"));
        assert_eq!(order.groups, names(&["Old", "New"]));
    }

    #[test]
    fn a_change_and_its_undo_in_one_call_write_nothing() {
        let a = product("a", Some("Old"));
        let (written, _) = plan(
            std::slice::from_ref(&a),
            &[change(&a, Some("New")), change(&a, Some("Old"))],
            &[],
            &[],
        )
        .unwrap();
        assert!(written.is_empty());
    }

    #[test]
    fn names_follow_the_group_rules() {
        let a = product("a", None);
        assert_eq!(
            plan(std::slice::from_ref(&a), &[change(&a, Some(&"x".repeat(41)))], &[], &[]).unwrap_err(),
            "Keep the group name under 40 characters."
        );
        assert_eq!(
            plan(std::slice::from_ref(&a), &[], &names(&["  "]), &[]).unwrap_err(),
            "A group needs a name."
        );
        let (written, _) = plan(std::slice::from_ref(&a), &[change(&a, Some("  Clients "))], &[], &[]).unwrap();
        assert_eq!(written[0].group.as_deref(), Some("Clients"));
    }

    #[test]
    fn product_order_keeps_the_saved_order_adds_new_products_and_drops_gone_ones() {
        let (a, b, c) = (product("a", None), product("b", None), product("c", None));
        let id = |p: &Product| p.id.to_string();
        let saved = [id(&c), "gone".to_owned(), id(&a), id(&c)];
        assert_eq!(
            product_order(&saved, &[a.clone(), b.clone(), c.clone()]),
            [id(&c), id(&a), id(&b)]
        );
        assert_eq!(product_order(&[], &[a.clone(), b.clone()]), [id(&a), id(&b)]);
    }

    #[test]
    fn a_move_to_a_new_spot_saves_the_group_and_the_order_together() {
        let (a, b) = (product("a", Some("Clients")), product("b", None));
        let id = |p: &Product| p.id.to_string();
        let (written, layout) = plan(
            &[a.clone(), b.clone()],
            &[change(&b, Some("Clients"))],
            &names(&["Clients"]),
            &[id(&b), id(&a)],
        )
        .unwrap();
        assert_eq!(written.len(), 1);
        assert_eq!(
            layout,
            SidebarLayout {
                groups: names(&["Clients"]),
                products: vec![id(&b), id(&a)]
            }
        );
    }

    #[test]
    fn unknown_products_are_refused() {
        let a = product("a", None);
        let gone = product("gone", None);
        assert!(
            plan(&[a], &[change(&gone, Some("X"))], &[], &[])
                .unwrap_err()
                .contains("no longer exists")
        );
    }
}
