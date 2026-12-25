/** The param naming which page a link opens. */
const KEY_PARAM: Readonly<Record<string, string>> = {
  AvalonDoc: "doc",
  AvalonChat: "chatId",
  AvalonMemory: "orgId",
};

export interface AvalonLinkRoute {
  readonly name: string;
  readonly params?: object | undefined;
}

const param = (route: AvalonLinkRoute, field: string): unknown =>
  route.params === undefined ? undefined : Reflect.get(route.params, field);

const LINK_BOUNDARIES: ReadonlySet<string> = new Set([
  "AvalonEngine",
  "AvalonEngineRecord",
  "AvalonSearch",
]);

const sameDocInstance = (route: AvalonLinkRoute, opened: AvalonLinkRoute): boolean =>
  opened.name !== "AvalonDoc" ||
  ((param(route, "v") ?? "") === (param(opened, "v") ?? "") &&
    (param(route, "card") ?? "") === (param(opened, "card") ?? ""));

/** Already open on this team: go back to that page. Otherwise keep the whole stack for Back. */
export function avalonLinkPlace(
  routes: ReadonlyArray<AvalonLinkRoute>,
  opened: AvalonLinkRoute,
): { readonly keep: number; readonly again: boolean } {
  const field = KEY_PARAM[opened.name];
  // Reusing a page beneath a Space or search would lose the way back to its results.
  const boundary = routes.findLastIndex((route) => LINK_BOUNDARIES.has(route.name));
  const at =
    field === undefined || param(opened, field) === undefined
      ? -1
      : routes.findIndex(
          (route, index) =>
            index > boundary &&
            route.name === opened.name &&
            param(route, "environmentId") === param(opened, "environmentId") &&
            param(route, "orgId") === param(opened, "orgId") &&
            param(route, field) === param(opened, field) &&
            sameDocInstance(route, opened),
        );
  return at < 0 ? { keep: routes.length, again: false } : { keep: at, again: true };
}
