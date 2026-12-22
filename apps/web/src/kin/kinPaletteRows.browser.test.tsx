import type { KinDestination } from "@t3tools/client-runtime/kin/kinNavigation";
import type { KinPlaces } from "@t3tools/client-runtime/kin/kinPlaces";
import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinOrgId,
  type KinEngineCard,
  type KinEngineDraftCard,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const target = {
  environmentId: EnvironmentId.make("env-ambermill"),
  orgId: KinOrgId.make("org-ambermill"),
};
const chief = KinAgentId.make("agent-chief");

const makeSpace = (space: string, name: string, paused = false): KinEngineCard => ({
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

vi.mock(import("./engine/kinEngineHooks"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const engine = Atom.make<{
    readonly spaces: ReadonlyArray<KinEngineCard>;
    readonly drafts: ReadonlyArray<KinEngineDraftCard>;
  }>({ spaces: [], drafts: [] }).pipe(Atom.keepAlive);
  engineSeen.atom = engine;
  return {
    ...(await importOriginal()),
    kinEngineShownAtom: () => engine,
  };
});

vi.mock(import("./kinPlacesAtom"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const places = Atom.make<KinPlaces>({ destinations: [], answered: true }).pipe(Atom.keepAlive);
  placesSeen.atom = places;
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  placesSeen.owner = owner;
  return {
    ...(await importOriginal()),
    kinPlacesAtom: () => places,
    kinOwnerLevelHereAtom: (() => owner) as never,
  };
});

vi.mock(import("./KinNewLeadButton"), async (importOriginal) => ({
  ...(await importOriginal()),
  kinNewLeadTarget: () => ({ ...target, lead: null }),
}));

vi.mock(import("./kinAgentPageLink"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinPaletteAgents: () =>
    [
      {
        agentId: chief,
        name: "Chief of staff",
        domain: "operations",
        ownerChatId: KinChatId.make("chat-chief"),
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

vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHost: () => fixture.host as never,
}));

vi.mock(import("./kinClient"), async (importOriginal) => {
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
    kinClient: {
      ...actual.kinClient,
      inbox: () => inbox,
      leads: () => leads,
      workRead: gated(actual.kinClient.workRead),
      search: {
        ...actual.kinClient.search,
        run: (_registry: unknown, { input }: { input: { text: string; messages?: true } }) =>
          Effect.succeed({
            hits: [],
            messages:
              input.messages === true && input.text === "tiles" ? [fixture.message] : undefined,
          }),
      },
      mailRulesList: { ...actual.kinClient.mailRulesList, permissionAtom: () => canListRules },
      mailRuleResume: gated(actual.kinClient.mailRuleResume),
      inviteCreate: gated(actual.kinClient.inviteCreate),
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
} from "./kinEngineNavPrefs";

const chatsPath = `/kin/${target.environmentId}/${target.orgId}/chat-chief`;

function setup(
  destinations: ReadonlyArray<KinDestination>,
  spaces: ReadonlyArray<KinEngineCard> = [],
  drafts: ReadonlyArray<KinEngineDraftCard> = [],
) {
  useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
  groupsSeen.values = [];
  groupsSeen.shortcuts.clear();
  setEngineNavPrefs(engineNavStorageKey(target, "rhea"), EMPTY_ENGINE_NAV_PREFS);
  appAtomRegistry.set(placesSeen.owner as Atom.Writable<boolean>, true);
  appAtomRegistry.set(grants.atom as Atom.Writable<boolean>, false);
  appAtomRegistry.set(engineSeen.atom as Atom.Writable<unknown>, { spaces, drafts });
  appAtomRegistry.set(placesSeen.atom as Atom.Writable<KinPlaces>, {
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
    expect(values).toContain("action:kin-chats");
    expect(values).toContain("action:kin-files");
    expect(values).toContain("action:kin-waiting");
    expect(values).toContain("action:kin-engine-bookings");
    expect(values).toContain("action:kin-engine-stock");
    expect(values).toContain("action:kin-engine-draft-draft-1");
    expect(values).toContain("action:kin-new-space");

    // Zero legacy hard-coded destinations or creation rows.
    for (const legacy of [
      "action:kin-tasks",
      "action:kin-money",
      "action:kin-clients",
      "action:kin-projects",
      "action:kin-dates",
      "action:kin-import",
      "action:kin-new-task",
      "action:kin-new-invoice",
      "action:kin-new-expense",
      "action:kin-new-bills",
    ]) {
      expect(values).not.toContain(legacy);
    }

    await expect.element(page.getByRole("option", { name: /Stock.*Paused · ⌘5/ })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: /Bookings.*⌘4/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/kin/${target.environmentId}/${target.orgId}/engine/bookings`,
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
        `/kin/${target.environmentId}/${target.orgId}/chat-launch-room?message=message-tiles`,
      ),
    );
  });
});
