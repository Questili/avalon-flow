import { useAtomValue } from "@effect/atom-react";
import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard, AvalonEngineDraftCard } from "@t3tools/contracts/avalonEngine";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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

const makeSpace = (space: string, name: string, paused = false): AvalonEngineCard => ({
  space,
  name,
  version: 1,
  screens: [{ id: "home", label: name }],
  kinds: [{ kind: space, one: name, many: name, stages: [] }],
  paused,
});

const fixture = vi.hoisted(() => ({
  engine: null as unknown,
  owner: null as unknown,
  waits: {} as Readonly<Record<string, number>>,
}));

vi.mock(import("./useAvalonSidebarAttention"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOpenSpaceWaits: () => ({
    items: [],
    asked: new Map(),
    total: 0,
    bySpace: fixture.waits,
    batches: [],
  }),
}));

vi.mock(import("./engine/avalonEngineHooks"), async (importOriginal) => {
  const engine = Atom.make<{
    readonly spaces: ReadonlyArray<AvalonEngineCard>;
    readonly drafts: ReadonlyArray<AvalonEngineDraftCard>;
  }>({ spaces: [], drafts: [] }).pipe(Atom.keepAlive);
  fixture.engine = engine;
  const waitsMost = Atom.make(["packages", "bookings", "inventory"]);
  const original = await importOriginal();
  return {
    ...original,
    avalonEngineShownAtom: () => engine,
    avalonBarOrderAtom: () => waitsMost,
  };
});

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const original = await importOriginal();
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
    },
  };
});

vi.mock(import("./useAvalonHost"), async (importOriginal) => {
  const host = Atom.make<AvalonHost>({ _tag: "searching" }).pipe(Atom.keepAlive);
  return {
    ...(await importOriginal()),
    avalonHostAtom: host,
    useAvalonHost: () => useAtomValue(host),
  };
});

vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  fixture.owner = owner;
  return {
    ...(await importOriginal()),
    avalonOwnerLevelHereAtom: (() => owner) as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { Sidebar, SidebarInset, SidebarProvider, SidebarTrigger } from "../components/ui/sidebar";
import { ToastProvider } from "../components/ui/toast";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  getEngineNavPrefs,
  setEngineNavPrefs,
} from "./avalonEngineNavPrefs";
import { registerAvalonListCommands } from "./avalonListSwitch";
import { avalonNewSpaceAtom } from "./avalonNavSpaces";
import { AvalonNav } from "./AvalonNav";
import { AvalonPhoneBell, AvalonPhoneBellBack } from "./AvalonPhoneBell";
import { AvalonShellPhoneBar } from "./AvalonShellPhoneBar";
import { avalonHostAtom } from "./useAvalonHost";

const DEFAULT_SPACES: ReadonlyArray<AvalonEngineCard> = [
  makeSpace("bookings", "Bookings"),
  makeSpace("packages", "Packages"),
  makeSpace("inventory", "Inventory", true),
];

const setup = (
  connected: boolean,
  options?: {
    spaces?: ReadonlyArray<AvalonEngineCard>;
    drafts?: ReadonlyArray<AvalonEngineDraftCard>;
  },
) => {
  setEngineNavPrefs(engineNavStorageKey(target, "person-rhea"), EMPTY_ENGINE_NAV_PREFS);
  appAtomRegistry.set(fixture.engine as Atom.Writable<unknown>, {
    spaces: options?.spaces ?? DEFAULT_SPACES,
    drafts: options?.drafts ?? [],
  });
  appAtomRegistry.set(fixture.owner as Atom.Writable<boolean>, true);
  appAtomRegistry.set(avalonHostAtom as Atom.Writable<AvalonHost>, hostWith(connected));
};

const keepViewport = () => {
  const { innerWidth: width, innerHeight: height } = window;
  return { [Symbol.asyncDispose]: () => page.viewport(width, height) };
};

const path = (suffix = "") =>
  suffix === ""
    ? `/avalon/${target.environmentId}/${target.orgId}`
    : `/avalon/${target.environmentId}/${target.orgId}/${suffix}`;

describe("AvalonNav and AvalonShellPhoneBar", () => {
  it("shows Notifications and Files, then engine Spaces with no legacy entries, and works in 390px sheet + shortcuts", async () => {
    setup(true);
    await using _viewport = keepViewport();
    await page.viewport(390, 844);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
            <SidebarInset>
              <SidebarTrigger />
              <AvalonPhoneBell />
              <AvalonPhoneBellBack {...target} />
              <AvalonShellPhoneBar />
            </SidebarInset>
          </SidebarProvider>
        </ToastProvider>
      </AppAtomRegistryProvider>,
      { router: path("files") },
    );
    using _commands = {
      [Symbol.dispose]: registerAvalonListCommands(screen.router!, appAtomRegistry),
    };
    const pathname = () => screen.router!.state.location.pathname;

    // Narrow bottom bar shows Chats, the 2 Spaces that wait most, and Files; Notifications is the bell.
    const dock = screen.getByRole("navigation", { name: "Avalon Flow navigation" });
    await expect.element(dock).toBeVisible();
    expect([...dock.element().querySelectorAll("a")].map((a) => a.dataset.avalonTab)).toEqual([
      "chats",
      "engine:packages",
      "engine:bookings",
      "files",
    ]);
    // What needs this person is the bell's to count; Chats counts what is unread.
    await expect
      .element(screen.getByLabelText("Notifications, 2 waiting on you"))
      .toHaveAttribute("href", path());
    await expect.element(dock.getByRole("link", { name: "Chats, 2 unread" })).toBeVisible();
    // The bell's page goes back to where the bell was; reached any other way, to Chats.
    await expect
      .element(screen.getByRole("link", { name: "Back to chats" }))
      .toHaveAttribute("href", path("chats"));
    await userEvent.click(screen.getByLabelText("Notifications, 2 waiting on you"));
    await vi.waitFor(() => expect(pathname()).toBe(path()));
    await userEvent.click(screen.getByRole("button", { name: "Back", exact: true }));
    await vi.waitFor(() => expect(pathname()).toBe(path("files")));
    const current = () =>
      dock.element().querySelector<HTMLElement>("[aria-current]")?.dataset.avalonTab ?? null;
    for (const [at, tab] of [
      ["files", "files"],
      ["chats", "chats"],
      ["bills", null],
      ["scheduled", null],
      ["engine/packages", "engine:packages"],
    ] as const) {
      await screen.router!.navigate({ to: path(at) });
      await vi.waitFor(() => expect(current()).toBe(tab));
    }

    await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
    const nav = page.getByRole("navigation", { name: "Avalon Flow" });
    await expect.element(nav).toBeVisible();
    const topIds = [...nav.element().querySelectorAll(":scope > ul:first-of-type a")].map((link) =>
      link.getAttribute("data-avalon-page"),
    );
    expect(topIds).toEqual(["home", "files"]);
    // One page, one name: the row says what the bell says.
    await expect.element(nav.getByRole("link", { name: /^Notifications/ })).toBeVisible();
    await expect.element(nav.getByLabelText("2 waiting on you")).toBeVisible();
    expect(nav.element().textContent).not.toMatch(/Tasks|Money|Clients|Deals|Lists/);

    // Paused Space shows Paused badge and opens normally.
    const pausedLink = nav.getByRole("link", { name: /Inventory.*Paused/ });
    await expect.element(pausedLink).toHaveAttribute("data-avalon-space-paused", "true");
    await userEvent.click(pausedLink);
    await vi.waitFor(() => expect(pathname()).toBe(path("engine/inventory")));

    // Shortcuts ⌘1..⌘5 reach Notifications, Files, and visible Spaces even with sheet closed.
    await userEvent.keyboard("{Meta>}{Control>}3{/Control}{/Meta}");
    await vi.waitFor(() => expect(pathname()).toBe(path("engine/bookings")));
    await userEvent.keyboard("{Meta>}{Control>}1{/Control}{/Meta}");
    await vi.waitFor(() => expect(pathname()).toBe(path()));
  });

  it("shows one clear way to start when a company has no Spaces yet", async () => {
    setup(true, { spaces: [], drafts: [] });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
          </SidebarProvider>
        </ToastProvider>
      </AppAtomRegistryProvider>,
      { router: path() },
    );
    const nav = screen.getByRole("navigation", { name: "Avalon Flow" });
    // A wide window names the page as the phone does.
    await expect
      .element(nav.getByRole("link", { name: /^Notifications/ }))
      .toHaveAttribute("href", path());
    const startButton = nav.getByRole("button", { name: "New Space" }).last();
    await expect.element(startButton).toBeVisible();
    await userEvent.click(startButton);
    expect(appAtomRegistry.get(avalonNewSpaceAtom)).not.toBeNull();
    appAtomRegistry.set(avalonNewSpaceAtom, null);
  });

  it("supports personal reorder (menu and Alt+Arrow), Hide for me, Hidden fold, and long list overflow", async () => {
    const many = [
      makeSpace("s1", "Alpha"),
      makeSpace("s2", "Beta"),
      makeSpace("s3", "Gamma"),
      makeSpace("s4", "Delta"),
      makeSpace("s5", "Epsilon"),
      makeSpace("s6", "Zeta"),
      makeSpace("s7", "Eta"),
      makeSpace("s8", "Theta"),
    ];
    setup(true, { spaces: many });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
          </SidebarProvider>
        </ToastProvider>
      </AppAtomRegistryProvider>,
      { router: path() },
    );
    const group = screen.getByRole("group", { name: "Spaces" });
    const directNames = () => {
      const names: string[] = [];
      for (const item of group.element().querySelectorAll("li")) {
        if (item.querySelector("[data-avalon-nav-fold]")) break;
        const text = item.querySelector("a span")?.textContent;
        if (text) names.push(text);
      }
      return names;
    };

    expect(directNames()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]);
    const more = group.getByRole("button", { name: /More Spaces/ });
    await expect.element(more).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(more);
    await expect.element(group.getByRole("link", { name: "Theta" })).toBeVisible();

    // Move Beta up via menu.
    await userEvent.click(group.getByRole("button", { name: "Actions for Beta" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Move up" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Beta", "Alpha", "Gamma", "Delta", "Epsilon", "Zeta"]),
    );

    // Move Beta back down via Alt+ArrowDown keyboard shortcut.
    group.getByRole("link", { name: "Beta" }).element().focus();
    await userEvent.keyboard("{Alt>}{ArrowDown}{/Alt}");
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]),
    );

    // Hide Alpha for me -> appears under Hidden fold and can be restored.
    await userEvent.click(group.getByRole("button", { name: "Actions for Alpha" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Hide for me" }));
    await vi.waitFor(() =>
      // One past the limit is shown, not folded away on its own.
      expect(directNames()).toEqual(["Beta", "Gamma", "Delta", "Epsilon", "Zeta", "Eta", "Theta"]),
    );
    const hiddenFold = group.getByRole("button", { name: /Hidden/ });
    await expect.element(hiddenFold).toBeVisible();
    await userEvent.click(hiddenFold);
    await expect.element(group.getByRole("link", { name: "Alpha" })).toBeVisible();
    await userEvent.click(group.getByRole("button", { name: "Actions for Alpha" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Show in sidebar" }));
    await vi.waitFor(() =>
      expect(directNames()).toEqual(["Alpha", "Beta", "Gamma", "Delta", "Epsilon", "Zeta"]),
    );
  });

  it("draws a Space and what it holds as one row that opens on the first tab, where they stood before", async () => {
    const inside = { space: "cash", name: "Cash" };
    const held = [
      makeSpace("bookings", "Bookings"),
      { ...makeSpace("bills", "Bills"), inside },
      { ...makeSpace("rent", "Rent"), inside },
    ];
    fixture.waits = { bills: 2, rent: 1, bookings: 4 };
    setup(true, { spaces: held });
    // Rent was dragged first while it still had a row of its own.
    const key = engineNavStorageKey(target, "person-rhea");
    setEngineNavPrefs(key, { order: ["rent", "bookings", "bills"], hidden: [] });
    await using _viewport = keepViewport();
    await page.viewport(1280, 800);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <ToastProvider>
          <SidebarProvider>
            <Sidebar>
              <AvalonNav />
            </Sidebar>
          </SidebarProvider>
        </ToastProvider>
      </AppAtomRegistryProvider>,
      { router: path("engine/rent") },
    );
    const group = screen.getByRole("group", { name: "Spaces" });
    const rows = () =>
      [...group.element().querySelectorAll("[data-avalon-engine-space]")].map(
        (row) => row.textContent,
      );
    expect(rows()).toEqual(["Cash", "Bookings"]);
    const cash = group.getByRole("link", { name: /Cash/ });
    await expect.element(cash).toHaveAttribute("href", path("engine/bills"));
    await expect.element(cash).toHaveAttribute("aria-current", "page");
    // Moving the row keeps a place for each Space in it, for when one comes out again.
    await userEvent.click(group.getByRole("button", { name: "Actions for Cash" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Move down" }));
    await vi.waitFor(() => expect(rows()).toEqual(["Bookings", "Cash"]));
    expect(getEngineNavPrefs(key).order).toEqual(["bookings", "cash", "bills", "rent"]);
    fixture.waits = {};
  });
});
