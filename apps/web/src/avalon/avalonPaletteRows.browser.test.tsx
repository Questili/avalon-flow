import type { AvalonDestination } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import { AsyncResult, type Atom } from "effect/reactivity";
import { EnvironmentId, AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const target = {
  environmentId: EnvironmentId.make("env-ambermill"),
  orgId: AvalonOrgId.make("org-ambermill"),
};
const chief = AvalonAgentId.make("agent-chief");

const groupsSeen = vi.hoisted(() => ({
  values: [] as Array<ReadonlyArray<string>>,
  /** The shortcut each row last showed, by the row's value. */
  shortcuts: new Map<string, string | undefined>(),
}));
const placesSeen = vi.hoisted(() => ({ atom: null as unknown, owner: null as unknown }));
const spacesSeen = vi.hoisted(() => ({ atom: null as unknown }));
vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const places = Atom.make<AvalonPlaces>({ destinations: [], answered: true }).pipe(Atom.keepAlive);
  placesSeen.atom = places;
  // Whether the viewer runs the company; a test makes them a teammate.
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  placesSeen.owner = owner;
  return {
    ...(await importOriginal()),
    avalonPlacesAtom: () => places,
    avalonOwnerLevelHereAtom: (() => owner) as never,
  };
});

vi.mock(import("./AvalonNewLeadButton"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonNewLeadTarget: () => ({ ...target, lead: null }),
}));
vi.mock(import("./avalonAgentPageLink"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonPaletteAgents: () =>
    [
      {
        agentId: chief,
        name: "Chief of staff",
        domain: "operations",
        ownerChatId: AvalonChatId.make("chat-chief"),
      },
    ] as never,
}));
const grants = vi.hoisted(() => ({ atom: null as unknown }));
const fixture = vi.hoisted(() => {
  const chat = (chatId: string, kind: "direct" | "group", title: string | null) => ({
    chatId,
    orgId: "org-ambermill",
    kind,
    title,
    teamId: null,
    createdAt: "2026-11-08T09:00:00.000Z",
    archivedAt: null,
    lastMessageAt: null,
    members: [
      { principal: { _tag: "person", personId: "rhea" }, role: "member", leftAt: null },
      ...(kind === "direct"
        ? [{ principal: { _tag: "agent", agentId: "agent-chief" }, role: "member", leftAt: null }]
        : []),
    ],
    lastMessage: null,
    unread: 0,
  });
  return {
    host: {
      _tag: "host",
      environmentId: "env-ambermill",
      connected: true,
      probe: {
        _tag: "ready",
        orgs: {
          orgs: [
            {
              orgId: "org-ambermill",
              agents: [{ agentId: "agent-chief", displayName: "Chief of staff", retired: false }],
            },
          ],
          me: [{ orgId: "org-ambermill", personId: "rhea" }],
        },
      },
    },
    chats: [chat("chat-chief", "direct", null), chat("chat-launch-room", "group", "Launch room")],
    message: {
      chatId: "chat-launch-room",
      messageId: "message-tiles",
      chat: "Launch room",
      author: "Zoya",
      at: "2026-11-07T09:00:00.000Z",
      excerpt: "The tiles arrive on Friday",
    },
    /** What the host says of the viewer: null until it answers. */
    me: null as unknown,
  };
});
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonAccessMeAt: () => fixture.me as never,
}));
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHost: () => fixture.host as never,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  const inbox = Atom.make(AsyncResult.success({ value: { chats: fixture.chats, waiting: [] } }));
  const spaces = Atom.make(AsyncResult.success({ spaces: [] as Array<unknown> })).pipe(
    Atom.keepAlive,
  );
  spacesSeen.atom = spaces;
  // What the host lets this person start; off, as for T3's own palette tests.
  const granted = Atom.make(false).pipe(Atom.keepAlive);
  const canListRules = Atom.make(true);
  grants.atom = granted;
  const leads = Atom.make(
    AsyncResult.success({ leads: [{ agentId: "agent-chief", domain: "finance" }], contacts: [] }),
  );
  const gated = <Command extends object>(command: Command) => ({
    ...command,
    permissionAtom: () => granted,
  });
  return {
    ...actual,
    avalonClient: {
      ...actual.avalonClient,
      inbox: () => inbox,
      spacesList: () => spaces,
      leads: () => leads,
      workRead: gated(actual.avalonClient.workRead),
      search: {
        ...actual.avalonClient.search,
        // As the host: messages only for a client that asks for them.
        run: (_registry: unknown, { input }: { input: { text: string; messages?: true } }) =>
          Effect.succeed({
            hits: [],
            messages:
              input.messages === true && input.text === "tiles" ? [fixture.message] : undefined,
          }),
      },
      workCreate: gated(actual.avalonClient.workCreate),
      workNewInvoice: gated(actual.avalonClient.workNewInvoice),
      workNewExpense: gated(actual.avalonClient.workNewExpense),
      billsAdd: gated(actual.avalonClient.billsAdd),
      bankSendersList: gated(actual.avalonClient.bankSendersList),
      billSendersList: gated(actual.avalonClient.billSendersList),
      mailRulesList: { ...actual.avalonClient.mailRulesList, permissionAtom: () => canListRules },
      mailRuleResume: gated(actual.avalonClient.mailRuleResume),
      inviteCreate: gated(actual.avalonClient.inviteCreate),
    } as never,
  };
});
vi.mock(import("../components/CommandPalette.logic"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    filterCommandPaletteGroups: (input) => {
      const items = input.activeGroups.flatMap((group) => group.items);
      groupsSeen.values.push(items.map((item) => item.value));
      for (const item of items) {
        groupsSeen.shortcuts.set(
          item.value,
          item.kind === "action" ? item.shortcutCommand : undefined,
        );
      }
      return actual.filterCommandPaletteGroups(input);
    },
  };
});

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import { CommandPalette } from "../components/CommandPalette";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { avalonTeamAddRequestAtom } from "./avalonTeamForm";

const chatsPath = `/avalon/${target.environmentId}/${target.orgId}/chat-chief`;
const AVALON_ROWS =
  /^(Chats|Tasks|Money|Clients|Files|Numbers|Projects|Lists|Dates|Go to)\b|: model, character/;

function setup(
  destinations: ReadonlyArray<AvalonDestination>,
  spaces: ReadonlyArray<{
    id: string;
    name: string;
    dock: boolean;
    customized?: true;
    archived?: true;
  }> = [],
) {
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  groupsSeen.values = [];
  groupsSeen.shortcuts.clear();
  fixture.me = null;
  fixture.host.connected = true;
  appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, true);
  appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, false);
  appAtomRegistry.set(avalonTeamAddRequestAtom, false);
  appAtomRegistry.set(
    spacesSeen.atom as Atom.Writable<unknown>,
    AsyncResult.success({ spaces: spaces.map((one) => ({ ...one, rev: 1, mine: false })) }),
  );
  appAtomRegistry.set(placesSeen.atom as Atom.Writable<AvalonPlaces>, {
    destinations,
    answered: true,
  });
}

async function renderPalette(path = chatsPath) {
  const screen = await render(
    <AppAtomRegistryProvider>
      <CommandPalette>{null}</CommandPalette>
    </AppAtomRegistryProvider>,
    { router: path },
  );
  openCommandPalette();
  await expect.element(page.getByRole("option", { name: /^Chats:/ })).toBeVisible();
  return screen;
}

// The shortcut sign follows the platform; CI runs on Linux.
const onMac = () => vi.spyOn(Navigator.prototype, "platform", "get").mockReturnValue("MacIntel");

const avalonRowNames = () =>
  page
    .getByRole("option")
    .elements()
    .map((option) => option.textContent ?? "")
    .filter((text) => AVALON_ROWS.test(text));

describe("Avalon's rows in the command palette", () => {
  it("offers the owner each place once, with its shortcut, and no two rows share a value", async () => {
    setup(["chats", "tasks", "money", "clients", "files"]);
    using _mac = onMac();
    await using _screen = await renderPalette();

    expect(avalonRowNames()).toEqual([
      "Chats: your agents, rooms and people⌘1",
      "Tasks: what's open and who has it⌘2",
      "Money: who owes you, what came in and what went out⌘3",
      "Clients: who you work for, their projects and contacts⌘4",
      "Files: every document and file, in its folder⌘5",
      "Projects: how each one is going",
      "Dates: everything due, across every list",
      "Chief of staff: model, character and settings",
    ]);
    const roots = groupsSeen.values.at(-1) ?? [];
    expect(roots.length).toBeGreaterThan(0);
    expect(roots.filter((value, index) => roots.indexOf(value) !== index)).toEqual([]);

    // A word the old descriptive row was found by still finds the one Money row.
    await userEvent.type(page.getByRole("combobox"), "invoices");
    await expect.element(page.getByRole("option", { name: /^Money: who owes you/ })).toBeVisible();
  });

  it("offers a teammate without Money no Money but their calendars on Dates, and Projects opens its tab", async () => {
    setup(["chats", "tasks", "clients", "files"]);
    using _mac = onMac();
    await using screen = await renderPalette();

    const names = avalonRowNames();
    expect(names.some((name) => name.startsWith("Money"))).toBe(false);
    expect(names).toContain("Dates: your calendars");
    expect(names.some((name) => name.startsWith("Numbers"))).toBe(false);
    expect(names).toContain("Clients: who you work for, their projects and contacts⌘3");
    expect(names).toContain("Projects: how each one is going");
    // Lists sit beside Money: without it, only lists the company shares open, and there are none.
    expect(names).not.toContain("Lists: everything your agents keep track of");

    await userEvent.click(page.getByRole("option", { name: /^Projects: how each one is going/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/clients?tab=projects`,
      ),
    );
  });

  it("finds a chat by its name and opens it, ahead of the agent's settings", async () => {
    setup(["chats", "tasks"]);
    await using screen = await renderPalette();

    await userEvent.type(page.getByRole("combobox"), "Chief of staff");
    await expect.element(page.getByRole("option", { name: /^Chief of staffChat$/ })).toBeVisible();
    const found = page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent ?? "");
    expect(found.indexOf("Chief of staffChat")).toBeLessThan(
      found.indexOf("Chief of staff: model, character and settings"),
    );

    await userEvent.clear(page.getByRole("combobox"));
    await userEvent.type(page.getByRole("combobox"), "Launch room");
    await userEvent.click(page.getByRole("option", { name: /^Launch roomChat$/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/chat-launch-room`,
      ),
    );
  });

  it("finds a message by its words, says who wrote it, where and when, and opens the chat at it", async () => {
    setup(["chats", "tasks"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    await using screen = await renderPalette();

    await userEvent.type(page.getByRole("combobox"), "tiles");
    await userEvent.click(
      page.getByRole("option", {
        name: /^The tiles arrive on Friday\s*Zoya · Launch room · .*Nov/,
      }),
    );
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/chat-launch-room?message=message-tiles`,
      ),
    );
  });

  it("over Avalon lists only Avalon's commands and the shared ones, and Open settings opens Avalon's", async () => {
    setup(["chats", "tasks"]);
    await using screen = await renderPalette();

    expect(groupsSeen.values.at(-1)).toEqual([
      "action:avalon-chats",
      "action:avalon-tasks",
      "action:avalon-dates",
      "action:avalon-agent:agent-chief",
      "action:avalon-guides",
      "action:workspace-focus:1",
      "action:workspace-focus:-1",
      "action:settings",
      "action:change-theme",
      "action:change-appearance",
    ]);
    await userEvent.type(page.getByRole("combobox"), "Open settings");
    await userEvent.click(page.getByRole("option", { name: /^Open settings/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(`${chatsPath}?settings=`),
    );
  });

  it("leaves workspace focus out of the Avalon Flow desktop window", async () => {
    setup(["chats", "tasks"]);
    vi.stubGlobal("avalonDesktopWindow", true);
    try {
      await using _screen = await renderPalette();
      const actions = groupsSeen.values.at(-1);
      expect(actions).toContain("action:settings");
      expect(actions).not.toContain("action:workspace-focus:1");
      expect(actions).not.toContain("action:workspace-focus:-1");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("over a coding page puts Avalon's commands after Open usage and keeps the palette's own", async () => {
    setup(["chats", "tasks"]);
    await using screen = await renderPalette("/usage");

    expect(groupsSeen.values.at(-1)).toEqual([
      "action:open-file-picker",
      "action:search-project-contents",
      "action:add-project",
      "action:change-theme",
      "action:change-appearance",
      "action:theme-editor",
      "action:use-in-another-app",
      "action:usage",
      "action:avalon-chats",
      "action:avalon-tasks",
      "action:avalon-dates",
      "action:avalon-switch-list",
      "action:avalon-agent:agent-chief",
      "action:avalon-guides",
      "action:workspace-focus:1",
      "action:workspace-focus:-1",
      "action:settings",
    ]);
    await userEvent.type(page.getByRole("combobox"), "Open settings");
    await userEvent.click(page.getByRole("option", { name: /^Open settings/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname.startsWith("/settings")).toBe(true),
    );
  });

  it("does not offer primary Spaces missing from a newer directory", async () => {
    setup(["chats", "tasks", "money", "clients", "files"]);
    appAtomRegistry.set(
      spacesSeen.atom as Atom.Writable<unknown>,
      AsyncResult.success({
        spaces: [{ id: "tasks", name: "Tasks", rev: 0, mine: false, dock: true }],
        bar: { team: { rev: 1, tabs: ["money", "clients"] }, personal: { rev: 0, tabs: null } },
      }),
    );
    await using _screen = await renderPalette();
    const values = groupsSeen.values.at(-1) ?? [];
    expect(values).toContain("action:avalon-tasks");
    expect(values).not.toContain("action:avalon-money");
    expect(values).not.toContain("action:avalon-clients");
  });

  it("opens any available primary Space from the one primary command regardless of customized", async () => {
    setup(
      ["chats", "tasks", "clients"],
      [
        { id: "tasks", name: "Tasks", dock: true },
        { id: "clients", name: "Clients", dock: true },
      ],
    );
    {
      await using screen = await renderPalette();
      const values = groupsSeen.values.at(-1) ?? [];
      expect(values).toContain("action:avalon-tasks");
      expect(values).not.toContain("action:avalon-space-tasks");
      expect(values).toContain("action:avalon-clients");
      expect(values).not.toContain("action:avalon-space-clients");
      await userEvent.type(page.getByRole("combobox"), "tasks");
      await userEvent.click(page.getByRole("option", { name: /^Tasks:/ }));
      await vi.waitFor(() =>
        expect(screen.router!.state.location.pathname).toBe(
          `/avalon/${target.environmentId}/${target.orgId}/space/tasks`,
        ),
      );
    }

    setup(["chats", "tasks"], [{ id: "tasks", name: "Team work", dock: false, customized: true }]);
    {
      await using screen = await renderPalette();
      const values = groupsSeen.values.at(-1) ?? [];
      expect(values).toContain("action:avalon-tasks");
      expect(values).not.toContain("action:avalon-space-tasks");
      await userEvent.type(page.getByRole("combobox"), "tasks");
      await userEvent.click(page.getByRole("option", { name: /^Team work/ }));
      await vi.waitFor(() =>
        expect(screen.router!.state.location.pathname).toBe(
          `/avalon/${target.environmentId}/${target.orgId}/space/tasks`,
        ),
      );
    }

    // A CRM-limited project-only teammate keeps the project-only Clients fallback.
    setup(
      ["chats", "tasks", "clients"],
      [
        { id: "tasks", name: "Tasks", dock: true },
        { id: "clients", name: "Clients", dock: true },
      ],
    );
    appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, false);
    fixture.me = { places: { clients: false } };
    await using screen = await renderPalette();
    await userEvent.type(page.getByRole("combobox"), "clients");
    await userEvent.click(page.getByRole("option", { name: /^Clients:/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/clients`,
      ),
    );
  });

  it("gives a project lead one Projects row on Clients' shortcut, and no Prospects", async () => {
    setup(
      ["chats", "tasks", "clients", "files"],
      [
        { id: "tasks", name: "Tasks", dock: true },
        { id: "projects", name: "Projects", dock: true },
        { id: "prospects", name: "Prospects", dock: false },
      ],
    );
    appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, false);
    fixture.me = { places: { clients: false } };
    using _mac = onMac();
    await using screen = await renderPalette();

    expect(avalonRowNames().filter((name) => /^(Clients|Projects|Files)/.test(name))).toEqual([
      "Projects⌘3",
      "Files: every document and file, in its folder⌘4",
    ]);
    const values = groupsSeen.values.at(-1) ?? [];
    expect(values).toContain("action:avalon-clients");
    expect(values).not.toContain("action:avalon-space-projects");
    expect(values).not.toContain("action:avalon-space-prospects");
    expect(values).not.toContain("action:avalon-projects");

    await userEvent.type(page.getByRole("combobox"), "blocked");
    await userEvent.click(page.getByRole("option", { name: /^Projects/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/space/projects`,
      ),
    );
  });

  it("offers Clients' Projects tab only where its address keeps it", async () => {
    // With the Clients Space drawing Clients, the tab's address would land on that Space.
    setup(
      ["chats", "clients"],
      [
        { id: "clients", name: "Clients", dock: true },
        { id: "projects", name: "Projects", dock: false, archived: true },
      ],
    );
    await using _screen = await renderPalette();
    const values = groupsSeen.values.at(-1) ?? [];
    expect(values).toContain("action:avalon-clients");
    expect(values).not.toContain("action:avalon-projects");
    expect(values).toContain("action:avalon-space-projects");
  });

  it("finds Prospects by the word deals even when it isn't docked, and opens it", async () => {
    setup(["chats", "clients"], [{ id: "prospects", name: "Prospects", dock: false }]);
    await using screen = await renderPalette();

    await userEvent.type(page.getByRole("combobox"), "deals");
    await userEvent.click(page.getByRole("option", { name: /^Prospects/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/space/prospects`,
      ),
    );
  });

  it("offers what the host lets this person start, and each opens its form by its address", async () => {
    setup(["chats", "tasks", "money"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    await using screen = await renderPalette();

    const values = groupsSeen.values.at(-1) ?? [];
    expect(values.filter((value) => value.startsWith("action:avalon-new-"))).toEqual([
      "action:avalon-new-task",
      "action:avalon-new-invoice",
      "action:avalon-new-expense",
      "action:avalon-new-bills",
    ]);

    await userEvent.click(page.getByRole("option", { name: /^New invoice/ }));
    const money = `/avalon/${target.environmentId}/${target.orgId}/money`;
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(`${money}?open=invoice`),
    );

    openCommandPalette();
    await userEvent.click(page.getByRole("option", { name: /^New task/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/tasks?open=new`,
      ),
    );
  });

  it("shows New's keys on New task over Avalon alone: over the coding threads they start a thread", async () => {
    setup(["chats", "tasks"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    {
      await using _screen = await renderPalette();
      expect(groupsSeen.shortcuts.get("action:avalon-new-task")).toBe("chat.new");
    }
    groupsSeen.shortcuts.clear();
    await using _screen = await renderPalette("/usage");
    expect(groupsSeen.shortcuts.has("action:avalon-new-task")).toBe(true);
    expect(groupsSeen.shortcuts.get("action:avalon-new-task")).toBeUndefined();
  });

  it("offers no form its page wouldn't open: no task while the host is away, no money before a country", async () => {
    setup(["chats", "tasks", "money"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    fixture.host.connected = false;
    fixture.me = { countryNeeded: true };
    await using _screen = await renderPalette();
    expect((groupsSeen.values.at(-1) ?? []).filter((value) => /avalon-new-/.test(value))).toEqual(
      [],
    );
  });

  it("keeps personal Connections searchable without offering company mail controls", async () => {
    setup(["chats"]);
    appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, false);
    await using _screen = await renderPalette();
    await userEvent.type(page.getByRole("combobox"), "connections");
    await expect
      .element(page.getByRole("option", { name: /^Connections.*Settings/ }))
      .toBeVisible();
    const company = ["Bank alert addresses", "Billing senders", "Mail rules"].map((name) =>
      page.getByRole("option", { name: new RegExp(`^${name}.*Settings`) }),
    );
    for (const row of company) await expect.element(row).not.toBeInTheDocument();

    appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, true);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    for (const row of company) await expect.element(row).toBeVisible();
  });

  it("finds Deal stages only for someone Settings lists Deals for", async () => {
    setup(["chats", "tasks"]);
    appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, false);
    await using _screen = await renderPalette();
    const dealStages = page.getByRole("option", { name: /^Pipeline stages.*Settings · Prospects/ });

    // A teammate without Clients has no Deals page in Settings; their own Profile is still found.
    await userEvent.type(page.getByRole("combobox"), "deal stages");
    await expect.element(dealStages).not.toBeInTheDocument();
    await userEvent.clear(page.getByRole("combobox"));
    await userEvent.type(page.getByRole("combobox"), "quiet hours");
    await expect.element(page.getByRole("option", { name: /^Quiet hours/ })).toBeVisible();
    await expect.element(dealStages).not.toBeInTheDocument();

    fixture.me = { places: { clients: true } };
    await userEvent.clear(page.getByRole("combobox"));
    await userEvent.type(page.getByRole("combobox"), "deal stages");
    await expect.element(dealStages).toBeVisible();
  });

  it("offers nothing to start that the host would refuse", async () => {
    setup(["chats", "tasks", "money"]);
    await using _screen = await renderPalette();
    expect((groupsSeen.values.at(-1) ?? []).filter((value) => /avalon-new-/.test(value))).toEqual(
      [],
    );
  });

  it("offers none of Money's forms to someone without Money", async () => {
    setup(["chats", "tasks"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    await using _screen = await renderPalette();
    expect((groupsSeen.values.at(-1) ?? []).filter((value) => /avalon-new-/.test(value))).toEqual([
      "action:avalon-new-task",
    ]);
  });

  it("Team: add or invite a teammate opens the Team page with its form asked for", async () => {
    setup(["chats", "tasks"]);
    appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, true);
    await using screen = await renderPalette();

    await userEvent.click(page.getByRole("option", { name: /^Team: add or invite a teammate/ }));

    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(`${chatsPath}?settings=team`),
    );
    expect(appAtomRegistry.get(avalonTeamAddRequestAtom)).toBe(true);
  });

  it("over Avalon finds Avalon's settings alone, and opens each in Avalon's Settings at its row", async () => {
    setup(["chats", "tasks"]);
    await using screen = await renderPalette();

    // The app's own settings stay out of Avalon's palette.
    await userEvent.type(page.getByRole("combobox"), "keybindings");
    await expect.element(page.getByRole("option", { name: /Settings ·/ })).not.toBeInTheDocument();

    await userEvent.clear(page.getByRole("combobox"));
    await userEvent.type(page.getByRole("combobox"), "quiet hours");
    await expect
      .element(page.getByRole("option", { name: /^Quiet hours.*Settings · Profile/ }))
      .toBeVisible();

    await userEvent.clear(page.getByRole("combobox"));
    await userEvent.type(page.getByRole("combobox"), "stop all agents");
    await userEvent.click(
      page.getByRole("option", { name: /^Stop all agents.*Settings · Agents/ }),
    );
    await vi.waitFor(() =>
      expect(screen.router!.state.location.href).toBe(
        `${chatsPath}?settings=agents&at=avalon-stop`,
      ),
    );
  });
});
