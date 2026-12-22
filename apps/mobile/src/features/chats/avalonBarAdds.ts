import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";

/** A bar button that names the form it opens, as a Space command's id, so the two fold together. */
export type AvalonBarAction = AppBarAction & { readonly same?: string };

const isAdd = (one: { readonly icon: unknown; readonly primary?: boolean | undefined }) =>
  one.icon === "plus" && one.primary === true;

const plain = ({ same: _same, ...action }: AvalonBarAction): AppBarAction => action;

/**
 * One plus per bar. A home's own add and a Space's add menu fold into a single menu, each entry
 * once by id; the home's own come first and win, since they carry its narrowing. Gates already
 * applied (permission, offline) ride along on each entry. A lone add left from a button stays it.
 * `same` names entries whose ids differ from the Space command that opens the same form.
 */
export function avalonBarOneAdd(bar: {
  readonly actions: ReadonlyArray<AvalonBarAction>;
  readonly menus: ReadonlyArray<AppBarMenu>;
  readonly same?: Readonly<Record<string, string>>;
}): { readonly actions: ReadonlyArray<AppBarAction>; readonly menus: ReadonlyArray<AppBarMenu> } {
  const addActions = bar.actions.filter(isAdd);
  const addMenus = bar.menus.filter((menu) => isAdd(menu) && menu.items.length > 0);
  if (addActions.length + addMenus.length < 2)
    return { actions: bar.actions.map(plain), menus: bar.menus };
  const seen = new Set<string>();
  const items: AppBarMenuItem[] = [];
  const keep = (item: AppBarMenuItem) => {
    const key = bar.same?.[item.id] ?? item.id;
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };
  const fromActions = addActions.map((action): AppBarMenuItem => ({
    id: action.same ?? "add:" + action.accessibilityLabel,
    title: action.accessibilityLabel,
    icon: typeof action.icon === "string" ? action.icon : action.icon.ios,
    ...(action.subtitle === undefined ? {} : { subtitle: action.subtitle }),
    ...(action.disabled || action.loading ? { disabled: true } : {}),
    onPress: action.onPress,
  }));
  fromActions.forEach(keep);
  for (const menu of addMenus) menu.items.forEach(keep);
  const others = bar.menus.filter((menu) => !isAdd(menu));
  const [first] = addActions;
  if (items.length === 1 && first !== undefined && items[0] === fromActions[0])
    return {
      actions: bar.actions.filter((action) => !isAdd(action) || action === first).map(plain),
      menus: others,
    };
  const [lead] = addMenus;
  const merged: AppBarMenu = {
    ...lead,
    title: lead?.title ?? first?.accessibilityLabel ?? "",
    icon: "plus",
    primary: true,
    items,
  };
  const at = lead === undefined ? -1 : bar.menus.indexOf(lead);
  const menus = bar.menus.flatMap((menu, index) =>
    index === at ? [merged] : isAdd(menu) ? [] : [menu],
  );
  return {
    actions: bar.actions.filter((action) => !isAdd(action)).map(plain),
    menus: at === -1 ? [...menus, merged] : menus,
  };
}
