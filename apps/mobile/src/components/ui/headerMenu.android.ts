import type { AppBarAction, AppBarMenu } from "./AppBar.types";

export function splitAndroidHeaderActions<
  Action extends { readonly overflowOnly?: boolean; readonly primary?: boolean },
>(actions: ReadonlyArray<Action>, wide: boolean) {
  const inline = actions.filter((action) => !action.overflowOnly);
  const directCount = actions.length > 2 ? (wide ? 3 : 1) : inline.length;
  const direct = inline.filter((action) => !action.primary).slice(0, directCount);
  const visibleActions = inline.filter((action) => action.primary || direct.includes(action));
  return {
    visibleActions,
    overflowActions: actions.filter((action) => !visibleActions.includes(action)),
  };
}

/** A bar with its own More menu lists overflow-only actions there, so it shows one ⋮, not two. */
export function foldOverflowIntoMoreMenu(
  actions: ReadonlyArray<AppBarAction> | undefined,
  menus: ReadonlyArray<AppBarMenu> | undefined,
) {
  const more = menus?.find(
    (menu) => (typeof menu.icon === "string" ? menu.icon : menu.icon.android) === "ellipsis",
  );
  const folded = more === undefined ? [] : (actions ?? []).filter((action) => action.overflowOnly);
  if (folded.length === 0) return { actions, menus };
  return {
    actions: actions?.filter((action) => !action.overflowOnly),
    menus: menus?.map((menu) =>
      menu === more
        ? {
            ...menu,
            items: [
              ...menu.items,
              ...folded.map((action, index) => ({
                id: `overflow:${index}`,
                title: action.accessibilityLabel,
                disabled: action.disabled,
                onPress: action.onPress,
              })),
            ],
          }
        : menu,
    ),
  };
}
