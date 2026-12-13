import { useAtomValue } from "@effect/atom-react";
import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const target = {
  environmentId: EnvironmentId.make("env-ambermill"),
  orgId: KinOrgId.make("org-1"),
};

const hostWith = (connected: boolean): KinHost => ({
  _tag: "host",
  environmentId: target.environmentId,
  connected,
  probe: {
    _tag: "ready",
    orgs: { orgs: [], me: [{ orgId: target.orgId, personId: KinPersonId.make("person-rhea") }] },
  },
});

const fixture = vi.hoisted(() => ({
  spaces: [
    { id: "tasks", name: "Tasks", dock: true, rev: 0, mine: false },
    { id: "money", name: "Money", dock: true, rev: 0, mine: false, customized: true },
    { id: "clients", name: "Clients", dock: true, rev: 0, mine: false },
  ] as ReadonlyArray<{
    id: string;
    name: string;
    dock: boolean;
    rev: number;
    mine: boolean;
    customized?: true;
  }>,
  owner: null as unknown,
}));

vi.mock(import("./useKinSpace"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinSpaces: () => fixture.spaces as never,
}));
vi.mock(import("./useKinAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinTasksNeedsYou: () => 3,
}));
// The host the nav is drawn for; each test's setup() says whether it is connected.
vi.mock(import("./useKinHost"), async (importOriginal) => {
  const host = Atom.make<KinHost>({ _tag: "searching" }).pipe(Atom.keepAlive);
  return { ...(await importOriginal()), kinHostAtom: host, useKinHost: () => useAtomValue(host) };
});
vi.mock(import("./kinPlacesAtom"), async (importOriginal) => {
  const places = Atom.make({
    destinations: ["chats", "tasks", "money", "clients", "files"] as const,
    answered: true,
  });
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  fixture.owner = owner;
  return {
    ...(await importOriginal()),
    kinPlacesAtom: () => places,
    kinOwnerLevelHereAtom: (() => owner) as never,
  };
});
// Scheduled is read by this session, so the nav has a page to fold under More.
vi.mock(import("./useKinScheduled"), async (importOriginal) => {
  const real = await importOriginal();
  const allowed = Atom.make(true);
  return {
    ...real,
    kinScheduled: {
      ...real.kinScheduled,
      listRead: { ...real.kinScheduled.listRead, permissionAtom: () => allowed },
    },
  } as never;
});
vi.mock(import("./kinListSwitch"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinInboxUnreadAtom: Atom.family((_: EnvironmentId) => Atom.make(2)),
}));

import "~/index.css";
import { render } from "../../test/render";
import { Sidebar, SidebarProvider, SidebarTrigger } from "../components/ui/sidebar";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { registerKinListCommands } from "./kinListSwitch";
import { KinNav } from "./KinNav";
import { kinHostAtom } from "./useKinHost";

const DEFAULT_SPACES = [
  { id: "tasks", name: "Tasks", dock: true, rev: 0, mine: false },
  { id: "money", name: "Money", dock: true, rev: 0, mine: false, customized: true as const },
  { id: "clients", name: "Clients", dock: true, rev: 0, mine: false },
];

const setup = (
  connected: boolean,
  options?: { spaces?: typeof fixture.spaces; seesClients?: boolean },
) => {
  fixture.spaces = options?.spaces ?? DEFAULT_SPACES;
  appAtomRegistry.set(fixture.owner as Atom.Writable<boolean>, options?.seesClients ?? true);
  appAtomRegistry.set(kinHostAtom as Atom.Writable<KinHost>, hostWith(connected));
};

const placesPath = (place: string) => `/kin/${target.environmentId}/${target.orgId}/${place}`;

describe("KinNav in a narrow window", () => {
  it("is the sidebar sheet's places, and ⌘1 to ⌘5 still reach them while it is closed", async () => {
    setup(true);
    await page.viewport(390, 844);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar>
            <KinNav />
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: placesPath("money") },
    );
    using _commands = {
      [Symbol.dispose]: registerKinListCommands(screen.router!, appAtomRegistry),
    };
    const pathname = () => screen.router!.state.location.pathname;
    const sheet = () => document.querySelector('[data-mobile="true"][data-sidebar="sidebar"]');
    // Closed, the sheet stays mounted but hidden, out of the accessibility tree.
    const sheetShown = () => sheet()?.checkVisibility() ?? false;

    await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    const nav = page.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(nav).toBeVisible();
    expect(sheet()?.contains(nav.element())).toBe(true);
    expect(document.querySelectorAll('nav[aria-label="Avalon Flow"]')).toHaveLength(1);
    expect(
      [...nav.element().querySelectorAll("[data-kin-destination]")].map((link) =>
        link.getAttribute("data-kin-destination"),
      ),
    ).toEqual(["chats", "tasks", "money", "clients", "files"]);
    await expect.element(nav.getByLabelText("2 unread")).toBeVisible();
    await expect.element(nav.getByLabelText("3 need you")).toBeVisible();

    await userEvent.click(nav.getByRole("link", { name: /Tasks/ }));
    await vi.waitFor(() => expect(pathname()).toBe(placesPath("space/tasks")));
    await vi.waitFor(() => expect(sheetShown()).toBe(false));

    await userEvent.keyboard("{Meta>}{Control>}5{/Control}{/Meta}");
    await vi.waitFor(() => expect(pathname()).toBe(placesPath("files")));
    await vi.waitFor(() => expect(sheetShown()).toBe(false));
  });

  it("keeps the places and the last Tasks count while the host is offline", async () => {
    setup(false);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar>
            <KinNav />
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: placesPath("files") },
    );
    await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    const nav = page.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(nav).toBeVisible();
    await expect.element(nav.getByLabelText("3 need you")).toBeVisible();
    await userEvent.click(nav.getByRole("link", { name: /Clients/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("space/clients")),
    );
  });

  it("falls back to place paths on an old host or for a CRM-limited project-only viewer", async () => {
    setup(true, { spaces: [] });
    await page.viewport(1280, 800);
    {
      await using screen = await render(
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <Sidebar>
              <KinNav />
            </Sidebar>
          </SidebarProvider>
        </AppAtomRegistryProvider>,
        { router: placesPath("tasks") },
      );
      const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
      await expect.element(nav.getByLabelText("3 need you")).toBeVisible();
      await expect
        .element(nav.getByRole("link", { name: /Tasks/ }))
        .toHaveAttribute("href", placesPath("tasks"));
      await expect
        .element(nav.getByRole("link", { name: /Money/ }))
        .toHaveAttribute("href", placesPath("money"));
      await expect
        .element(nav.getByRole("link", { name: /Clients/ }))
        .toHaveAttribute("href", placesPath("clients"));
    }

    setup(true, { seesClients: false });
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar>
            <KinNav />
          </Sidebar>
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: placesPath("clients") },
    );
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect
      .element(nav.getByRole("link", { name: /Tasks/ }))
      .toHaveAttribute("href", placesPath("space/tasks"));
    await expect
      .element(nav.getByRole("link", { name: /Clients/ }))
      .toHaveAttribute("href", placesPath("clients"));
  });
});

describe("KinNav's More", () => {
  const draw = (place: string) =>
    render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar>
            <KinNav />
          </Sidebar>
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: placesPath(place) },
    );

  it("folds the less used pages away until it is opened, and folds them again", async () => {
    setup(true);
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    const more = nav.getByRole("button", { name: "More" });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await expect.element(nav.getByRole("link", { name: "Scheduled" })).not.toBeInTheDocument();
    await userEvent.click(more);
    await expect.element(more).toHaveAttribute("aria-expanded", "true");
    expect(nav.element().querySelectorAll("[data-kin-space]")).toHaveLength(3);
    await expect
      .element(nav.getByRole("link", { name: /Tasks/ }))
      .toHaveAttribute("href", placesPath("space/tasks"));
    await expect
      .element(nav.getByRole("link", { name: "Money" }))
      .toHaveAttribute("href", placesPath("space/money"));
    await expect
      .element(nav.getByRole("link", { name: "Clients" }))
      .toHaveAttribute("href", placesPath("space/clients"));
    await expect.element(nav.getByRole("link", { name: "Scheduled" })).toBeVisible();
    await userEvent.click(more);
    await expect.element(nav.getByRole("link", { name: "Scheduled" })).not.toBeInTheDocument();

    await screen.router!.navigate({ to: placesPath("scheduled") });
    await expect.element(more).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(nav.getByRole("link", { name: "Scheduled" }))
      .toHaveAttribute("aria-current", "page");
    await userEvent.click(more);
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await screen.router!.navigate({ to: placesPath("chats") });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    screen.router!.history.back();
    await expect
      .element(nav.getByRole("link", { name: "Scheduled" }))
      .toHaveAttribute("aria-current", "page");
  });

  it("stays open on one of its own pages, showing that page as current", async () => {
    setup(true);
    await page.viewport(1280, 800);
    await using screen = await draw("scheduled");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect
      .element(nav.getByRole("button", { name: "More" }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(nav.getByRole("link", { name: "Scheduled" }))
      .toHaveAttribute("aria-current", "page");
  });
});
