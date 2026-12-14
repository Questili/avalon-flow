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

type Listed = {
  id: string;
  name: string;
  dock: boolean;
  rev: number;
  mine: boolean;
  customized?: true;
  shared?: true;
  archived?: true;
  icon?: string;
  needsYou?: number;
};

const fixture = vi.hoisted(() => ({
  spaces: [] as ReadonlyArray<Listed>,
  bar: undefined as unknown,
  chief: false,
  owner: null as unknown,
  ask: vi.fn(async (): Promise<string | null> => null),
}));

vi.mock(import("./kinNavSpaces"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinNavDirectory: () => ({ spaces: fixture.spaces, bar: fixture.bar }) as never,
  useKinNewSpaceAsk: () => (fixture.chief ? fixture.ask : null),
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
// Scheduled is read by this session, so the nav has a utility under its divider.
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

const DEFAULT_SPACES: ReadonlyArray<Listed> = [
  { id: "tasks", name: "Tasks", dock: true, rev: 0, mine: false },
  { id: "money", name: "Money", dock: true, rev: 0, mine: false, customized: true },
  { id: "clients", name: "Clients", dock: true, rev: 0, mine: false },
];

const setup = (
  connected: boolean,
  options?: {
    spaces?: ReadonlyArray<Listed>;
    bar?: unknown;
    chief?: boolean;
    seesClients?: boolean;
  },
) => {
  fixture.spaces = options?.spaces ?? DEFAULT_SPACES;
  fixture.bar = options?.bar;
  fixture.chief = options?.chief ?? false;
  fixture.ask.mockClear();
  appAtomRegistry.set(fixture.owner as Atom.Writable<boolean>, options?.seesClients ?? true);
  appAtomRegistry.set(kinHostAtom as Atom.Writable<KinHost>, hostWith(connected));
};

const placesPath = (place: string) => `/kin/${target.environmentId}/${target.orgId}/${place}`;

describe("KinNav in a narrow window", () => {
  it("is the sidebar sheet's places, and ⌘1 to ⌘5 reach them in the phone's order while it is closed", async () => {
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
    ).toEqual(["chats", "files", "tasks", "money", "clients"]);
    await expect.element(nav.getByLabelText("2 unread")).toBeVisible();
    await expect.element(nav.getByLabelText("3 need you")).toBeVisible();

    await userEvent.click(nav.getByRole("link", { name: /Tasks/ }));
    await vi.waitFor(() => expect(pathname()).toBe(placesPath("space/tasks")));
    await vi.waitFor(() => expect(sheetShown()).toBe(false));

    // The fifth place is Files, though the sidebar draws it second.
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

describe("KinNav's Spaces", () => {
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
  const SPACES: ReadonlyArray<Listed> = [
    ...DEFAULT_SPACES,
    { id: "projects", name: "Projects", dock: true, rev: 0, mine: false },
    { id: "prospects", name: "Prospects", dock: false, rev: 0, mine: false },
    {
      id: "proof-studio",
      name: "Proof studio",
      dock: true,
      rev: 2,
      mine: false,
      shared: true,
      icon: "stamp",
      needsYou: 2,
    },
    { id: "studio-desk", name: "Studio desk", dock: true, rev: 1, mine: true, icon: "wrench" },
    { id: "old-desk", name: "Old desk", dock: false, rev: 4, mine: false, archived: true },
  ];
  const spaces = () => page.getByRole("group", { name: "Spaces" });

  it("lists every Space in one section, pinned ones first, then the utilities", async () => {
    setup(true, {
      spaces: SPACES,
      bar: {
        team: { rev: 1, tabs: ["clients"] },
        personal: { rev: 3, tabs: ["space:proof-studio", "space:money"] },
      },
    });
    await page.viewport(1280, 800);
    await using screen = await draw("space/proof-studio");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(spaces()).toBeVisible();
    const links = () => [...spaces().element().querySelectorAll("a")];
    // The person's own bar wins over the team's; the rest keep their default order.
    expect(links().map((link) => link.querySelector("span")?.textContent)).toEqual([
      "Proof studio",
      "Money",
      "Tasks",
      "Clients",
      "Projects",
      "Prospects",
      "Studio desk",
    ]);
    expect(
      [...nav.element().querySelectorAll("[data-kin-destination]")]
        .filter((link) => !spaces().element().contains(link))
        .map((link) => link.getAttribute("data-kin-destination")),
    ).toEqual(["chats", "files"]);
    const studio = nav.getByRole("link", { name: /Proof studio/ });
    await expect.element(studio).toHaveAttribute("aria-current", "page");
    await expect.element(studio).toHaveAttribute("href", placesPath("space/proof-studio"));
    await expect.element(studio).toHaveAccessibleName(/shared with the team/);
    await expect.element(nav.getByLabelText("2 need you")).toBeVisible();
    await expect.element(nav.getByLabelText("3 need you")).toBeVisible();
    await expect
      .element(nav.getByRole("link", { name: "Studio desk" }))
      .not.toHaveAccessibleName(/shared/);
    await expect
      .element(nav.getByRole("link", { name: "Prospects" }))
      .toHaveAttribute("href", placesPath("space/prospects"));
    // Distinct icons: the starters' own, and the one each custom Space picked.
    const icons = links().map((link) => link.querySelector("svg")?.getAttribute("class"));
    expect(new Set(icons).size).toBe(icons.length);
    expect(icons.at(-1)).toContain("lucide-wrench");
    // Utilities sit under the divider, never folded away.
    const scheduled = nav.getByRole("link", { name: "Scheduled" });
    await expect.element(scheduled).toBeVisible();
    expect(spaces().element().contains(scheduled.element())).toBe(false);
    expect(nav.element().querySelector('[data-slot="separator"]')).not.toBeNull();

    // Shown in this order, ⌘5 still opens the fifth place, Files, and ⌘2 Tasks.
    using _commands = {
      [Symbol.dispose]: registerKinListCommands(screen.router!, appAtomRegistry),
    };
    await userEvent.keyboard("{Meta>}{Control>}5{/Control}{/Meta}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("files")),
    );
    await userEvent.keyboard("{Meta>}{Control>}2{/Control}{/Meta}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("space/tasks")),
    );
  });

  it("keeps archived Spaces one quiet click away, and open while one is on screen", async () => {
    setup(true, { spaces: SPACES });
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    const archived = nav.getByRole("button", { name: "Archived" });
    await expect.element(archived).toHaveAttribute("aria-expanded", "false");
    await expect.element(nav.getByRole("link", { name: "Old desk" })).not.toBeInTheDocument();
    await userEvent.click(archived);
    await expect
      .element(nav.getByRole("link", { name: "Old desk" }))
      .toHaveAttribute("href", placesPath("space/old-desk"));
    await userEvent.click(archived);
    await expect.element(nav.getByRole("link", { name: "Old desk" })).not.toBeInTheDocument();

    await screen.router!.navigate({ to: placesPath("space/old-desk") });
    await expect.element(archived).toHaveAttribute("aria-expanded", "true");
    await expect
      .element(nav.getByRole("link", { name: "Old desk" }))
      .toHaveAttribute("aria-current", "page");
    await screen.router!.navigate({ to: placesPath("scheduled") });
    await expect.element(archived).toHaveAttribute("aria-expanded", "false");
    await expect
      .element(nav.getByRole("link", { name: "Scheduled" }))
      .toHaveAttribute("aria-current", "page");
  });

  it("folds Clients into Projects for a project lead, as the phone's bar does, with one row selected", async () => {
    setup(true, {
      seesClients: false,
      spaces: [
        DEFAULT_SPACES[0]!,
        DEFAULT_SPACES[1]!,
        { id: "projects", name: "Projects", dock: true, rev: 0, mine: false, needsYou: 1 },
        { id: "prospects", name: "Prospects", dock: false, rev: 0, mine: false },
      ],
      bar: { team: { rev: 1, tabs: ["clients"] }, personal: { rev: 0, tabs: null } },
    });
    await page.viewport(1280, 800);
    await using screen = await draw("space/projects");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(spaces()).toBeVisible();
    const links = [...spaces().element().querySelectorAll("a")];
    // Clients' pin ranks the Projects Space that stands for it; Prospects is never theirs.
    expect(links.map((link) => link.querySelector("span")?.textContent)).toEqual([
      "Projects",
      "Tasks",
      "Money",
    ]);
    const projects = nav.getByRole("link", { name: /Projects/ });
    await expect.element(projects).toHaveAttribute("data-kin-destination", "clients");
    await expect.element(projects).toHaveAttribute("href", placesPath("space/projects"));
    await expect.element(nav.getByLabelText("1 need you")).toBeVisible();
    expect(
      [...nav.element().querySelectorAll('[aria-current="page"]')].map((one) => one.textContent),
    ).toEqual(["Projects1"]);

    using _commands = {
      [Symbol.dispose]: registerKinListCommands(screen.router!, appAtomRegistry),
    };
    await userEvent.keyboard("{Meta>}{Control>}2{/Control}{/Meta}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("space/tasks")),
    );
    // Clients' digit is still the fourth place's, now its Projects.
    await userEvent.keyboard("{Meta>}{Control>}4{/Control}{/Meta}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("space/projects")),
    );
  });

  it("selects only an archived starter on screen, never the place it was once the Space of", async () => {
    setup(true, {
      spaces: [
        DEFAULT_SPACES[0]!,
        { id: "clients", name: "Clients", dock: false, rev: 0, mine: false, archived: true },
      ],
    });
    await page.viewport(1280, 800);
    await using screen = await draw("space/clients");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect
      .element(nav.getByRole("button", { name: "Archived" }))
      .toHaveAttribute("aria-expanded", "true");
    // Chats' `/kin` holds every Kin page, yet is never announced as the page you're on.
    const current = [...nav.element().querySelectorAll('[aria-current="page"]')];
    expect(current.map((one) => one.getAttribute("href"))).toEqual([placesPath("space/clients")]);
    expect(current[0]?.hasAttribute("data-kin-destination")).toBe(false);
    await expect
      .element(nav.getByRole("link", { name: "Clients" }).first())
      .toHaveAttribute("href", placesPath("clients"));
  });

  it("asks the person's Chief of staff for a new Space from the +, and has no + without one", async () => {
    setup(true, { chief: true });
    await page.viewport(1280, 800);
    {
      await using screen = await draw("tasks");
      await userEvent.click(
        screen.getByRole("button", { name: "Ask your Chief of staff for a new Space" }),
      );
      await vi.waitFor(() => expect(fixture.ask).toHaveBeenCalledOnce());
    }
    setup(true);
    await using screen = await draw("tasks");
    await expect.element(screen.getByRole("group", { name: "Spaces" })).toBeVisible();
    await expect.element(screen.getByRole("button", { name: /new Space/ })).not.toBeInTheDocument();
  });
});
