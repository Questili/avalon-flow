import type { NavigationState, PartialState } from "@react-navigation/native";

type LinkState = PartialState<NavigationState>;
type StackRoute = { readonly name: string; readonly key?: string; readonly params?: object };

/**
 * A Kin link while Kin is Home lands right over Home, which keeps its route and tab, so Back
 * reaches the dock in as many steps as the link has screens; a plain navigate pushed over
 * whatever was open. Undefined for any other link.
 */
export function kinLinkLanding(input: {
  readonly link: LinkState | undefined;
  readonly current: { readonly routes: ReadonlyArray<StackRoute> } | undefined;
  readonly kinIsHome: boolean;
  readonly kinRoutes: ReadonlySet<string>;
}) {
  const { link, current } = input;
  if (!input.kinIsHome || link === undefined) return undefined;
  const linked = link.routes.filter((route) => route.name !== "Home");
  if (linked.length === 0 || linked.some((route) => !input.kinRoutes.has(route.name)))
    return undefined;
  // "/kin" is the chat list, which Home already is.
  const pages = linked.filter((route) => route.name !== "KinChats");
  const home = current?.routes.find((route) => route.name === "Home") ?? { name: "Home" };
  const routes: Array<StackRoute> = [home];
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

let burst = { landed: true, stacked: 0 };

/**
 * The next `count` Kin links are one landing: the first lands over Home and the rest push over it,
 * as a notification's paths do (a record over the chat it was told in). Links run in the order
 * they are opened, also when they wait for the navigator.
 */
export function openKinLinksTogether(count: number) {
  burst = count > 1 ? { landed: false, stacked: count - 1 } : { landed: true, stacked: 0 };
}

/** Whether this link pushes over the one before it in a landing, counting it off. */
export function takeStackedKinLink(): boolean {
  if (!burst.landed) {
    burst = { ...burst, landed: true };
    return false;
  }
  if (burst.stacked === 0) return false;
  burst = { ...burst, stacked: burst.stacked - 1 };
  return true;
}
