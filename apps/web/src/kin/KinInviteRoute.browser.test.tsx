import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { KIN_INVITE_APP_ROUTE, KIN_INVITE_BROWSER_ACCEPT_ROUTE } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { render } from "../../test/render";
import { Route } from "../routes/kin.invite";

function inviteRouter() {
  const rootRoute = createRootRoute({ component: Outlet });
  return createRouter({
    routeTree: rootRoute.addChildren([
      // As the generated route tree places it; its options type knows only the app's tree.
      Route.update({
        id: "/kin/invite",
        path: "/kin/invite",
        getParentRoute: () => rootRoute,
      } as never),
    ]),
    history: createMemoryHistory({ initialEntries: ["/kin/invite"] }),
  });
}

function visitInvite(credential: string) {
  const url = window.location.href;
  window.history.replaceState(window.history.state, "", `/kin/invite#${credential}`);
  return {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", url),
  };
}

// Control the host replies without intercepting the route's module imports.
function inviteHost() {
  const accept = Promise.withResolvers<Response>();
  const app = Promise.withResolvers<Response>();
  const fetch = window.fetch.bind(window);
  const requests = vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    if (input === KIN_INVITE_BROWSER_ACCEPT_ROUTE) return accept.promise;
    if (input === KIN_INVITE_APP_ROUTE) return app.promise;
    return fetch(input, init);
  });
  return {
    requests,
    accept,
    app,
    [Symbol.dispose]() {
      requests.mockRestore();
      accept.resolve(new Response(null, { status: 400 }));
      app.resolve(Response.json({ appScheme: null }));
    },
  };
}

describe("the invite page", () => {
  it("says it is joining while the join is under way, then shows how it went", async () => {
    using _link = visitInvite("first");
    using host = inviteHost();
    const router = inviteRouter();
    // The test mounts its own router to exercise the real invite route.
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("Joining your team…")).toBeVisible();

    host.accept.resolve(new Response(null, { status: 400 }));
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();
    expect(screen.getByText("Joining your team…").elements()).toHaveLength(0);
  });

  it("shows the waiting line when mounted the way the app starts, after the router's first load", async () => {
    using _link = visitInvite("first-load");
    using host = inviteHost();
    const router = inviteRouter();
    // As main.tsx does: nothing is drawn until the first load settles.
    await router.load();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("Joining your team…")).toBeVisible();

    host.accept.resolve(new Response(null, { status: 400 }));
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();
  });

  it("on a phone, says only one moment while it asks the host about the app, and joins nothing", async () => {
    using _link = visitInvite("phone");
    using _phone = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("One moment.")).toBeVisible();
    expect(screen.getByText("Joining your team…").elements()).toHaveLength(0);

    host.app.resolve(Response.json({ appScheme: null }));
    await expect.element(screen.getByText("Join your team")).toBeVisible();
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      KIN_INVITE_BROWSER_ACCEPT_ROUTE,
    );
  });

  it("says it is joining in the browser's language to a visitor who never chose one", async () => {
    using _link = visitInvite("first-visit");
    using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("Du trittst deinem Team bei…")).toBeVisible();
    expect(screen.getByText("Joining your team…").elements()).toHaveLength(0);
    host.accept.resolve(new Response(null, { status: 400 }));
    await expect
      .element(
        screen.getByRole("heading", { name: "Dieser Einladungslink funktioniert nicht mehr" }),
      )
      .toBeVisible();
  });
});
