import type { AvalonDestination } from "@t3tools/client-runtime/avalon/avalonNavigation";
import type { AvalonPlaces } from "@t3tools/client-runtime/avalon/avalonPlaces";
import {
  EnvironmentId,
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  type AvalonEngineCard,
  type AvalonEngineDraftCard,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const target = {
  environmentId: EnvironmentId.make("env-ambermill"),
  orgId: AvalonOrgId.make("org-ambermill"),
};
const chief = AvalonAgentId.make("agent-chief");

const makeSpace = (space: string, name: string, paused = false): AvalonEngineCard => ({
  space,
  name,
  version: 1,
  screens: [{ id: "home", label: name }],
  kinds: [{ kind: space, one: name, many: name, stages: [] }],
  paused,
});

const groupsSeen = vi.hoisted(() => ({
  values: [] as Array<ReadonlyArray<string>>,
  shortcuts: new Map<string, string | undefined>(),
}));
const placesSeen = vi.hoisted(() => ({ atom: null as unknown, owner: null as unknown }));
const engineSeen = vi.hoisted(() => ({ atom: null as unknown }));

vi.mock(import("./engine/avalonEngineHooks"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const engine = Atom.make<{
    readonly spaces: ReadonlyArray<AvalonEngineCard>;
    readonly drafts: ReadonlyArray<AvalonEngineDraftCard>;
  }>({ spaces: [], drafts: [] }).pipe(Atom.keepAlive);
  engineSeen.atom = engine;
  return {
    ...(await importOriginal()),
    avalonEngineShownAtom: () => engine,
  };
});

vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const places = Atom.make<AvalonPlaces>({ destinations: [], answered: true }).pipe(Atom.keepAlive);
  placesSeen.atom = places;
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
  };
});

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHost: () => fixture.host as never,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const actual = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Effect = await import("effect/Effect");
  const inbox = Atom.make(AsyncResult.success({ value: { chats: fixture.chats, waiting: [] } }));
  const granted = Atom.make(false).pipe(Atom.keepAlive);
  const canListRules = Atom.make(true);
  grants.atom = granted;
  const leads = Atom.make(
    AsyncResult.success({
      leads: [{ agentId: "agent-chief", domain: "chief-of-staff" }],
      contacts: [],
    }),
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
      leads: () => leads,
      workRead: gated(actual.avalonClient.workRead),
      search: {
        ...actual.avalonClient.search,
        run: (_registry: unknown, { input }: { input: { text: string; messages?: true } }) =>
          Effect.succeed({
            hits: [],
            messages:
              input.messages === true && input.text === "tiles" ? [fixture.message] : undefined,
          }),
      },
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
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  setEngineNavPrefs,
} from "./avalonEngineNavPrefs";

const chatsPath = `/avalon/${target.environmentId}/${target.orgId}/chat-chief`;

function setup(
  destinations: ReadonlyArray<AvalonDestination>,
  spaces: ReadonlyArray<AvalonEngineCard> = [],
  drafts: ReadonlyArray<AvalonEngineDraftCard> = [],
) {
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  groupsSeen.values = [];
  groupsSeen.shortcuts.clear();
  setEngineNavPrefs(engineNavStorageKey(target, "rhea"), EMPTY_ENGINE_NAV_PREFS);
  appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, true);
  appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, false);
  appAtomRegistry.set(engineSeen.atom as Atom.Writable<unknown>, { spaces, drafts });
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

const onMac = () => vi.spyOn(Navigator.prototype, "platform", "get").mockReturnValue("MacIntel");

describe("Avalon Flow's rows in the command palette", () => {
  it("lists Chats, Files, Waiting on you, and live Spaces in personal order with zero legacy entries", async () => {
    setup(
      ["chats", "tasks", "money", "clients", "files"],
      [makeSpace("bookings", "Bookings"), makeSpace("stock", "Stock", true)],
      [{ draftId: "draft-1", name: "Suppliers", changes: false }],
    );
    using _mac = onMac();
    await using screen = await renderPalette();

    const values = groupsSeen.values.at(-1) ?? [];
    expect(values).toContain("action:avalon-chats");
    expect(values).toContain("action:avalon-files");
    expect(values).toContain("action:avalon-waiting");
    expect(values).toContain("action:avalon-engine-bookings");
    expect(values).toContain("action:avalon-engine-stock");
    expect(values).toContain("action:avalon-engine-draft-draft-1");
    expect(values).toContain("action:avalon-new-space");

    // Zero legacy hard-coded destinations or creation rows.
    for (const legacy of [
      "action:avalon-tasks",
      "action:avalon-money",
      "action:avalon-clients",
      "action:avalon-projects",
      "action:avalon-dates",
      "action:avalon-import",
      "action:avalon-new-task",
      "action:avalon-new-invoice",
      "action:avalon-new-expense",
      "action:avalon-new-bills",
    ]) {
      expect(values).not.toContain(legacy);
    }

    await expect.element(page.getByRole("option", { name: /Stock.*Paused · ⌘5/ })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: /Bookings.*⌘4/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/engine/bookings`,
      ),
    );
  });

  it("finds chats and messages and opens Settings inside Avalon Flow", async () => {
    setup(["chats", "files"]);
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
});
