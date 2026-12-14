/** The param naming which record a record page shows. */
const KEY_PARAM: Readonly<Record<string, string>> = {
  KinWorkItem: "task",
  KinClient: "party",
  KinProject: "project",
  KinDoc: "doc",
  KinDeal: "deal",
  KinChat: "chatId",
  KinMemory: "orgId",
};

export interface KinLinkRoute {
  readonly name: string;
  readonly params?: object | undefined;
}

const param = (route: KinLinkRoute, field: string): unknown =>
  route.params === undefined ? undefined : Reflect.get(route.params, field);

/** Already open on this team: go back to that page. Otherwise keep the whole stack for Back. */
export function kinLinkPlace(
  routes: ReadonlyArray<KinLinkRoute>,
  opened: KinLinkRoute,
): { readonly keep: number; readonly again: boolean } {
  const field = KEY_PARAM[opened.name];
  // A link from a Space must not pop the Space to reuse a page further down the stack.
  const space = routes.findLastIndex((route) => route.name === "KinSpace");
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
export function kinSpaceUnder(
  routes: ReadonlyArray<KinLinkRoute & { readonly key?: string }>,
  recordKey: string,
  space: KinLinkRoute,
): Array<KinLinkRoute> | null {
  const at = routes.findIndex((route) => route.key === recordKey);
  const below = routes[at - 1]?.name;
  if (at < 0 || below === "KinSpace" || below === "KinWork") return null;
  return [...routes.slice(0, at), space, ...routes.slice(at)];
}
