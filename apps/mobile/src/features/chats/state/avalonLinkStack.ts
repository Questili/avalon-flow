/** The param naming which record a record page shows. */
const KEY_PARAM: Readonly<Record<string, string>> = {
  AvalonWorkItem: "task",
  AvalonClient: "party",
  AvalonProject: "project",
  AvalonDoc: "doc",
  AvalonDeal: "deal",
  AvalonChat: "chatId",
  AvalonMemory: "orgId",
};

export interface AvalonLinkRoute {
  readonly name: string;
  readonly params?: object | undefined;
}

const param = (route: AvalonLinkRoute, field: string): unknown =>
  route.params === undefined ? undefined : Reflect.get(route.params, field);

/** Already open on this team: go back to that page. Otherwise keep the whole stack for Back. */
export function avalonLinkPlace(
  routes: ReadonlyArray<AvalonLinkRoute>,
  opened: AvalonLinkRoute,
): { readonly keep: number; readonly again: boolean } {
  const field = KEY_PARAM[opened.name];
  // A link from a Space must not pop the Space to reuse a page further down the stack.
  const space = routes.findLastIndex((route) => route.name === "AvalonSpace");
  const at =
    field === undefined || param(opened, field) === undefined
      ? -1
      : routes.findIndex(
          (route, index) =>
            index > space &&
            route.name === opened.name &&
            param(route, "environmentId") === param(opened, "environmentId") &&
            param(route, "orgId") === param(opened, "orgId") &&
            param(route, field) === param(opened, field),
        );
  return at < 0 ? { keep: routes.length, again: false } : { keep: at, again: true };
}

/**
 * The stack with a record's Space put under it, so Back from a record a notification opened lands
 * in its Space, as a Space's own row does. Null when the page below already draws a Space (Tasks
 * reached by its link draws the Tasks Space) or the record has left the stack.
 */
export function avalonSpaceUnder(
  routes: ReadonlyArray<AvalonLinkRoute & { readonly key?: string }>,
  recordKey: string,
  space: AvalonLinkRoute,
): Array<AvalonLinkRoute> | null {
  const at = routes.findIndex((route) => route.key === recordKey);
  const below = routes[at - 1]?.name;
  if (at < 0 || below === "AvalonSpace" || below === "AvalonWork") return null;
  return [...routes.slice(0, at), space, ...routes.slice(at)];
}
