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
