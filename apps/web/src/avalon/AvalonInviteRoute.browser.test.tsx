import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import {
  AVALON_INVITE_APP_ROUTE,
  AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
  AVALON_INVITE_LOOK_ROUTE,
} from "@t3tools/contracts/avalonPeople";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { describe, expect, it, vi } from "vite-plus/test";
import "~/index.css";

import { render } from "../../test/render";
import { Route } from "../routes/avalon.invite";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

const SESSION_STATE_ROUTE = "/api/auth/session";

function inviteRouter() {
  const rootRoute = createRootRoute({ component: Outlet });
  return createRouter({
    routeTree: rootRoute.addChildren([
      // As the generated route tree places it; its options type knows only the app's tree.
      Route.update({
        id: "/avalon/invite",
        path: "/avalon/invite",
        getParentRoute: () => rootRoute,
      } as never),
    ]),
    history: createMemoryHistory({ initialEntries: ["/avalon/invite"] }),
  });
}

function visitInvite(credential: string) {
  const url = window.location.href;
  window.history.replaceState(window.history.state, "", `/avalon/invite#${credential}`);
  return {
    [Symbol.dispose]: () => window.history.replaceState(window.history.state, "", url),
  };
}

// Control the host replies without intercepting the route's module imports.
function inviteHost(options?: {
  readonly session?: () => Response | Promise<Response>;
  readonly look?: () => Response;
}) {
  const accept = Promise.withResolvers<Response>();
  const fetch = window.fetch.bind(window);
  const sessionReply = options?.session ?? (() => Response.json({ authenticated: false }));
  const requests = vi.spyOn(window, "fetch").mockImplementation((input, init) => {
    if (input === SESSION_STATE_ROUTE) return Promise.resolve(sessionReply());
    if (input === AVALON_INVITE_BROWSER_ACCEPT_ROUTE) return accept.promise;
    if (input === AVALON_INVITE_APP_ROUTE)
      return Promise.resolve(Response.json({ appScheme: "kin", companyName: "North Mill" }));
    if (String(input).endsWith(AVALON_INVITE_LOOK_ROUTE))
      return Promise.resolve(options?.look?.() ?? new Response(null, { status: 404 }));
    return fetch(input, init);
  });
  return {
    requests,
    accept,
    [Symbol.dispose]() {
      requests.mockRestore();
      accept.resolve(new Response(null, { status: 400 }));
    },
  };
}

describe("the invite page", () => {
  it("says whose invite it is and spends nothing until Join is pressed", async () => {
    using _link = visitInvite("org.invite.secret");
    using host = inviteHost({
      look: () => Response.json({ companyName: "North Mill", inviterName: "Rhea Kapoor" }),
    });
    const router = inviteRouter();
    // As main.tsx does: nothing is drawn until the first load settles.
    await router.load();
    // The test mounts its own router to exercise the real invite route.
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByRole("heading", { name: "Join North Mill" })).toBeVisible();
    await expect.element(screen.getByText("Rhea Kapoor invited you.")).toBeVisible();
    await expect.element(screen.getByText(window.location.host)).not.toBeVisible();
    expectAvalonScreenAccessible();
    const asked = host.requests.mock.calls.map(
      ([url, init]) => `${String(url)} ${init?.body ?? ""}`,
    );
    expect(asked.some((one) => one.includes("secret"))).toBe(false);
    expect(asked.some((one) => one.startsWith(AVALON_INVITE_BROWSER_ACCEPT_ROUTE))).toBe(false);

    await screen.getByRole("button", { name: "Join" }).click();
    host.accept.resolve(new Response(null, { status: 400 }));
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();
  });

  it("says a used link is used before anyone presses anything", async () => {
    using _link = visitInvite("org.invite.secret");
    using _host = inviteHost({ look: () => new Response(null, { status: 400 }) });
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();
  });

  it("blocks desktop full-access sessions without spending the invite or offering a swap", async () => {
    using _link = visitInvite("owner-guard");
    using host = inviteHost({
      session: () =>
        Response.json({
          authenticated: true,
          permissions: [...AuthStandardClientScopes],
        }),
    });
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("This browser already has full access")).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Open chats" }))
      .toHaveAttribute("href", "/kin");
    expect(screen.getByText("Sign in with this link instead").elements()).toHaveLength(0);
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );
  });

  it("prompts signed-in desktop teammates before switching and sends replace: true only on confirmation", async () => {
    using _link = visitInvite("org.invite.switch");
    using host = inviteHost({
      session: () =>
        Response.json({
          authenticated: true,
          permissions: [`${STORED_ID.prefix}chat`],
        }),
      look: () =>
        Response.json({
          companyName: "North Mill",
          inviterName: "Rhea Kapoor",
          switching: {
            from: "Zoya Sheikh",
            to: "Nina Bose",
            same: false,
            keysMade: 1,
            invitesMade: 2,
          },
        }),
    });
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("You're already in")).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Open chats" }))
      .toHaveAttribute("href", "/kin");
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );

    await screen.getByRole("button", { name: "Sign in with this link instead" }).click();
    await expect
      .element(screen.getByText("Switch this browser from Zoya Sheikh to Nina Bose?"))
      .toBeVisible();
    await expect.element(screen.getByText(/typed here but not sent is removed/)).toBeVisible();
    await expect
      .element(screen.getByText(/keys and unused invite links made in this browser stop working/))
      .toBeVisible();
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );

    host.accept.resolve(new Response(null, { status: 400 }));
    await screen.getByRole("button", { name: "Switch" }).click();
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();

    const acceptCall = host.requests.mock.calls.find(
      ([url]) => url === AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );
    expect(acceptCall).toBeDefined();
    expect(JSON.parse(String(acceptCall?.[1]?.body))).toEqual({
      secret: "org.invite.switch",
      label: "Browser",
      replace: true,
      attempt: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it("shows unreachable with retry when /api/auth/session fails and does not blindly spend the invite", async () => {
    using _link = visitInvite("session-unreachable");
    let attempts = 0;
    using host = inviteHost({
      session: () => {
        attempts += 1;
        return attempts === 1
          ? new Response(null, { status: 503 })
          : Response.json({ authenticated: false });
      },
    });
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await expect.element(screen.getByText("Can't open this invite link")).toBeVisible();
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );

    host.accept.resolve(new Response(null, { status: 400 }));
    await screen.getByRole("button", { name: "Try again" }).click();
    await expect.element(screen.getByText("This invite link no longer works")).toBeVisible();
    expect(attempts).toBe(2);
  });

  it("renders a non-retriable conflict state when the server answers 409", async () => {
    using _link = visitInvite("server-conflict");
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await screen.getByRole("button", { name: "Join" }).click();
    host.accept.resolve(new Response(null, { status: 409 }));
    await expect.element(screen.getByText("You're already in")).toBeVisible();
    await expect
      .element(screen.getByRole("link", { name: "Open chats" }))
      .toHaveAttribute("href", "/kin");
    expect(screen.getByRole("button", { name: "Try again" }).elements()).toHaveLength(0);
  });

  it("is one main landmark, so a screen reader can jump to it", async () => {
    using _link = visitInvite("landmark");
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await screen.getByRole("button", { name: "Join" }).click();
    host.accept.resolve(new Response(null, { status: 409 }));
    await expect.element(screen.getByRole("main").getByText("You're already in")).toBeVisible();
  });

  it("names the company before spending the invite, and offers a phone its app", async () => {
    using _link = visitInvite("company");
    using _phone = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("iPhone");
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });
    // An older host is only asked for the company.
    await expect.element(screen.getByRole("heading", { name: "Join North Mill" })).toBeVisible();
    await expect.element(screen.getByText("Open in the app")).toBeVisible();
    // Before anyone signs in: Avalon Flow's own privacy policy and terms, never T3 Code's.
    await expect
      .element(screen.getByRole("link", { name: "Privacy policy" }))
      .toHaveAttribute("href", "https://app.avalonflow.app/privacy-policy");
    await expect
      .element(screen.getByRole("link", { name: "Terms" }))
      .toHaveAttribute("href", "https://app.avalonflow.app/terms-of-service");
    expect(host.requests.mock.calls.map(([url]) => url)).not.toContain(
      AVALON_INVITE_BROWSER_ACCEPT_ROUTE,
    );
  });

  it("speaks the browser's language to a visitor who never chose one", async () => {
    using _link = visitInvite("first-visit");
    using _languages = vi.spyOn(navigator, "languages", "get").mockReturnValue(["de-DE"]);
    using host = inviteHost();
    const router = inviteRouter();
    await using screen = await render(<RouterProvider router={router} />, { router: false });

    await screen.getByRole("button", { name: "Beitreten" }).click();
    host.accept.resolve(new Response(null, { status: 400 }));
    await expect
      .element(
        screen.getByRole("heading", { name: "Dieser Einladungslink funktioniert nicht mehr" }),
      )
      .toBeVisible();
  });
});
