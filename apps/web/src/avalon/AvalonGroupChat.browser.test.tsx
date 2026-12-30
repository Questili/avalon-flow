import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// A group of three people and two agents, all invented. The viewer is Meera; two Sams share a
// name; Ana reads; Finance and Growth are the agents.
const host = vi.hoisted(() => ({
  typing: [] as Array<boolean>,
  stopAll: [] as Array<unknown>,
  stopped: [] as Array<unknown>,
  sends: [] as Array<Record<string, unknown>>,
  ownerLevel: true,
  // What Stop all finds to stop, and whether this person may ask it at all.
  stopAllFound: 2,
  stopAllAllowed: null as unknown,
  // The host refuses every Stop with its sentence, as for a member who may not stop here.
  refuse: false,
  members: null as null | Map<string, unknown>,
  // Renders of the feed (its rail hook runs once each) and of message rows.
  feedRenders: 0,
  rowRenders: 0,
  set: null as null | ((chatId: string, patch: Record<string, unknown>) => void),
}));

vi.mock(import("../state/server"), async (importOriginal) => {
  const actual = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const { compileResolvedKeybindingsConfig } = await import("@t3tools/shared/keybindings");
  // Someone who set the coding thread's Stop shortcut.
  const keybindings = compileResolvedKeybindingsConfig([{ key: "ctrl+.", command: "thread.stop" }]);
  return { ...actual, primaryServerKeybindingsAtom: Atom.make(keybindings) as never };
});
vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonHostAt: (() => ({
    _tag: "host",
    environmentId: "env-1",
    connected: true,
    probe: {
      _tag: "ready",
      orgs: {
        orgs: [
          {
            orgId: "org-1",
            agents: [
              { agentId: "agent-finance", displayName: "Finance", retired: false },
              { agentId: "agent-growth", displayName: "Growth", retired: false },
            ],
          },
        ],
        me: [{ orgId: "org-1", personId: "p-meera", displayName: "Meera" }],
      },
    },
  })) as never,
  avalonHostConnected: () => true,
}));
vi.mock(import("../state/presentation"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const connected = Atom.make(
    new Map([["env-1", { entry: {}, connection: { phase: "connected" } }]]),
  );
  return {
    ...real,
    environmentPresentations: { ...real.environmentPresentations, presentationsAtom: connected },
  } as never;
});
vi.mock(import("./AvalonComposerAttachments"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonComposerAttachmentStrip: () => null,
  useAvalonComposerAttachments: (() => ({
    count: 0,
    refusal: null,
    blockReason: null,
    canAttach: false,
    add: async () => false,
    settle: async () => ({ _tag: "ready", attachments: [], images: [], taken: [] }),
    clear: () => {},
  })) as never,
}));
vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => host.ownerLevel,
}));
vi.mock(import("./AvalonChatRail"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    useAvalonChatRail: ((...args: Parameters<typeof real.useAvalonChatRail>) => {
      host.feedRenders++;
      return real.useAvalonChatRail(...args);
    }) as typeof real.useAvalonChatRail,
  };
});
vi.mock(import("./AvalonMessageRows"), async (importOriginal) => {
  const real = await importOriginal();
  const Row = real.AvalonMessageRow;
  return {
    ...real,
    AvalonMessageRow: ((props: Parameters<typeof Row>[0]) => {
      host.rowRenders++;
      return <Row {...props} />;
    }) as typeof Row,
  };
});
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const refused = () =>
    AsyncResult.failure(
      Cause.fail({
        _tag: "AvalonChatError",
        reason: "not_allowed",
        message: "You can't do that here.",
      }),
    );
  const { emptyAvalonChat } = await import("@t3tools/client-runtime/avalon/avalonInboxModel");
  const { makeAvalonFixtureMessages } =
    await import("@t3tools/client-runtime/avalon/avalonChatFixtures");
  const [posted] = makeAvalonFixtureMessages(1);
  const profile = (personId: string, displayName: string, handle: string) => ({
    personId,
    displayName,
    handle,
    pictureId: null,
    roleTags: [],
    skills: "",
    timeZone: null,
    workHours: null,
  });
  // The chat session reads people's handles straight from the client, as every avatar does.
  const profiles = Atom.make(
    AsyncResult.success({
      profiles: [
        profile("p-meera", "Meera", "meera-i"),
        profile("p-sam1", "Sam", "samlee"),
        profile("p-sam2", "Sam", "sampatel"),
        profile("p-ana", "Ana", "ana-k"),
        profile("p-ravi", "Ravi", "ravi"),
      ],
    }),
  );
  const allowed = Atom.make(true);
  const stopAllAllowed = Atom.make(true);
  host.stopAllAllowed = stopAllAllowed;
  const at = "2026-12-08T09:00:00.000Z";
  const synced = (value: unknown) => AsyncResult.success({ value, live: true, savedAt: null });
  const person = (personId: string, memberId: string) => ({
    _tag: "human",
    personId,
    memberId,
  });
  const said = (chatId: string, seq: number, author: unknown, body: string, mentions = []) => ({
    ...posted,
    messageId: `${chatId}-${seq}`,
    chatId,
    seq,
    body,
    mentions,
    replyTo: null,
    createdAt: `2026-12-08T09:${String(seq).padStart(2, "0")}:00.000Z`,
    author,
  });
  const finance = {
    _tag: "agent",
    agentId: "agent-finance",
    memberId: "m-finance",
    ownerPersonId: "p-meera",
    threadId: "thread-finance",
  };
  const working = (agentId: string, startedBy: string, index: number) => ({
    agentId,
    wakeupId: `w-${agentId}`,
    startedByPersonId: startedBy,
    state: "working",
    label: "Reading records",
    startedAt: `2026-12-08T09:00:0${index}.000Z`,
    since: at,
  });
  const state = (chatId: string, extra: Record<string, unknown> = {}) => ({
    ...emptyAvalonChat,
    readSeq: 3,
    messages: [
      said(chatId, 1, person("p-ana", "m-ana"), "Invented: the stall needs a new banner."),
      said(chatId, 2, finance, "Invented: the banner quote is 120."),
      said(chatId, 3, person("p-meera", "m-meera"), "@Finance and @samlee, can we split it?", [
        "m-finance",
        "m-sam1",
      ] as never),
    ],
    ...extra,
  });
  const chats = new Map(
    [
      ["chat-crew", state("chat-crew")],
      [
        "chat-busy",
        state("chat-busy", {
          presence: [working("agent-finance", "p-meera", 0), working("agent-growth", "p-meera", 1)],
        }),
      ],
      ...["chat-all", "chat-finish", "chat-member"].map((chatId) => [
        chatId,
        state(chatId, {
          presence: [working("agent-finance", "p-meera", 0), working("agent-growth", "p-meera", 1)],
        }),
      ]),
      [
        "chat-one-agent",
        state("chat-one-agent", { presence: [working("agent-finance", "p-ana", 0)] }),
      ],
      [
        "chat-theirs",
        state("chat-theirs", {
          presence: [working("agent-finance", "p-ana", 0), working("agent-growth", "p-ana", 1)],
        }),
      ],
      ["chat-named", state("chat-named")],
      [
        "chat-handles",
        state("chat-handles", {
          messages: [
            said(
              "chat-handles",
              1,
              person("p-ana", "m-ana"),
              "@ana-k here: @meera-i, see [the quote](https://x.example/@Finance) and mail@Finance.example, @Finance",
              ["m-ana", "m-meera", "m-finance"] as never,
            ),
          ],
        }),
      ],
    ].map(([chatId, value]) => [chatId as string, Atom.make(synced(value))]),
  );
  host.set = (chatId, patch) => {
    const atom = chats.get(chatId)!;
    const registry = (globalThis as { __avalonRegistry?: { get: Function; set: Function } })
      .__avalonRegistry!;
    const current = registry.get(atom).value.value;
    registry.set(atom, synced({ ...current, ...patch }));
  };
  const summary = (chatId: string) => ({
    orgId: "org-1",
    chatId,
    kind: "team_group",
    title: "Invented: Market stall",
    teamId: null,
    lastSeq: 3,
    lastMessageAt: at,
    createdAt: at,
    archivedAt: null,
    members: [],
    lastMessage: null,
    unread: 0,
  });
  const member = (chatId: string, principal: unknown, memberId: string, name: string) => ({
    orgId: "org-1",
    chatId,
    memberId,
    principal,
    role: memberId === "m-meera" ? "owner" : "member",
    joinedAt: at,
    leftAt: null,
    mutedUntil: null,
    displayName: name,
  });
  const membersOf = (chatId: string) =>
    Atom.make(
      AsyncResult.success({
        chat: {
          ...summary(chatId),
          leadAgentId: chatId === "chat-named" ? null : "agent-finance",
          ...(chatId === "chat-named" ? { defaultAnswerer: false } : {}),
        },
        canManage: true,
        // The host's word: a member who isn't the owner or the group's creator stops nothing here.
        ...(chatId === "chat-member" ? { canStopAgents: false } : {}),
        members: [
          member(chatId, { _tag: "person", personId: "p-meera" }, "m-meera", "Meera"),
          member(chatId, { _tag: "person", personId: "p-sam1" }, "m-sam1", "Sam"),
          member(chatId, { _tag: "person", personId: "p-sam2" }, "m-sam2", "Sam"),
          member(chatId, { _tag: "person", personId: "p-ana" }, "m-ana", "Ana"),
          member(chatId, { _tag: "agent", agentId: "agent-finance" }, "m-finance", "Finance"),
          member(chatId, { _tag: "agent", agentId: "agent-growth" }, "m-growth", "Growth"),
        ],
      }),
    );
  const members = new Map([...chats.keys()].map((chatId) => [chatId, membersOf(chatId)]));
  host.members = members;
  const inbox = Atom.make(synced({ chats: [...chats.keys()].map(summary) }));
  const orgs = Atom.make(AsyncResult.success({ orgs: [], me: [] }));
  const command = (label: string, record: (input: Record<string, unknown>) => void) => ({
    label,
    permissionAtom: () => allowed,
    run: commandRun(
      async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
        record(input);
        if (host.refuse && label === "test:interrupt") return refused();
        return AsyncResult.success({ interrupted: 2, cancelled: 0 });
      },
    ),
  });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      profiles: () => profiles,
      chat: ({ input }: { readonly input: { readonly chatId: string } }) => chats.get(input.chatId),
      inbox: () => inbox,
      orgs: () => orgs,
      chatMembers: ({ input }: { readonly input: { readonly chatId: string } }) =>
        members.get(input.chatId),
      markRead: command("test:markRead", () => {}),
      chatTyping: command("test:typing", (input) => host.typing.push(input.typing as boolean)),
      chatStopAll: {
        label: "test:stopAll",
        permissionAtom: () => stopAllAllowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.stopAll.push(input.chatId);
            if (host.refuse) return refused();
            return AsyncResult.success({ interrupted: host.stopAllFound, cancelled: 0 });
          },
        ),
      },
      leadInterrupt: command("test:interrupt", (input) => host.stopped.push(input.wakeupId)),
      leadInterruptAgain: command("test:interrupt", (input) => host.stopped.push(input.wakeupId)),
      send: {
        label: "test:send",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.sends.push(input);
            return AsyncResult.success({
              ...posted,
              messageId: `posted-${String(input.clientMessageId)}`,
              chatId: input.chatId,
              clientMessageId: input.clientMessageId,
              body: input.body,
            });
          },
        ),
      },
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonChatView } from "./AvalonChatView";
import { avalonNowMs } from "@t3tools/client-runtime/avalon/avalonNow";

(globalThis as { __avalonRegistry?: unknown }).__avalonRegistry = appAtomRegistry;

function setup(ownerLevel = true) {
  window.localStorage.removeItem("t3code:avalon:outbox");
  host.typing = [];
  host.stopAll = [];
  host.stopped = [];
  host.sends = [];
  host.ownerLevel = ownerLevel;
  host.stopAllFound = 2;
  host.refuse = false;
  appAtomRegistry.set(host.stopAllAllowed as never, true as never);
  host.feedRenders = 0;
  host.rowRenders = 0;
}

const screen = (chatId: string) =>
  render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AvalonChatView environmentId={EnvironmentId.make("env-1")} orgId="org-1" chatId={chatId} />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
  );

// Typing marks are times on the app clock, as the stream stamps them.
const soon = (ms: number) => avalonNowMs() + ms;

describe("a group's header", () => {
  it("puts its details button inside the chat's heading, never a heading or a list in a button", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    const details = page.getByRole("button", { name: /: open details$/ });
    await expect.element(details).toBeVisible();
    expect(details.element().closest("h1")).not.toBeNull();
    expect(document.querySelector("button :is(h1, h2, nav, ol, li)")).toBeNull();
  });
});

describe("typing in a group", () => {
  it("names who else is typing, two by name and more by count, never the viewer", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    await expect.element(page.getByText("Invented: the banner quote is 120.")).toBeVisible();
    host.set!("chat-crew", { typing: { "m-sam1": soon(6_000), "m-ana": soon(6_000) } });
    await expect.element(page.getByText("Sam @samlee and Ana are typing")).toBeVisible();
    host.set!("chat-crew", {
      typing: { "m-sam1": soon(6_000), "m-ana": soon(6_000), "m-sam2": soon(6_000) },
    });
    await expect.element(page.getByText("3 people are typing")).toBeVisible();
    // The viewer's own mark never shows, and nothing shows once the marks lapse.
    host.set!("chat-crew", { typing: { "m-meera": soon(6_000), "m-ana": soon(-1) } });
    await expect.element(page.getByText(/is typing|are typing/)).not.toBeInTheDocument();
  });

  it("a busy minute of typing and read marks never redraws the feed or its messages", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    await expect.element(page.getByText("Invented: the banner quote is 120.")).toBeVisible();
    const feed = host.feedRenders;
    const rows = host.rowRenders;
    // Typing from someone every second and a read batch every two, for a minute.
    for (let tick = 0; tick < 60; tick++)
      host.set!("chat-crew", {
        typing: { [tick % 2 === 0 ? "m-ana" : "m-sam1"]: soon(6_000 + tick) },
        ...(tick % 2 === 0 ? { seen: { "m-ana": 3, "m-sam1": 1 + (tick % 3) } } : {}),
      });
    await expect.element(page.getByText(/is typing/)).toBeVisible();
    expect({ feed: host.feedRenders - feed, rows: host.rowRenders - rows }).toEqual({
      feed: 0,
      rows: 0,
    });
  });

  it("tells the host this person is typing at most every few seconds, and stopped on send", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: I can bring the poles");
    expect(host.typing).toEqual([true]);
    await userEvent.keyboard("{Enter}");
    await expect.element(box).toHaveValue("");
    expect(host.typing).toEqual([true, false]);
  });
});

describe("Seen by", () => {
  it("sits under the viewer's latest message: one name, then a count with every name on hover", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    await expect
      .element(page.getByText("@Finance and @samlee, can we split it?", { exact: false }))
      .toBeVisible();
    host.set!("chat-crew", { seen: { "m-ana": 3, "m-finance": 3 } });
    await expect.element(page.getByText("Seen by Ana")).toBeVisible();
    host.set!("chat-crew", { seen: { "m-ana": 3, "m-sam1": 3, "m-sam2": 3, "m-meera": 3 } });
    const count = page.getByRole("button", { name: "Seen by 3" });
    await expect.element(count).toBeVisible();
    await userEvent.click(count);
    await expect.element(page.getByText("Sam @samlee, Sam @sampatel, Ana")).toBeVisible();
  });
});

describe("naming with @", () => {
  it("offers people and agents in the group, says a shared name names both, and offers each handle", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "@Sa");
    const list = page.getByRole("listbox", { name: "People and agents you can name" });
    await expect.element(list.getByRole("option", { name: "Sam Names both" })).toBeVisible();
    await expect.element(list.getByRole("option", { name: "Sam @samlee" })).toBeVisible();
    await expect.element(list.getByRole("option", { name: "Sam @sampatel" })).toBeVisible();
    await userEvent.click(list.getByRole("option", { name: "Sam @sampatel" }));
    await expect.element(box).toHaveValue("@sampatel ");
    // Ravi is in the company, not this group: the list doesn't offer him.
    await userEvent.fill(box, "@Ra");
    await expect.element(list).not.toBeInTheDocument();
    await userEvent.fill(box, "@Gr");
    await expect.element(list.getByRole("option", { name: "Growth" })).toBeVisible();
  });

  it("shows as named exactly whom the host named: handles too, never inside a link or an address", async () => {
    setup();
    await using _screen = await screen("chat-handles");
    const bubble = page.getByRole("article").filter({ hasText: "the quote" });
    await expect.element(bubble.getByText("@ana-k")).toHaveProperty("tagName", "STRONG");
    await expect.element(bubble.getByText("@meera-i")).toHaveProperty("tagName", "STRONG");
    await expect
      .element(bubble.getByRole("link", { name: "the quote · x.example" }))
      .toHaveAttribute("href", "https://x.example/@Finance");
    const strong = [...bubble.element().querySelectorAll("strong")].map((one) => one.textContent);
    expect(strong).toEqual(["@ana-k", "@meera-i", "@Finance"]);
  });
});

const cannotStopSentence = "Couldn't stop anything here.";

describe("Stop in a group", () => {
  const dialog = page.getByRole("alertdialog");
  const openStop = () => userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));

  it("asks first in one dialog what Stop does and which agent, and stops only the one chosen", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await openStop();
    await expect
      .element(dialog.getByRole("heading", { name: "Stop agents in this chat?" }))
      .toBeVisible();
    await expect
      .element(
        dialog.getByText(
          "This only stops agents that are working in this chat. It doesn't affect people here or their messages.",
        ),
      )
      .toBeVisible();
    const list = dialog.getByRole("list", { name: "Agents working in this chat" });
    await expect.element(list.getByRole("listitem")).toHaveLength(2);
    await expect.element(list.getByText("Finance")).toBeVisible();
    await expect.element(list.getByText("Reading records").first()).toBeVisible();
    // A stray Enter lands on Cancel.
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(host.stopped).toEqual([]);

    await userEvent.click(dialog.getByRole("button", { name: "Stop Finance" }));
    expect(host.stopped).toEqual(["w-agent-finance"]);
    expect(host.stopAll).toEqual([]);
    await expect.element(list.getByText("Stopping…")).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Close" })).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Stop Growth" })).toBeVisible();
  });

  it("stops every agent in one call with Stop all, and closes once they have stopped", async () => {
    setup();
    await using _screen = await screen("chat-all");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Stop all" }));
    expect(host.stopAll).toEqual(["chat-all"]);
    expect(host.stopped).toEqual([]);
    host.set!("chat-all", { presence: [] });
    await expect.element(dialog).not.toBeInTheDocument();
    await expect.element(page.getByRole("textbox")).toHaveFocus();
  });

  it("stops nothing on Cancel or Escape", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await expect.element(dialog).not.toBeInTheDocument();
    await openStop();
    await expect.element(dialog).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(host.stopped).toEqual([]);
    expect(host.stopAll).toEqual([]);
  });

  it("with one agent working stops it in one click without opening the dialog", async () => {
    setup();
    await using _screen = await screen("chat-one-agent");
    await userEvent.click(page.getByRole("button", { name: "Stop Finance", exact: true }));
    expect(dialog.query()).toBeNull();
    expect(host.stopped).toEqual(["w-agent-finance"]);
    await expect.element(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
  });

  it("shows the refusal when a one-click group Stop is refused by the host", async () => {
    setup();
    host.refuse = true;
    await using _screen = await screen("chat-one-agent");
    await userEvent.click(page.getByRole("button", { name: "Stop Finance", exact: true }));
    await expect.element(dialog.getByText(cannotStopSentence)).toBeVisible();
    expect(host.stopped).toEqual(["w-agent-finance"]);
    expect(dialog.getByRole("button", { name: /^Stop/ }).query()).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("drops an agent that finishes while it is open, and says when none is left", async () => {
    setup();
    await using _screen = await screen("chat-finish");
    await openStop();
    await expect.element(dialog.getByRole("listitem")).toHaveLength(2);
    host.set!("chat-finish", {
      presence: [
        {
          agentId: "agent-growth",
          wakeupId: "w-agent-growth",
          startedByPersonId: "p-meera",
          state: "working",
          label: "Reading records",
          startedAt: "2026-12-08T09:00:01.000Z",
          since: "2026-12-08T09:00:00.000Z",
        },
      ],
    });
    await expect.element(dialog.getByRole("heading", { name: "Stop Growth?" })).toBeVisible();
    await expect.element(dialog.getByRole("listitem")).toHaveLength(1);
    host.set!("chat-finish", { presence: [] });
    await expect.element(dialog.getByText("Nothing is running in this chat now.")).toBeVisible();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(host.stopped).toEqual([]);
  });

  it("says plainly when the host found nothing running", async () => {
    setup();
    host.stopAllFound = 0;
    await using _screen = await screen("chat-busy");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Stop all" }));
    await expect.element(dialog.getByText("Nothing was running").first()).toBeVisible();
    expect(host.stopAll).toEqual(["chat-busy"]);
    expect(host.stopped).toEqual([]);
  });

  it("asks for each run instead where this person may not stop all at once", async () => {
    setup();
    appAtomRegistry.set(host.stopAllAllowed as never, false as never);
    await using _screen = await screen("chat-busy");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Stop all" }));
    expect(host.stopAll).toEqual([]);
    expect(host.stopped).toEqual(["w-agent-finance", "w-agent-growth"]);
  });

  it("opens the same dialog from the Stop shortcut, on Cancel, and stops nothing", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await userEvent.click(page.getByRole("textbox"));
    await userEvent.keyboard("{Control>}.{/Control}");
    await expect.element(dialog.getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(host.stopAll).toEqual([]);
    expect(host.stopped).toEqual([]);
  });

  it("shows no Stop to a member the host says may not stop here, even for their own turns", async () => {
    setup(false);
    await using _screen = await screen("chat-member");
    await expect.element(page.getByText("Reading records").first()).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("textbox"));
    await userEvent.keyboard("{Control>}.{/Control}");
    expect(dialog.query()).toBeNull();
    expect(host.stopped).toEqual([]);
    expect(host.stopAll).toEqual([]);
  });

  it("says Stopping… once when the dialog drops to one agent", async () => {
    setup();
    await using _screen = await screen("chat-finish");
    await openStop();
    host.set!("chat-finish", {
      presence: [
        {
          agentId: "agent-growth",
          wakeupId: "w-agent-growth",
          startedByPersonId: "p-meera",
          state: "working",
          label: "Reading records",
          startedAt: "2026-12-08T09:00:01.000Z",
          since: "2026-12-08T09:00:00.000Z",
        },
      ],
    });
    await userEvent.click(dialog.getByRole("button", { name: "Stop Growth" }));
    await expect.element(dialog.getByRole("button", { name: "Stopping…" })).toBeVisible();
    expect(dialog.getByText("Stopping…").elements()).toHaveLength(1);
  });

  it("takes a refused Stop all as nothing to stop: asks for no agent and says so plainly", async () => {
    setup();
    host.refuse = true;
    await using _screen = await screen("chat-busy");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Stop all" }));
    await expect.element(dialog.getByText(cannotStopSentence)).toBeVisible();
    expect(host.stopAll).toEqual(["chat-busy"]);
    expect(host.stopped).toEqual([]);
    expect(dialog.getByText(/Couldn't stop (Finance|them)/).query()).toBeNull();
    expect(dialog.getByRole("button", { name: /^Stop/ }).query()).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await expect.element(dialog).not.toBeInTheDocument();
  });

  it("says nothing is running, not a failure, when one agent's Stop finds nothing to stop", async () => {
    setup();
    host.refuse = true;
    await using _screen = await screen("chat-busy");
    await openStop();
    await userEvent.click(dialog.getByRole("button", { name: "Stop Finance" }));
    await expect.element(dialog.getByText(cannotStopSentence)).toBeVisible();
    expect(dialog.getByText(/Couldn't stop (Finance|them)/).query()).toBeNull();
  });

  it("stops offering Stop and says nothing is running when the host withdraws it while the dialog is open", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await openStop();
    await expect.element(dialog.getByRole("button", { name: "Stop all" })).toBeVisible();
    const members = host.members!.get("chat-busy") as never;
    const read = appAtomRegistry.get(members) as { readonly value: object };
    appAtomRegistry.set(
      members,
      AsyncResult.success({ ...read.value, canStopAgents: false }) as never,
    );
    await expect.element(dialog.getByText(cannotStopSentence)).toBeVisible();
    expect(dialog.getByRole("button", { name: /^Stop/ }).query()).toBeNull();
    await userEvent.click(dialog.getByRole("button", { name: "Close" }));
    await expect.element(dialog).not.toBeInTheDocument();
    expect(host.stopped).toEqual([]);
    expect(host.stopAll).toEqual([]);
  });

  it("is not offered to a teammate who started neither run", async () => {
    setup(false);
    await using _screen = await screen("chat-theirs");
    await expect.element(page.getByText("Invented: the banner quote is 120.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
  });
});
