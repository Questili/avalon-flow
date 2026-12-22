import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { redirectCodingToAvalon } from "./avalonNoCode";
import { avalonRootLanding } from "./avalonRootLanding";

const HELPER = "thread:delegated-task:command%3Amcp%3Aa1%3Adelegate-task%3Ab2";

function appRouter(path: string, avalonOnly: boolean) {
  const root = createRootRoute({
    beforeLoad: ({ location }) => redirectCodingToAvalon(location.pathname, avalonOnly),
  });
  const routeTree = root.addChildren([
    createRoute({ getParentRoute: () => root, path: "/avalon" }),
    createRoute({ getParentRoute: () => root, path: "/settings/providers" }),
    createRoute({ getParentRoute: () => root, path: "/settings/worktrees" }),
    createRoute({ getParentRoute: () => root, path: "/$environmentId/$threadId" }),
  ]);
  return createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
}

describe("avalonRootLanding", () => {
  it.each([
    ["/kin", "/avalon"],
    ["/kin/env-1/org-1/chat-1?message=m-1", "/avalon/env-1/org-1/chat-1?message=m-1"],
    ["/kin/invite#org-1.invite-1.s3cret", "/avalon/invite#org-1.invite-1.s3cret"],
  ])("opens the old address %s under today's name", async (old, now) => {
    const root = createRootRoute({
      beforeLoad: ({ location }) => void avalonRootLanding(location),
    });
    const router = createRouter({
      routeTree: root.addChildren([createRoute({ getParentRoute: () => root, path: "/$" })]),
      history: createMemoryHistory({ initialEntries: [old] }),
    });
    await router.load();
    expect(router.state.location.href).toBe(now);
  });
});

describe("redirectCodingToAvalon", () => {
  it("lands an Avalon web app restored on a helper's thread on Avalon's home, naming the thread", async () => {
    const router = appRouter(`/env-1/${encodeURIComponent(HELPER)}`, true);
    await router.load();
    expect(router.state.location.pathname).toBe("/avalon");
    expect(router.state.location.state.avalonStrayThread).toEqual({
      environmentId: "env-1",
      threadId: HELPER,
    });
  });

  it("keeps the app's settings in the Avalon web app", async () => {
    const router = appRouter("/settings/providers", true);
    await router.load();
    expect(router.state.location.pathname).toBe("/settings/providers");
  });

  it("opens Avalon's Settings for a coding settings page in the Avalon web app", async () => {
    const router = appRouter("/settings/worktrees", true);
    await router.load();
    expect(router.state.location.pathname).toBe("/avalon");
    expect(router.state.location.search).toEqual({ settings: "" });
  });

  it("leaves every route as it was in T3 Code's own build", async () => {
    const path = `/env-1/${encodeURIComponent(HELPER)}`;
    const router = appRouter(path, false);
    await router.load();
    expect(router.state.location.pathname).toBe(path);
    expect(router.state.location.state.avalonStrayThread).toBeUndefined();
    const settings = appRouter("/settings/worktrees", false);
    await settings.load();
    expect(settings.state.location.pathname).toBe("/settings/worktrees");
  });
});
