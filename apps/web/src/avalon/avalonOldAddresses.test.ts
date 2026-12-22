import { isRedirect } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { Route as PlacesRoute } from "../routes/_chat.avalon.$environmentId.$orgId._places";
import { Route as DocsRoute } from "../routes/_chat.avalon.$environmentId.$orgId._places.docs";
import { avalonRecordPlace, avalonSearchHitPlace, validateAvalonPlaceSearch } from "./avalonPlaces";

const params = { environmentId: "env-1", orgId: "org-1" };
const prospects = {
  to: "/avalon/$environmentId/$orgId/space/$space",
  params: { ...params, space: "prospects" },
};

/** Runs a route's `beforeLoad`: the redirect it throws, or null to stay. */
function redirected(beforeLoad: unknown, context: Record<string, unknown>) {
  try {
    (beforeLoad as (context: unknown) => unknown)(context);
    return null;
  } catch (thrown) {
    if (!isRedirect(thrown)) throw thrown;
    return thrown.options as { readonly to: string; readonly search?: unknown };
  }
}

/**
 * Where an address ends up: an old Docs address goes to Files first, then the places route
 * forwards a deal to Prospects or keeps the address.
 */
function lands(to: string, search: Record<string, unknown>) {
  let at = { to, search };
  if (to.endsWith("/docs")) {
    const toFiles = redirected(DocsRoute.options.beforeLoad, { params, search });
    if (toFiles === null) throw new Error("an old Docs address stayed on Docs");
    at = { to: toFiles.to, search: toFiles.search as Record<string, unknown> };
  }
  const pathname = at.to.replace("$environmentId", "env-1").replace("$orgId", "org-1");
  const forward = redirected(PlacesRoute.options.beforeLoad, {
    location: { pathname, state: {} },
    params,
    search: validateAvalonPlaceSearch(at.search),
  });
  return forward ?? { to: at.to, search: validateAvalonPlaceSearch(at.search) };
}

describe("an old link, a notice, a message link or a search hit", () => {
  it("opens a doc in Files, never a Docs place", () => {
    const doc = { to: "/avalon/$environmentId/$orgId/files", search: { doc: "D-4" } };
    expect(lands("/avalon/$environmentId/$orgId/docs", { doc: "D-4" })).toMatchObject(doc);
    const fromNotice = avalonRecordPlace({ key: "D-4", kind: "doc" });
    expect(lands(fromNotice.to, fromNotice.search)).toMatchObject(doc);
    const fromSearch = avalonSearchHitPlace({
      kind: "docs",
      key: "D-4",
      section: { id: "pricing" },
      clientKey: null,
    })!;
    expect(lands(fromSearch.to, fromSearch.search)).toMatchObject({
      to: doc.to,
      search: { doc: "D-4", section: "pricing" },
    });
  });

  it("opens a deal on its page in Prospects, never a Deals tab, even from an old Docs address", () => {
    const deal = { ...prospects, search: { page: "deal", open: "DL-4" } };
    expect(lands("/avalon/$environmentId/$orgId/docs", { task: "DL-4" })).toMatchObject(deal);
    expect(
      lands("/avalon/$environmentId/$orgId/clients", { tab: "deals", task: "DL-4" }),
    ).toMatchObject(deal);
    const fromNotice = avalonRecordPlace({ key: "DL-4", kind: "entry" });
    expect(lands(fromNotice.to, fromNotice.search)).toMatchObject(deal);
    const fromSearch = avalonSearchHitPlace({
      kind: "work",
      key: "DL-4",
      section: null,
      clientKey: null,
    })!;
    expect(lands(fromSearch.to, fromSearch.search)).toMatchObject(deal);
  });
});
