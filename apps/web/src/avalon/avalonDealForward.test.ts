import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route as PlacesRoute } from "../routes/_chat.avalon.$environmentId.$orgId._places";
import { Route as SpaceRoute } from "../routes/_chat.avalon.$environmentId.$orgId.space.$space";
import { avalonSpaceOwnerOf, validateAvalonPlaceSearch } from "./avalonPlaces";

const params = { environmentId: "env-1", orgId: "org-1" };

/** What the places route does with an address: where it forwards to, or null to stay. */
function forwarded(pathname: string, raw: Record<string, unknown>) {
  const beforeLoad = PlacesRoute.options.beforeLoad as (context: unknown) => unknown;
  try {
    beforeLoad({
      location: { pathname, state: {} },
      params,
      search: validateAvalonPlaceSearch(raw),
    });
    return null;
  } catch (thrown) {
    if (!isRedirect(thrown)) throw thrown;
    return thrown.options;
  }
}

describe("an old Deals address", () => {
  it("opens the deal on its page in Prospects, from the Deals tab or over any place", () => {
    for (const [pathname, raw] of [
      ["/avalon/env-1/org-1/clients", { tab: "deals", task: "DL-4" }],
      ["/avalon/env-1/org-1/clients", { task: "DL-4" }],
      ["/avalon/env-1/org-1/tasks", { task: "DL-4" }],
      ["/avalon/env-1/org-1/money", { task: "DL-4" }],
    ] as const)
      expect(forwarded(pathname, raw), `${pathname} ${JSON.stringify(raw)}`).toMatchObject({
        to: "/avalon/$environmentId/$orgId/space/$space",
        params: { ...params, space: "prospects" },
        search: { page: "deal", open: "DL-4" },
        replace: true,
      });
  });

  it("opens Prospects itself for the bare Deals tab, and leaves everything else where it is", () => {
    expect(forwarded("/avalon/env-1/org-1/clients", { tab: "deals" })).toMatchObject({
      params: { ...params, space: "prospects" },
      search: {},
    });
    expect(forwarded("/avalon/env-1/org-1/clients", { tab: "projects" })).toBeNull();
    expect(forwarded("/avalon/env-1/org-1/tasks", { task: "W-12" })).toBeNull();
  });

  it("keeps whose deals a space is narrowed to in its address, and drops a malformed one", () => {
    const validate = SpaceRoute.options.validateSearch as (raw: unknown) => unknown;
    expect(validate({ who: "person:person-zoya" })).toEqual({ who: "person:person-zoya" });
    expect(validate({ who: "agent:chief", page: "deal", open: "DL-4" })).toEqual({
      who: "agent:chief",
      page: "deal",
      open: "DL-4",
    });
    expect(validate({ who: "nobody" })).toEqual({ who: undefined });
  });
});

describe("a who that names no one", () => {
  /** What the space route does with an address: where it sends it, or null to stay. */
  function cleaned(searchStr: string, raw: Record<string, unknown>) {
    const validate = SpaceRoute.options.validateSearch as (raw: unknown) => Record<string, unknown>;
    const beforeLoad = SpaceRoute.options.beforeLoad as (context: unknown) => unknown;
    try {
      beforeLoad({
        location: { searchStr, state: {} },
        params: { ...params, space: "prospects" },
        search: validate(raw),
      });
      return null;
    } catch (thrown) {
      if (!isRedirect(thrown)) throw thrown;
      return thrown.options;
    }
  }

  it("is no choice: the address drops it, keeping the open record", () => {
    expect(avalonSpaceOwnerOf("person1")).toBeNull();
    expect(avalonSpaceOwnerOf("agent1")).toBeNull();
    expect(cleaned("?who=person1", { who: "person1" })).toMatchObject({
      search: {},
      replace: true,
    });
    expect(
      cleaned("?who=person1&page=deal&open=DL-4", { who: "person1", page: "deal", open: "DL-4" }),
    ).toMatchObject({ search: { page: "deal", open: "DL-4" } });
    expect(cleaned("?who=person:person-zoya", { who: "person:person-zoya" })).toBeNull();
    expect(cleaned("", {})).toBeNull();
  });
});
