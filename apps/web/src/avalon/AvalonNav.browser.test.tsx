import { useAtomValue } from "@effect/atom-react";
import { avalonBarLayout } from "@t3tools/client-runtime/avalon/avalonBar";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  EnvironmentId,
  AvalonChatError,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonSpaceBar,
  type AvalonSpaceSetBarInput,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const target = {
  environmentId: EnvironmentId.make("env-ambermill"),
  orgId: AvalonOrgId.make("org-1"),
};

const hostWith = (connected: boolean): AvalonHost => ({
  _tag: "host",
  environmentId: target.environmentId,
  connected,
  probe: {
    _tag: "ready",
    orgs: { orgs: [], me: [{ orgId: target.orgId, personId: AvalonPersonId.make("person-rhea") }] },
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
};

const fixture = vi.hoisted(() => ({
  directory: null as unknown,
  // The host's setBar: a stale revision or the refusal set for the test fails, else it keeps the bar.
  setBar: async (_: Omit<AvalonSpaceSetBarInput, "orgId">): Promise<{ cause: unknown } | null> =>
    null,
  /** What the host was asked to save, and the words it refuses the next one with. */
  saved: [] as Array<unknown>,
  refuse: null as string | null,
  chief: false,
  owner: null as unknown,
  places: null as unknown,
  ask: vi.fn(async (): Promise<string | null> => null),
}));

// The directory as the host keeps it: a save here, or on another device, is read again.
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const directory = Atom.make({
    spaces: [] as ReadonlyArray<Listed>,
    bar: undefined as unknown,
    answered: true,
  });
  fixture.directory = directory.pipe(Atom.keepAlive);
  const original = await importOriginal();
  const read = Atom.make((get) => {
    const held = get(fixture.directory as typeof directory);
    return held.answered ? AsyncResult.success(held) : AsyncResult.initial();
  });
  const inbox = Atom.make(
    AsyncResult.success({
      value: {
        chats: [{ chatId: "studio", archivedAt: null, unread: 2 }],
        waiting: [
          {
            waitingId: "w-1",
            orgId: "org-1",
            personId: "person-rhea",
            chatId: "studio",
            messageId: "m-1",
            widgetId: null,
            reason: "question",
            createdAt: "2026-11-19T02:30:00.000Z",
            resolvedAt: null,
            resolution: null,
          },
          {
            waitingId: "w-2",
            orgId: "org-1",
            personId: "person-rhea",
            chatId: "studio",
            messageId: "m-2",
            widgetId: null,
            reason: "question",
            createdAt: "2026-11-19T02:31:00.000Z",
            resolvedAt: null,
            resolution: null,
          },
        ],
      },
    }),
  );
  return {
    ...original,
    avalonClient: {
      ...original.avalonClient,
      inbox: () => inbox as never,
      spacesList: () => read as never,
    },
  };
});
vi.mock(import("./avalonNavSpaces"), async (importOriginal) => {
  return {
    ...(await importOriginal()),
    useAvalonNewSpaceAsk: () => (fixture.chief ? fixture.ask : null),
    useAvalonSetBar: () => ({ allowed: true, save: fixture.setBar }),
  };
});
vi.mock(import("./useAvalonSidebarAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonTasksNeedsYou: () => 3,
}));
// The host the nav is drawn for; each test's setup() says whether it is connected.
vi.mock(import("./useAvalonHost"), async (importOriginal) => {
  const host = Atom.make<AvalonHost>({ _tag: "searching" }).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    avalonHostAtom: host,
    useAvalonHost: () => useAtomValue(host),
  };
});
vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const places = Atom.make<AvalonPlaces>({ destinations: [], answered: false }).pipe(
    Atom.keepAlive,
  );
  fixture.places = places;
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  fixture.owner = owner;
  return {
    ...(await importOriginal()),
    avalonPlacesAtom: () => places,
    avalonOwnerLevelHereAtom: (() => owner) as never,
  };
});
// Scheduled is read by this session, so the nav has a utility under its divider.
vi.mock(import("./useAvalonScheduled"), async (importOriginal) => {
  const real = await importOriginal();
  const allowed = Atom.make(true);
  return {
    ...real,
    avalonScheduled: {
      ...real.avalonScheduled,
      listRead: { ...real.avalonScheduled.listRead, permissionAtom: () => allowed },
    },
  } as never;
});
import "~/index.css";
import { AvalonPhoneBar } from "./AvalonPhoneBar";
import { render } from "../../test/render";
import { Sidebar, SidebarInset, SidebarProvider, SidebarTrigger } from "../components/ui/sidebar";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { registerAvalonListCommands } from "./avalonListSwitch";
import { AvalonNav } from "./AvalonNav";
import { avalonHostAtom } from "./useAvalonHost";

fixture.setBar = async ({ scope, rev, tabs }) => {
  const directory = fixture.directory as Atom.Writable<{ spaces: unknown; bar: AvalonSpaceBar }>;
  const held = appAtomRegistry.get(directory);
  fixture.saved.push({ scope, rev, tabs });
  const refusal = fixture.refuse ?? (held.bar[scope].rev === rev ? null : "changed");
  if (refusal !== null)
    return { cause: new AvalonChatError({ reason: "invalid_state", message: refusal }) };
  appAtomRegistry.set(directory, {
    ...held,
    bar: { ...held.bar, [scope]: { rev: rev + 1, tabs } },
  });
  return null;
};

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
    destinations?: AvalonPlaces["destinations"];
  },
) => {
  appAtomRegistry.set(fixture.directory as Atom.Writable<unknown>, {
    spaces: options?.spaces ?? DEFAULT_SPACES,
    bar: options?.bar,
    answered: true,
  });
  appAtomRegistry.set(fixture.places as Atom.Writable<AvalonPlaces>, {
    destinations: options?.destinations ?? ["chats", "tasks", "money", "clients", "files"],
    answered: true,
  });
  fixture.saved = [];
  fixture.refuse = null;
  fixture.chief = options?.chief ?? false;
  fixture.ask.mockClear();
  appAtomRegistry.set(fixture.owner as Atom.Writable<boolean>, options?.seesClients ?? true);
  appAtomRegistry.set(avalonHostAtom as Atom.Writable<AvalonHost>, hostWith(connected));
};

/** Puts back the viewport the test found once it ends, after its screen unmounts. */
const keepViewport = () => {
  const { innerWidth: width, innerHeight: height } = window;
  return { [Symbol.asyncDispose]: () => page.viewport(width, height) };
};

const placesPath = (place: string) => `/avalon/${target.environmentId}/${target.orgId}/${place}`;

describe("AvalonNav in a narrow window", () => {
  it.each(["owner", "member"])(
    "shows the %s's phone tabs and follows navigation only while narrow",
    async (role) => {
      const owner = role === "owner";
      const destinations: AvalonPlaces["destinations"] = owner
        ? ["chats", "tasks", "money", "clients", "files"]
        : ["chats", "tasks", "files"];
      const spaces = owner ? DEFAULT_SPACES : DEFAULT_SPACES.slice(0, 1);
      const bar = {
        personal: { rev: 1, tabs: owner ? ["clients", "money", "tasks"] : null },
        team: { rev: 1, tabs: ["money", "tasks"] },
      };
      const layout = avalonBarLayout({
        destinations,
        spaces,
        bar,
        seesClients: owner,
        shell: null,
      });
      setup(true, { spaces, bar, seesClients: owner, destinations });
      const directory = fixture.directory as Atom.Writable<unknown>;
      appAtomRegistry.set(directory, { spaces: [], bar: undefined, answered: false });
      await using _viewport = keepViewport();
      await page.viewport(360, 740);
      await using screen = await render(
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
            <SidebarInset>
              <AvalonPhoneBar />
            </SidebarInset>
          </SidebarProvider>
        </AppAtomRegistryProvider>,
        { router: placesPath("files") },
      );
      const dock = screen.getByRole("navigation", { name: "Spaces" });
      await expect.element(dock).toBeVisible();
      const reserved = dock.element().clientHeight;
      expect(dock.element().querySelector("a")).toBeNull();
      appAtomRegistry.set(directory, { spaces, bar, answered: true });
      await expect.element(dock.getByRole("link", { name: "Files" })).toBeVisible();
      expect(dock.element().clientHeight).toBe(reserved);
      expect([...dock.element().querySelectorAll("a")].map((a) => a.dataset.avalonTab)).toEqual(
        layout.tabs,
      );
      if (!owner)
        await expect.element(dock.getByRole("link", { name: "Money" })).not.toBeInTheDocument();
      const files = dock.getByRole("link", { name: "Files" });
      await expect.element(files).toHaveAttribute("aria-current", "page");
      const tasks = dock.getByRole("link", { name: "Tasks, 3 need you" });
      await userEvent.click(tasks);
      await vi.waitFor(() =>
        expect(screen.router!.state.location.pathname).toBe(placesPath("space/tasks")),
      );
      await expect.element(tasks).toHaveAttribute("aria-current", "page");
      await expect.element(files).not.toHaveAttribute("aria-current");
      screen.router!.history.back();
      await expect.element(files).toHaveAttribute("aria-current", "page");
      await page.viewport(1200, 844);
      await vi.waitFor(() =>
        expect(screen.container.querySelector("[data-avalon-tab]")).toBeNull(),
      );
    },
  );

  it("is the sidebar sheet's places, and ⌘1 to ⌘5 reach them in the phone's order while it is closed", async () => {
    setup(true);
    await using _viewport = keepViewport();
    await page.viewport(390, 844);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <SidebarProvider>
          <Sidebar>
            <AvalonNav />
          </Sidebar>
          <SidebarTrigger />
        </SidebarProvider>
      </AppAtomRegistryProvider>,
      { router: placesPath("money") },
    );
    using _commands = {
      [Symbol.dispose]: registerAvalonListCommands(screen.router!, appAtomRegistry),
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
      [...nav.element().querySelectorAll("[data-avalon-destination]")].map((link) =>
        link.getAttribute("data-avalon-destination"),
      ),
    ).toEqual(["files", "tasks", "money", "clients"]);
    const topLinks = [...nav.element().querySelectorAll("ul:first-child a")];
    expect(
      topLinks.map(
        (link) =>
          link.getAttribute("data-avalon-page") ?? link.getAttribute("data-avalon-destination"),
      ),
    ).toEqual(["waiting", "files"]);
    await expect.element(nav.getByLabelText("2 waiting on you")).toBeVisible();
    await expect.element(nav.getByLabelText("3 need you")).toBeVisible();

    await userEvent.click(nav.getByRole("link", { name: /Waiting on you/ }));
    await vi.waitFor(() => expect(pathname()).toBe(placesPath("waiting")));
    await vi.waitFor(() => expect(sheetShown()).toBe(false));

    await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    await expect.element(nav).toBeVisible();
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
            <AvalonNav />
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
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    {
      await using screen = await render(
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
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
            <AvalonNav />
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

describe("AvalonNav's Spaces", () => {
  const draw = (place: string) =>
    render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
          </SidebarProvider>
        </ToastProvider>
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
    },
    { id: "studio-desk", name: "Studio desk", dock: true, rev: 1, mine: true, icon: "wrench" },
    { id: "old-desk", name: "Old desk", dock: false, rev: 4, mine: false, archived: true },
  ];
  const spaces = () => page.getByRole("group", { name: "Spaces" });
  /** The rows shown directly above More spaces (pinned first, up to 5). */
  const directNames = () => {
    const names: Array<string | null | undefined> = [];
    for (const item of spaces().element().querySelectorAll("li")) {
      if (item.querySelector("[data-avalon-nav-fold]")) break;
      const link = item.querySelector("a");
      if (link) names.push(link.querySelector("span")?.textContent);
    }
    return names;
  };
  const ROOMY = {
    team: { rev: 0, tabs: null },
    personal: { rev: 2, tabs: ["tasks", "money"] },
  };

  it("does not rebuild missing primary Spaces from a stale places answer", async () => {
    setup(true, {
      seesClients: false,
      spaces: [DEFAULT_SPACES[0]!],
      bar: {
        team: { rev: 1, tabs: ["money", "tasks", "clients"] },
        personal: { rev: 0, tabs: null },
      },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/tasks");
    await expect.element(spaces()).toBeVisible();
    expect(directNames()).toEqual(["Tasks"]);
    expect(spaces().element().textContent).not.toMatch(/Money|Clients/);
    const directory = fixture.directory as Atom.Writable<{
      spaces: readonly Listed[];
      bar: AvalonSpaceBar;
    }>;
    appAtomRegistry.set(directory, { ...appAtomRegistry.get(directory), spaces: DEFAULT_SPACES });
    await expect.element(screen.getByRole("link", { name: "Money" })).toBeVisible();
    expect(directNames()).toEqual(["Money", "Tasks", "Clients"]);
  });

  it("keeps ⌘2 on Tasks when More spaces hides it but Money is pinned", async () => {
    setup(true, {
      spaces: SPACES,
      bar: {
        team: { rev: 1, tabs: ["clients"] },
        personal: { rev: 3, tabs: ["space:proof-studio", "space:money"] },
      },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/proof-studio");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect
      .element(nav.getByRole("button", { name: "More spaces" }))
      .toHaveAttribute("aria-expanded", "false");
    using _commands = {
      [Symbol.dispose]: registerAvalonListCommands(screen.router!, appAtomRegistry),
    };
    await userEvent.keyboard("{Meta>}{Control>}2{/Control}{/Meta}");
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(placesPath("space/tasks")),
    );
  });

  it("lists pinned Spaces first, shows the first 5 directly, puts overflow under More spaces, then utilities", async () => {
    setup(true, {
      spaces: SPACES,
      bar: {
        team: { rev: 1, tabs: ["clients"] },
        personal: { rev: 3, tabs: ["space:proof-studio", "space:money"] },
      },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/proof-studio");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(spaces()).toBeVisible();
    const links = () => [...spaces().element().querySelectorAll("a")];
    const names = () => links().map((link) => link.querySelector("span")?.textContent);
    // Pinned spaces lead the flat list, followed by unpinned spaces up to 5 directly visible.
    expect(names()).toEqual(["Proof studio", "Money", "Tasks", "Clients", "Projects"]);
    const more = nav.getByRole("button", { name: "More spaces" });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    expect(names()).toEqual([
      "Proof studio",
      "Money",
      "Tasks",
      "Clients",
      "Projects",
      "Prospects",
      "Studio desk",
    ]);
    expect(
      [...nav.element().querySelectorAll("[data-avalon-destination]")]
        .filter((link) => !spaces().element().contains(link))
        .map((link) => link.getAttribute("data-avalon-destination")),
    ).toEqual(["files"]);
    expect(nav.element().querySelector('[data-avalon-page="waiting"]')).not.toBeNull();
    const studio = nav.getByRole("link", { name: /Proof studio/ });
    await expect.element(studio).toHaveAttribute("aria-current", "page");
    await expect.element(studio).toHaveAttribute("href", placesPath("space/proof-studio"));
    await expect.element(studio).toHaveAccessibleName(/shared with the team/);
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
      [Symbol.dispose]: registerAvalonListCommands(screen.router!, appAtomRegistry),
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
    await using _viewport = keepViewport();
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
        { id: "projects", name: "Projects", dock: true, rev: 0, mine: false },
        { id: "prospects", name: "Prospects", dock: false, rev: 0, mine: false },
      ],
      bar: { team: { rev: 1, tabs: ["clients"] }, personal: { rev: 0, tabs: null } },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/projects");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(spaces()).toBeVisible();
    const names = () =>
      [...spaces().element().querySelectorAll("a")].map(
        (link) => link.querySelector("span")?.textContent,
      );
    // Clients' pin is the Projects Space that stands for it; Prospects is never theirs. With 3
    // visible spaces (<= 5), all show directly with no More spaces fold.
    expect(directNames()).toEqual(["Projects", "Tasks", "Money"]);
    expect(names()).toEqual(["Projects", "Tasks", "Money"]);
    await expect.element(nav.getByRole("button", { name: "More spaces" })).not.toBeInTheDocument();
    const projects = nav.getByRole("link", { name: /Projects/ });
    await expect.element(projects).toHaveAttribute("data-avalon-destination", "clients");
    await expect.element(projects).toHaveAttribute("href", placesPath("space/projects"));
    expect(
      [...nav.element().querySelectorAll('[aria-current="page"]')].map((one) => one.textContent),
    ).toEqual(["Projects"]);

    using _commands = {
      [Symbol.dispose]: registerAvalonListCommands(screen.router!, appAtomRegistry),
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
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/clients");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    await expect
      .element(nav.getByRole("button", { name: "Archived" }))
      .toHaveAttribute("aria-expanded", "true");
    // Chats' `/avalon` holds every Avalon page, yet is never announced as the page you're on.
    const current = [...nav.element().querySelectorAll('[aria-current="page"]')];
    expect(current.map((one) => one.getAttribute("href"))).toEqual([placesPath("space/clients")]);
    expect(current[0]?.hasAttribute("data-avalon-destination")).toBe(false);
    await expect
      .element(nav.getByRole("link", { name: "Clients" }).first())
      .toHaveAttribute("href", placesPath("clients"));
  });

  it("asks the person's Chief of staff for a new Space from the +, and has no + without one", async () => {
    setup(true, { chief: true });
    await using _viewport = keepViewport();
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

  it("pins a Space from More spaces and unpins one from its own menu, as the phone's bar", async () => {
    setup(true, { spaces: SPACES, bar: ROOMY });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    expect(directNames()).toEqual(["Tasks", "Money", "Clients", "Projects", "Prospects"]);

    await userEvent.click(nav.getByRole("button", { name: "More spaces" }));
    await userEvent.click(nav.getByRole("button", { name: "Actions for Studio desk" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Pin" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Tasks", "Money", "Studio desk", "Clients", "Projects"]),
    );
    expect(fixture.saved).toEqual([
      { scope: "personal", rev: 2, tabs: ["tasks", "money", "space:studio-desk"] },
    ]);

    await userEvent.click(nav.getByRole("button", { name: "Actions for Money" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Unpin" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Tasks", "Studio desk", "Money", "Clients", "Projects"]),
    );
    expect(fixture.saved.at(-1)).toEqual({
      scope: "personal",
      rev: 3,
      tabs: ["tasks", "space:studio-desk"],
    });
    // Unpinned stays accessible in the list and opens from there.
    await userEvent.click(nav.getByRole("link", { name: "Money" }));
    await expect
      .element(nav.getByRole("link", { name: "Money" }))
      .toHaveAttribute("aria-current", "page");
  });

  it("swaps a pin while the bar is full, and shows the host's refusal as it says it", async () => {
    setup(true, {
      spaces: SPACES,
      bar: { team: { rev: 0, tabs: null }, personal: { rev: 0, tabs: null } },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    // First 5 show directly; the rest start folded under More spaces at the bottom.
    expect(directNames()).toEqual(["Tasks", "Money", "Clients", "Projects", "Prospects"]);
    const more = nav.getByRole("button", { name: "More spaces" });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    await expect.element(nav.getByRole("link", { name: "Studio desk" })).toBeVisible();

    await userEvent.click(nav.getByRole("button", { name: "Actions for Proof studio" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Pin in place of" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Money" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Tasks", "Proof studio", "Clients", "Money", "Projects"]),
    );
    expect(fixture.saved).toEqual([
      { scope: "personal", rev: 0, tabs: ["tasks", "space:proof-studio", "clients"] },
    ]);
    await expect.element(more).toHaveAttribute("aria-expanded", "true");

    fixture.refuse = "Choose up to three different places you can open.";
    await userEvent.click(nav.getByRole("button", { name: "Actions for Clients" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Unpin" }));
    await expect
      .element(page.getByText("Choose up to three different places you can open."))
      .toBeVisible();
    expect(directNames()).toEqual(["Tasks", "Proof studio", "Clients", "Money", "Projects"]);
  });

  it("shows a pin made on another device, and opens More spaces on an overflow Space", async () => {
    setup(true, { spaces: SPACES, bar: ROOMY });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("space/studio-desk");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    expect(directNames()).toEqual(["Tasks", "Money", "Clients", "Projects", "Prospects"]);
    await expect
      .element(nav.getByRole("button", { name: "More spaces" }))
      .toHaveAttribute("aria-expanded", "true");
    await expect
      .element(nav.getByRole("link", { name: "Studio desk" }))
      .toHaveAttribute("aria-current", "page");

    appAtomRegistry.set(fixture.directory as Atom.Writable<unknown>, {
      spaces: SPACES,
      bar: { ...ROOMY, personal: { rev: 3, tabs: ["space:studio-desk", "tasks"] } },
      answered: true,
    });
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Studio desk", "Tasks", "Money", "Clients", "Projects"]),
    );
    await expect
      .element(nav.getByRole("link", { name: "Studio desk" }))
      .toHaveAttribute("aria-current", "page");
  });

  it("moves a pinned Space up and down, and goes back to the team's order", async () => {
    setup(true, {
      seesClients: false,
      spaces: [...DEFAULT_SPACES, SPACES.find((space) => space.id === "studio-desk")!],
      bar: {
        team: { rev: 4, tabs: ["clients", "tasks"] },
        personal: { rev: 2, tabs: ["tasks", "money", "space:studio-desk"] },
      },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    expect(directNames()).toEqual(["Tasks", "Money", "Studio desk", "Clients"]);

    await userEvent.click(nav.getByRole("button", { name: "Actions for Studio desk" }));
    await expect
      .element(page.getByRole("menuitem", { name: "Move down" }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.click(page.getByRole("menuitem", { name: "Move up" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Tasks", "Studio desk", "Money", "Clients"]),
    );
    expect(fixture.saved).toEqual([
      { scope: "personal", rev: 2, tabs: ["tasks", "space:studio-desk", "money"] },
    ]);

    // The row's menu opens from the keyboard too.
    nav.getByRole("button", { name: "Actions for Tasks" }).element().focus();
    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByRole("menuitem", { name: "Move down" })).toBeVisible();
    await userEvent.click(page.getByRole("menuitem", { name: "Move down" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Studio desk", "Tasks", "Money", "Clients"]),
    );

    // A member has no say in the team's order, only a way back to it.
    await userEvent.click(nav.getByRole("button", { name: "Arrange your Spaces" }));
    await expect.element(page.getByText("Set to my order")).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("menuitem", { name: "Use team default" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Clients", "Tasks", "Money", "Studio desk"]),
    );
    expect(fixture.saved.at(-1)).toEqual({ scope: "personal", rev: 4, tabs: null });
    await expect
      .element(nav.getByRole("button", { name: "Arrange your Spaces" }))
      .not.toBeInTheDocument();
  });

  it("lets an owner make their order the team's, without a Space only they see, and undo it", async () => {
    setup(true, {
      spaces: SPACES,
      bar: {
        team: { rev: 1, tabs: null },
        personal: { rev: 0, tabs: ["space:studio-desk", "space:proof-studio", "money"] },
      },
    });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await draw("tasks");
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });

    await userEvent.click(nav.getByRole("button", { name: "Arrange your Spaces" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Set to my order" }));
    await expect
      .element(page.getByText("Team default saved without the Spaces only you can see."))
      .toBeVisible();
    expect(fixture.saved).toEqual([
      { scope: "team", rev: 1, tabs: ["space:proof-studio", "money"] },
    ]);
    // Their own bar stays as they arranged it, followed by unpinned spaces up to 5.
    expect(directNames()).toEqual(["Studio desk", "Proof studio", "Money", "Tasks", "Clients"]);

    await userEvent.click(nav.getByRole("button", { name: "Arrange your Spaces" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Restore original order" }));
    await vi.waitFor(() =>
      expect(fixture.saved.at(-1)).toEqual({ scope: "team", rev: 2, tabs: null }),
    );
    await expect.element(page.getByText("Team default saved.", { exact: true })).toBeVisible();
  });
});
