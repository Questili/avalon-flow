import { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard, AvalonEngineDraftCard } from "@t3tools/contracts/avalonEngine";
import { AVALON_SLOW_LOAD_MS } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import type * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";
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
const placesSeen = vi.hoisted(() => ({ owner: null as unknown }));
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
  const owner = Atom.make(true).pipe(Atom.keepAlive);
  placesSeen.owner = owner;
  return {
    ...(await importOriginal()),
    avalonOwnerLevelHereAtom: (() => owner) as never,
  };
});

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

/** How the host answers its search of files and messages, and its search of Spaces. */
const searching = vi.hoisted(() => ({
  files: "answers" as "answers" | "hangs" | "fails",
  spaces: "answers" as "answers" | "fails",
}));
class SearchLost extends Schema.TaggedError<SearchLost>()("SearchLost", {}) {}
vi.mock(import("@t3tools/client-runtime/avalon/engine/search"), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    makeAvalonEngineSearchClient: ((runtime: never) => {
      const client = actual.makeAvalonEngineSearchClient(runtime);
      return {
        ...client,
        engineSearch: {
          ...client.engineSearch,
          run: () =>
            searching.spaces === "fails"
              ? Effect.fail(new SearchLost())
              : Effect.succeed({ hits: [], more: false }),
        },
      };
    }) as never,
  };
});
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
      search: {
        ...actual.avalonClient.search,
        run: (_registry: unknown, { input }: { input: { text: string; messages?: true } }) =>
          searching.files === "hangs"
            ? Effect.never
            : searching.files === "fails"
              ? Effect.fail(new SearchLost())
              : Effect.succeed({
                  hits: [],
                  messages:
                    input.messages === true && input.text === "tiles"
                      ? [fixture.message]
                      : undefined,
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
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { CommandPalette } from "./AvalonCommandPalette";
// The palette loads on its first open; loading it here runs the mocks above before `setup`.
import "../components/CommandPalette";
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  setEngineNavPrefs,
} from "./avalonEngineNavPrefs";

const chatsPath = `/avalon/${target.environmentId}/${target.orgId}/chat-chief`;

function setup(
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
}

async function renderPalette(path = chatsPath) {
  const screen = await render(
    <AppAtomRegistryProvider>
      <CommandPalette>{null}</CommandPalette>
    </AppAtomRegistryProvider>,
    { router: path },
  );
  openCommandPalette();
  await expect.element(page.getByRole("option", { name: /^Notifications/ })).toBeVisible();
  return screen;
}

const onMac = () => vi.spyOn(Navigator.prototype, "platform", "get").mockReturnValue("MacIntel");

describe("Avalon Flow's rows in the command palette", () => {
  it("lists Notifications, Files, and live Spaces in personal order with zero legacy entries", async () => {
    setup(
      [makeSpace("bookings", "Bookings"), makeSpace("stock", "Stock", true)],
      [{ draftId: "draft-1", name: "Suppliers", changes: false }],
    );
    using _mac = onMac();
    await using screen = await renderPalette();

    const values = groupsSeen.values.at(-1) ?? [];
    expect(values).toContain("action:avalon-home");
    expect(values).toContain("action:avalon-files");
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

    await expect.element(page.getByRole("option", { name: /Stock.*Paused · ⌘4/ })).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: /Bookings.*⌘3/ }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.pathname).toBe(
        `/avalon/${target.environmentId}/${target.orgId}/engine/bookings`,
      ),
    );
  });

  it("finds chats and messages and opens Settings inside Avalon Flow", async () => {
    setup();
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

  it("says nothing matches only once the search answered, and otherwise why and how to go on", async () => {
    setup();
    await using _screen = await renderPalette();
    const nothing = page.getByText(/^No matching commands/);
    searching.files = "hangs";
    await userEvent.type(page.getByRole("combobox"), "zzqq");
    await expect.element(page.getByText("Searching…")).toBeVisible();
    await expect.element(nothing).not.toBeInTheDocument();

    searching.files = "fails";
    searching.spaces = "fails";
    await userEvent.type(page.getByRole("combobox"), "x");
    const again = page.getByRole("option", { name: /^Couldn't search.*Try again/ });
    await expect.element(again).toBeVisible();
    await expect.element(nothing).not.toBeInTheDocument();

    searching.files = "answers";
    await userEvent.click(again);
    const spaces = page.getByRole("option", { name: /^Couldn't search Spaces/ });
    await expect.element(spaces).toBeVisible();
    await expect.element(nothing).not.toBeInTheDocument();

    searching.spaces = "answers";
    await userEvent.click(spaces);
    await expect.element(nothing).toBeVisible();

    searching.files = "fails";
    await userEvent.type(page.getByRole("combobox"), "x");
    await expect
      .element(page.getByRole("option", { name: /^Couldn't search files and messages/ }))
      .toBeVisible();
    await expect.element(nothing).not.toBeInTheDocument();
  });

  it("never says nothing matches before there is a company to ask", async () => {
    setup();
    await using _screen = await renderPalette();
    const { host } = fixture;
    onTestFinished(() => {
      fixture.host = host;
      searching.files = "answers";
    });
    const pending = { _tag: "pending" };
    const looking = "Searching…";
    const offline = "Avalon Flow is offline";
    const busy = {
      probe: { _tag: "error", message: "", transient: true },
      said: "Avalon Flow isn't answering right now. Try again in a moment.",
    };
    for (const [now, said] of [
      [{ _tag: "searching" }, looking],
      [{ ...host, connected: false, probe: pending }, offline],
      [{ ...host, connected: false, connecting: true, probe: pending }, looking],
      [{ ...host, connected: false }, offline],
      [{ ...host, probe: pending }, looking],
      [{ _tag: "none", unreachable: true }, offline],
      [{ ...host, probe: busy.probe }, busy.said],
    ] as const) {
      fixture.host = now as never;
      await userEvent.type(page.getByRole("combobox"), "zq");
      await expect.element(page.getByRole("listbox").getByText(said)).toBeVisible();
      expect(page.getByText("Couldn't search").query() === null).toBe(said === looking);
      await expect.element(page.getByText(/^No matching commands/)).not.toBeInTheDocument();
    }

    // Tries to connect, or a server that is stuck, end "Searching…" after ten seconds.
    const setTimeout = window.setTimeout;
    using _hurried = vi
      .spyOn(window, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        setTimeout(run, ms === AVALON_SLOW_LOAD_MS ? 50 : ms)) as typeof window.setTimeout);
    searching.files = "hangs";
    for (const [now, said] of [
      [{ ...host, connected: false, connecting: true }, busy.said],
      [host, "This is taking longer than usual."],
    ] as const) {
      fixture.host = now as never;
      await userEvent.type(page.getByRole("combobox"), "zq");
      await expect.element(page.getByRole("listbox").getByText(said)).toBeVisible();
      await expect.element(page.getByText(looking)).not.toBeInTheDocument();
    }
  });
});
