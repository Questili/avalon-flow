import type { NavigationState, PartialState } from "@react-navigation/native";

type LinkState = PartialState<NavigationState>;
type StackRoute = { readonly name: string; readonly key?: string; readonly params?: object };

/**
 * An Avalon link while Avalon is Home lands right over Home, which keeps its route and tab, so Back
 * reaches the dock in as many steps as the link has screens; a plain navigate pushed over
 * whatever was open. Undefined for any other link.
 */
export function avalonLinkLanding(input: {
  readonly link: LinkState | undefined;
  readonly current: { readonly routes: ReadonlyArray<StackRoute> } | undefined;
  readonly avalonIsHome: boolean;
  readonly avalonRoutes: ReadonlySet<string>;
}) {
  const { link, current } = input;
  if (!input.avalonIsHome || link === undefined) return undefined;
  const linked = link.routes.filter((route) => route.name !== "Home");
  if (linked.length === 0 || linked.some((route) => !input.avalonRoutes.has(route.name)))
    return undefined;
  return resetOverHome(linked, current);
}

function resetOverHome(
  linked: readonly StackRoute[],
  current: { readonly routes: readonly StackRoute[] } | undefined,
) {
  // Only an explicit chat-list link changes the tab, once the reset has been accepted.
  const pages = linked.filter((route) => route.name !== "AvalonChats");
  const home = current?.routes.find((route) => route.name === "Home") ?? { name: "Home" };
  const routes: Array<StackRoute> = [
    pages.length === 0 ? { ...home, params: { ...home.params, avalonOpenChats: true } } : home,
  ];
  for (const route of pages) {
    const held = current?.routes[routes.length];
    const same =
      held !== undefined &&
      routes.every((route, index) => current?.routes[index]?.key === route.key) &&
      held.name === route.name &&
      sameParams(held.params, route.params);
    routes.push(
      same ? held : { name: route.name, ...(route.params ? { params: route.params } : {}) },
    );
  }
  // CommonActions.reset's action, built here so this stays free of the navigation runtime.
  return { type: "RESET" as const, payload: { index: routes.length - 1, routes } };
}

function sameParams(a: object | undefined, b: object | undefined) {
  const left = Object.entries(a ?? {});
  const right = (b ?? {}) as Readonly<Record<string, unknown>>;
  return left.length === Object.keys(right).length && left.every(([k, v]) => right[k] === v);
}

export type AvalonLinkReader = (path: string) => LinkState | undefined;

/** A push can open a record over its chat. One reset means one decision to discard or stay. */
export function avalonNotificationLanding(
  paths: readonly string[],
  read: AvalonLinkReader,
  current: { readonly routes: readonly StackRoute[] } | undefined,
) {
  const routes: StackRoute[] = [];
  for (const path of paths) {
    const pages = read(path)?.routes.filter((route) => route.name !== "Home");
    if (pages?.length !== 1 || !pages[0]!.name.startsWith("Avalon")) return undefined;
    routes.push(pages[0]!);
  }
  return routes.length === 0 ? undefined : resetOverHome(routes, current);
}
