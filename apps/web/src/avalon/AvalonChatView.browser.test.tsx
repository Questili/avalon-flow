import {
  AVALON_SEND_HOLD_MS,
  AVALON_STOP_PENDING_MAX_MS,
} from "@t3tools/client-runtime/avalon/avalonLive";
import { AvalonChatId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

// The host: what Send was sent, and a refusal it answers with when set; which runs were asked to
// stop, and whether it refuses a Stop; how many Stops were pressed again past the window, and a
// first Stop's answer held back until the test gives it.
const host = vi.hoisted(() => ({
  sends: [] as Array<Record<string, unknown>>,
  refuse: null as string | null,
  stopped: [] as Array<unknown>,
  stopFails: false,
  again: 0,
  firstAnswer: null as Promise<boolean> | null,
  // Marks read, each with whether the main view covered the chat when it went.
  reads: [] as Array<{ readonly seq: unknown; readonly covered: boolean }>,
  // Optional gate that holds the next markRead call in flight until the test releases it.
  nextReadGate: null as Promise<void> | null,
  onReadFinished: null as (() => void) | null,
  // Optional handler for readHistoryPage calls in read-gating seek tests.
  readHistory: null as
    | ((input: { readonly chatId: string; readonly beforeSeq: number }) => Promise<{
        readonly ok: boolean;
        readonly messages?: ReadonlyArray<unknown>;
        readonly hasMore?: boolean;
      }>)
    | null,
  covered: false,
  // A chat a message arrives in while the main view covers it, and its unread count.
  arrive: null as
    | ((registry: { readonly set: (atom: never, value: never) => void }) => void)
    | null,
  arriveReadLive: null as
    | ((registry: { readonly set: (atom: never, value: never) => void }) => void)
    | null,
  resetReadLive: null as
    | ((registry: { readonly set: (atom: never, value: never) => void }) => void)
    | null,
  // How many times the chat's message feed drew, and a way to move its task alone.
  feedDraws: 0,
  moveTask: null as
    | ((registry: { readonly set: (atom: never, value: never) => void }, state: string) => void)
    | null,
  // The company's pause, with what still runs, as the host reads it now; and a way to read again.
  paused: null as { readonly agents: ReadonlyArray<string>; readonly other: boolean } | null,
  readPause: () => {},
  // Each time the chat asks for the company's agent list.
  leadsReads: 0,
}));

// The feed asks whether the main view covers it on every draw, and nothing else does.
vi.mock(import("./avalonChatCovered"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    useAvalonChatCovered: () => {
      host.feedDraws++;
      return real.useAvalonChatCovered();
    },
  };
});

// Chats with agents at work, by chat: who is working, as wake-up ids "w-<agent>". One agent at
// work means the viewer's direct chat with it (Stop stops at once); two, a group (Stop asks).
const WORKING: Readonly<Record<string, ReadonlyArray<string>>> = vi.hoisted(() => ({
  "chat-one": ["agent-ada"],
  "chat-two": ["agent-ada", "agent-finn"],
  "group-one": ["agent-ada"],
  "chat-fail": ["agent-ada"],
  "chat-hold": ["agent-ada"],
  "chat-late": ["agent-ada"],
  "chat-stale": ["agent-ada"],
  // Direct chats with Finn, where a message can wait for the reply.
  "direct-full": ["agent-finn"],
  "direct-twice": ["agent-finn"],
}));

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
              { agentId: "agent-ada", displayName: "Ada", retired: false },
              { agentId: "agent-finn", displayName: "Finn", retired: false },
            ],
          },
        ],
        me: [{ orgId: "org-1", personId: "p-1", displayName: "Nish" }],
      },
    },
  })) as never,
  avalonHostConnected: () => true,
}));
// The outbox sends to the environments this browser is connected to.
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
// Files take their own upload path; this message carries words only.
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
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const Exit = await import("effect/Exit");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts/avalonChat");
  const { emptyAvalonChat } = await import("@t3tools/client-runtime/avalon/avalonInboxModel");
  const { makeAvalonFixtureMessages } =
    await import("@t3tools/client-runtime/avalon/avalonChatFixtures");
  const [posted] = makeAvalonFixtureMessages(1);
  const allowed = Atom.make(true);
  const synced = (value: unknown) => AsyncResult.success({ value, live: true, savedAt: null });
  const at = "2026-11-30T09:00:00.000Z";
  const chats = new Map(
    Object.entries(WORKING).map(([chatId, agents]) => [
      chatId,
      Atom.make(
        synced({
          ...emptyAvalonChat,
          presence: agents.map((agentId, index) => ({
            agentId,
            wakeupId: `w-${agentId}`,
            state: "working",
            label: "Reading records",
            startedAt: `2026-11-30T09:00:0${index}.000Z`,
            since: at,
          })),
        }),
      ),
    ]),
  );
  const chat = Atom.make(synced(emptyAvalonChat));
  // Chats with the reader's own messages and the lead's answers, for the message rail.
  const said = (chatId: string, seq: number, own: boolean, body: string) => ({
    ...posted,
    messageId: `${chatId}-${seq}`,
    chatId,
    seq,
    body,
    replyTo: null,
    createdAt: `2026-11-30T09:${String(seq).padStart(2, "0")}:00.000Z`,
    author: own
      ? { _tag: "human", personId: "p-1", memberId: "m-me" }
      : {
          _tag: "agent",
          agentId: "agent-ada",
          memberId: "m-ada",
          ownerPersonId: "p-1",
          threadId: "thread-ada",
        },
  });
  for (const [chatId, asks] of [["chat-rail", 3]] as const)
    chats.set(
      chatId,
      Atom.make(
        synced({
          ...emptyAvalonChat,
          messages: Array.from({ length: asks }, (_, ask) => [
            said(chatId, ask * 2 + 1, true, `Invented ask ${ask + 1}: is the van booked?`),
            said(chatId, ask * 2 + 2, false, `Invented answer ${ask + 1}: booked for Saturday.`),
          ]).flat(),
        }),
      ),
    );
  // A chat with a week of history: a message 3 days back, then a busy today.
  const dayAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  chats.set(
    "chat-days",
    Atom.make(
      synced({
        ...emptyAvalonChat,
        messages: [
          {
            ...posted,
            messageId: "days-1",
            chatId: "chat-days",
            seq: 1,
            createdAt: dayAgo(3),
            body: "Invented: the van was serviced.",
          },
          ...Array.from({ length: 19 }, (_, at) => ({
            ...posted,
            messageId: `days-load-${at}`,
            chatId: "chat-days",
            seq: at + 2,
            createdAt: dayAgo(0),
            body: `Invented: crate ${at + 1} is loaded.`,
          })),
          {
            ...posted,
            messageId: "days-2",
            chatId: "chat-days",
            seq: 21,
            createdAt: dayAgo(0),
            body: "Invented: the van is booked for Saturday.",
          },
        ],
      }),
    ),
  );
  const group = (chatId: string) => ({
    orgId: "org-1",
    chatId,
    kind: "team_group",
    title: "Invented: Van crew",
    teamId: null,
    lastSeq: 0,
    lastMessageAt: null,
    createdAt: at,
    archivedAt: null,
    members: [],
    lastMessage: null,
    unread: 0,
  });
  const member = (chatId: string, principal: unknown, memberId: string, role: string) => ({
    orgId: "org-1",
    chatId,
    memberId,
    principal,
    role,
    joinedAt: at,
    leftAt: null,
    mutedUntil: null,
  });
  const summary = (chatId: string) =>
    chatId.startsWith("direct-") || (WORKING[chatId]?.length === 1 && !chatId.startsWith("group-"))
      ? {
          ...group(chatId),
          kind: "direct",
          title: null,
          members: [
            member(chatId, { _tag: "agent", agentId: WORKING[chatId]![0] }, "m-agent", "member"),
            member(chatId, { _tag: "person", personId: "p-1" }, "m-me", "owner"),
          ],
        }
      : group(chatId);
  const stopCommand = (again: boolean) => ({
    label: "test:leadInterrupt",
    permissionAtom: () => allowed,
    run: commandRun(
      async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
        host.stopped.push(input.wakeupId);
        if (again) host.again++;
        const sent = again || host.firstAnswer === null ? !host.stopFails : await host.firstAnswer;
        return sent
          ? AsyncResult.success({})
          : AsyncResult.failure(Cause.fail(new Refused({ reason: "not_allowed", message: "" })));
      },
    ),
  });
  // Covered: one answer read, then another arrives while the main view covers the chat.
  const coveredChat = Atom.make(
    synced({
      ...emptyAvalonChat,
      readSeq: 1,
      messages: [said("chat-covered", 1, false, "Invented: the van is booked for Saturday.")],
    }),
  );
  chats.set("chat-covered", coveredChat);
  // Read-gating chats: tall unread backlog (>1 screen), short unread backlog, and live follow-up.
  const tallUnreadMessages = Array.from({ length: 30 }, (_, index) => {
    const seq = index + 1;
    return {
      ...said(
        "chat-read-tall",
        seq,
        seq === 1,
        `Invented update ${seq}: crate ${seq} checked and logged.\nSecond line of details for crate ${seq} in the yard.`,
      ),
      createdAt: new Date(Date.now() - (30 - seq) * 60_000).toISOString(),
    };
  });
  chats.set(
    "chat-read-tall",
    Atom.make(synced({ ...emptyAvalonChat, readSeq: 1, messages: tallUnreadMessages })),
  );
  const shortUnreadMessages = Array.from({ length: 3 }, (_, index) => {
    const seq = index + 1;
    return {
      ...said("chat-read-short", seq, seq === 1, `Invented short update ${seq}: van ready.`),
      createdAt: new Date(Date.now() - (3 - seq) * 60_000).toISOString(),
    };
  });
  chats.set(
    "chat-read-short",
    Atom.make(synced({ ...emptyAvalonChat, readSeq: 1, messages: shortUnreadMessages })),
  );
  const liveReadBase = Array.from({ length: 20 }, (_, index) => {
    const seq = index + 1;
    return {
      ...said(
        "chat-read-live",
        seq,
        seq === 1,
        `Invented live update ${seq}: pallet ${seq} packed.\nNotes for pallet ${seq} loading bay.`,
      ),
      createdAt: new Date(Date.now() - (22 - seq) * 60_000).toISOString(),
    };
  });
  const liveReadChat = Atom.make(
    synced({ ...emptyAvalonChat, readSeq: 19, messages: liveReadBase }),
  );
  chats.set("chat-read-live", liveReadChat);
  // P1-1: chat containing an undrawn bookkeeping message (widget_action) plus readable messages.
  chats.set(
    "chat-read-undrawn",
    Atom.make(
      synced({
        ...emptyAvalonChat,
        readSeq: null,
        messages: [
          {
            ...said("chat-read-undrawn", 1, false, ""),
            messageId: "undrawn-note-1",
            kind: "widget_action",
            createdAt: new Date(Date.now() - 180_000).toISOString(),
          },
          {
            ...said("chat-read-undrawn", 2, true, "Invented: check the undrawn note."),
            createdAt: new Date(Date.now() - 120_000).toISOString(),
          },
          {
            ...said("chat-read-undrawn", 3, false, "Invented undrawn reply 3: all good."),
            createdAt: new Date(Date.now() - 60_000).toISOString(),
          },
        ],
      }),
    ),
  );
  // P1-2: tall chat whose stream starts at seq 101 so seeking an older target pages back.
  const seekFailMessages = Array.from({ length: 30 }, (_, index) => {
    const seq = 101 + index;
    return {
      ...said(
        "chat-read-seek-fail",
        seq,
        seq === 101,
        `Invented seek-fail update ${seq}: crate ${seq} logged.\nExtra details for crate ${seq}.`,
      ),
      createdAt: new Date(Date.now() - (131 - seq) * 60_000).toISOString(),
    };
  });
  chats.set(
    "chat-read-seek-fail",
    Atom.make(synced({ ...emptyAvalonChat, readSeq: 100, messages: seekFailMessages })),
  );
  // P2-4: tall chat whose stream starts at seq 51 and whose older page does not contain the target.
  const seekGoneMessages = Array.from({ length: 30 }, (_, index) => {
    const seq = 51 + index;
    return {
      ...said(
        "chat-read-seek-gone",
        seq,
        seq === 51,
        `Invented seek-gone update ${seq}: shipment ${seq} staged.\nManifest notes for shipment ${seq}.`,
      ),
      createdAt: new Date(Date.now() - (81 - seq) * 60_000).toISOString(),
    };
  });
  chats.set(
    "chat-read-seek-gone",
    Atom.make(synced({ ...emptyAvalonChat, readSeq: 50, messages: seekGoneMessages })),
  );
  // P2-3: tall chat opening on a New divider at seq 30, where seq 30 quotes older seq 2.
  const quoteMessages = Array.from({ length: 30 }, (_, index) => {
    const seq = index + 1;
    return {
      ...said(
        "chat-read-quote",
        seq,
        seq === 1,
        seq === 2
          ? "Invented quoted origin: bring the tall ladder."
          : `Invented quote update ${seq}: checklist item ${seq}.\nYard notes for item ${seq}.`,
      ),
      ...(seq === 30 ? { replyTo: "chat-read-quote-2" } : {}),
      createdAt: new Date(Date.now() - (30 - seq) * 60_000).toISOString(),
    };
  });
  chats.set(
    "chat-read-quote",
    Atom.make(synced({ ...emptyAvalonChat, readSeq: 29, messages: quoteMessages })),
  );
  // A task's chat whose stream moves the task while its messages stay as they were.
  const liveTask = (state: string) => ({
    key: "W-12",
    title: "Invented: bake the trial cakes",
    state,
    dueAt: null,
    dueAllDay: false,
    late: false,
    closedAt: null,
    steps: { done: 1, total: 3 },
  });
  const taskMessages = [said("task-live", 1, false, "Invented: the trial cakes are in.")];
  const taskChat = Atom.make(
    synced({ ...emptyAvalonChat, messages: taskMessages, task: liveTask("doing") }),
  );
  chats.set("task-live", taskChat);
  // A task's chat the reader can no longer see: the host answers not found.
  chats.set(
    "task-lost",
    Atom.make(
      AsyncResult.failure(
        Cause.fail(new Refused({ reason: "not_found", message: "Chat not found." })),
      ),
    ) as never,
  );
  host.moveTask = (registry, state) =>
    registry.set(
      taskChat as never,
      synced({ ...emptyAvalonChat, messages: taskMessages, task: liveTask(state) }) as never,
    );
  const inboxOf = (unread: number) =>
    synced({
      chats: [
        ...Object.keys(WORKING).map(summary),
        { ...group("chat-covered"), lastSeq: unread + 1, unread },
        { ...group("chat-read-tall"), lastSeq: 30, unread: 29 },
        { ...group("chat-read-short"), lastSeq: 3, unread: 2 },
        { ...group("chat-read-live"), lastSeq: 20, unread: 1 },
        { ...group("chat-read-undrawn"), lastSeq: 3, unread: 2 },
        { ...group("chat-read-seek-fail"), lastSeq: 130, unread: 30 },
        { ...group("chat-read-seek-gone"), lastSeq: 80, unread: 30 },
        { ...group("chat-read-quote"), lastSeq: 30, unread: 1 },
        // Task chats, invented: one in progress and one whose task was dropped.
        ...(["doing", "dropped"] as const).map((state) => ({
          ...group(`task-${state}`),
          title: "Invented: bake the trial cakes",
          task: {
            key: "W-12",
            title: "Invented: bake the trial cakes",
            state,
            dueAt: null,
            dueAllDay: false,
            late: false,
            closedAt: state === "dropped" ? at : null,
            steps: { done: 1, total: 3 },
          },
        })),
      ],
    });
  const inbox = Atom.make(inboxOf(0));
  host.arrive = (registry) => {
    registry.set(
      coveredChat as never,
      synced({
        ...emptyAvalonChat,
        readSeq: 1,
        messages: [
          said("chat-covered", 1, false, "Invented: the van is booked for Saturday."),
          said("chat-covered", 2, false, "Invented: the quote for the van came in."),
        ],
      }) as never,
    );
    registry.set(inbox as never, inboxOf(1) as never);
  };
  host.resetReadLive = (registry) => {
    registry.set(
      liveReadChat as never,
      synced({ ...emptyAvalonChat, readSeq: 19, messages: liveReadBase }) as never,
    );
  };
  host.arriveReadLive = (registry) => {
    registry.set(
      liveReadChat as never,
      synced({
        ...emptyAvalonChat,
        readSeq: 19,
        messages: [
          ...liveReadBase,
          {
            ...said(
              "chat-read-live",
              21,
              false,
              "Invented live update 21: final crate arrived after the first mark-read started.",
            ),
            createdAt: new Date().toISOString(),
          },
        ],
      }) as never,
    );
  };
  const members = Atom.make(AsyncResult.success({ chat: group("chat-one"), members: [] }));
  const { appAtomRegistry: pauseRegistry } = await import("../rpc/atomRegistry");
  const orgState = Atom.make(() =>
    AsyncResult.success(
      host.paused === null
        ? { orgId: "org-1", paused: false, pausedAt: null, pausedBy: null, reason: null }
        : {
            orgId: "org-1",
            paused: true,
            pausedAt: at,
            pausedBy: "p-1",
            reason: null,
            ...(host.paused.agents.length === 0 && !host.paused.other
              ? {}
              : { stillRunning: host.paused }),
          },
    ),
  ).pipe(Atom.keepAlive);
  const leads = Atom.make(
    AsyncResult.success({
      leads: [
        { agentId: "agent-ledger", name: "Ledger" },
        { agentId: "agent-scout", name: "Scout" },
      ],
    }),
  );
  host.readPause = () => pauseRegistry.refresh(orgState);
  const orgs = Atom.make(AsyncResult.success({ orgs: [], me: [] }));
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      chat: ({ input }: { readonly input: { readonly chatId: string } }) =>
        chats.get(input.chatId) ?? chat,
      inbox: () => inbox,
      orgs: () => orgs,
      chatMembers: () => members,
      orgState: () => orgState,
      leads: () => {
        host.leadsReads++;
        return leads;
      },
      readHistoryPage: async (
        _environmentId: unknown,
        input: { readonly chatId: string; readonly beforeSeq: number },
      ) => {
        if (host.readHistory === null) {
          return Exit.succeed({ messages: [], widgets: [], hasMore: false });
        }
        const pageResult = await host.readHistory(input);
        return pageResult.ok
          ? Exit.succeed({
              messages: pageResult.messages ?? [],
              widgets: [],
              hasMore: pageResult.hasMore ?? false,
            })
          : Exit.fail(new Refused({ reason: "not_allowed", message: "history unavailable" }));
      },
      markRead: {
        label: "test:markRead",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.reads.push({ seq: input.seq, covered: host.covered });
            const gate = host.nextReadGate;
            if (gate !== null) {
              host.nextReadGate = null;
              await gate;
            }
            host.onReadFinished?.();
            return AsyncResult.success({});
          },
        ),
      },
      leadInterrupt: stopCommand(false),
      leadInterruptAgain: stopCommand(true),
      send: {
        label: "test:send",
        permissionAtom: () => allowed,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.sends.push(input);
            return host.refuse === null
              ? AsyncResult.success({
                  ...posted,
                  messageId: `posted-${String(input.clientMessageId)}`,
                  chatId: input.chatId,
                  clientMessageId: input.clientMessageId,
                  body: input.body,
                  // The host stamps the sender, so it reads as the reader's own.
                  author: { _tag: "human", personId: "p-1", memberId: "m-me" },
                })
              : AsyncResult.failure(
                  Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
                );
          },
        ),
      },
    } as never,
  };
});

import "~/index.css";
import { act, fakeTimers, render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonChatCovered } from "./avalonChatCovered";
import { toastManager } from "../components/ui/toast";
import { avalonOutbox } from "./avalonOutbox";
import { AvalonChatView } from "./AvalonChatView";
import { avalonDraftAtom, avalonDraftKey } from "./avalonDraft";

function setup(refuse: string | null, stopFails = false) {
  // Unsent messages survive a reload in the app; a run here starts with none.
  window.localStorage.removeItem("t3code:avalon:outbox");
  host.sends = [];
  host.refuse = refuse;
  host.stopped = [];
  host.stopFails = stopFails;
  host.again = 0;
  host.firstAnswer = null;
  host.reads = [];
  host.nextReadGate = null;
  host.onReadFinished = null;
  host.readHistory = null;
  host.covered = false;
  host.resetReadLive?.(appAtomRegistry as never);
  host.paused = null;
  host.readPause();
}

const screen = (chatId: string, locale?: string) =>
  render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AvalonChatView environmentId={EnvironmentId.make("env-1")} orgId="org-1" chatId={chatId} />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
    locale === undefined ? {} : { locale },
  );

describe("the message rail", () => {
  const jump = () => page.getByRole("button", { name: /^Jump to message/ });

  it("shows on a wide chat pane, and a keyboard moves through the reader's messages", async () => {
    setup(null);
    await page.viewport(1440, 900);
    await using _screen = await screen("chat-rail");
    await expect.element(page.getByText("Invented answer 3: booked for Saturday.")).toBeVisible();
    await expect.element(jump()).toBeInTheDocument();
    jump().element().focus();
    await expect.element(jump()).toHaveFocus();
    await userEvent.keyboard("{Home}");
    await expect
      .element(jump())
      .toHaveAccessibleName("Jump to message: Invented ask 1: is the van booked?");
    await userEvent.keyboard("{ArrowDown}");
    await expect
      .element(jump())
      .toHaveAccessibleName("Jump to message: Invented ask 2: is the van booked?");
  });
});

describe("a chat's first view", () => {
  it("opens on today and yesterday, and Load earlier activity shows what came before", async () => {
    setup(null);
    await using _screen = await screen("chat-days");
    await expect.element(page.getByText("Invented: the van is booked for Saturday.")).toBeVisible();
    await expect.element(page.getByText("Invented: the van was serviced.")).not.toBeInTheDocument();
    await page.getByRole("button", { name: "Load earlier activity" }).click();
    await expect.element(page.getByText("Invented: the van was serviced.")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Load earlier activity" }))
      .not.toBeInTheDocument();
    expectAvalonScreenAccessible();
  });
});

// Each test writes in its own chat: the outbox is one per page, like the app's.
describe("a task's chat", () => {
  it("names its task once, in the header with the task's mark, and says under it where it stands", async () => {
    setup(null);
    await using _open = await screen("task-doing");
    const pinned = page.getByRole("region", { name: "The task this chat is about" });
    await expect
      .element(
        pinned.getByRole("link", {
          name: "Invented: bake the trial cakes · In progress · 1 of 3 steps",
        }),
      )
      .toBeVisible();
    // One title on the page: the header's.
    await expect
      .element(page.getByRole("heading", { name: "Invented: bake the trial cakes" }))
      .toBeVisible();
    await expect.element(page.getByText("Invented: bake the trial cakes")).toBeVisible();
    await expect.element(page.getByRole("textbox")).toBeVisible();
  });

  it("a dropped task's chat stays to read, with nowhere to write", async () => {
    setup(null);
    await using _dropped = await screen("task-dropped");
    await expect.element(page.getByText("This is closed, so its chat is read only.")).toBeVisible();
    await expect
      .element(page.getByRole("link", { name: "Invented: bake the trial cakes · Dropped" }))
      .toBeVisible();
    await expect.element(page.getByRole("textbox")).not.toBeInTheDocument();
  });

  it("one the reader lost sight of ends as gone, with no retry, and hands back what they hadn't sent", async () => {
    setup(null);
    const key = avalonDraftKey(EnvironmentId.make("env-1"), "org-1", "task-lost");
    appAtomRegistry.set(avalonDraftAtom(key), "Invented: half a reply");
    await using _lost = await screen("task-lost");
    await expect.element(page.getByText("This chat isn't available")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    await expect.element(page.getByText("Invented: half a reply")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Discard" }));
    await expect.element(page.getByText("Invented: half a reply")).not.toBeInTheDocument();
    expect(appAtomRegistry.get(avalonDraftAtom(key))).toBe("");
  });

  it("moves its pinned task live without drawing its messages again", async () => {
    setup(null);
    await using _live = await screen("task-live");
    await expect.element(page.getByText("Invented: the trial cakes are in.")).toBeVisible();
    await expect.element(page.getByRole("link", { name: / · In progress · / })).toBeVisible();
    const drawn = host.feedDraws;
    await act(() => host.moveTask!(appAtomRegistry, "waiting"));
    await expect.element(page.getByRole("link", { name: / · Waiting · / })).toBeVisible();
    expect(host.feedDraws - drawn).toBe(0);
  });
});

const said = () =>
  document.querySelector('p.sr-only[aria-live="polite"][aria-atomic="true"]')?.textContent;

describe("sending from a chat", () => {
  it("lets go of each closed chat's draft subscription without losing its words", async () => {
    setup(null);
    const subscriptions: WeakRef<object>[] = [];
    for (const chatId of ["draft-a", "draft-b", "draft-c"]) {
      await using _screen = await screen(chatId);
      const box = page.getByRole("textbox");
      await userEvent.fill(box, "Invented: " + chatId);
      const atom = avalonDraftAtom(avalonDraftKey(EnvironmentId.make("env-1"), "org-1", chatId));
      expect(appAtomRegistry.get(atom)).toBe("Invented: " + chatId);
      subscriptions.push(new WeakRef(appAtomRegistry.getNodes().get(atom)!));
    }
    await cdp().send("HeapProfiler.collectGarbage");
    expect(subscriptions.filter((ref) => ref.deref() !== undefined)).toHaveLength(0);
    await using _again = await screen("draft-a");
    await expect.element(page.getByRole("textbox")).toHaveValue("Invented: draft-a");
  });

  it("sends what was typed once, to this chat, and empties the box", async () => {
    setup(null);
    await using _screen = await screen("chat-a");
    const box = page.getByRole("textbox");
    // Typing shows the ring an input shows, so the box says it has the keyboard.
    const surface = () => box.element().closest("[data-chat-composer-main-surface]")!;
    (box.element() as HTMLElement).blur();
    await vi.waitFor(() => expect(getComputedStyle(surface()).boxShadow).toBe("none"));
    (box.element() as HTMLElement).focus();
    await vi.waitFor(() => expect(getComputedStyle(surface()).boxShadow).not.toBe("none"));
    await userEvent.type(box, "Invented: the van is booked for Saturday");
    await userEvent.keyboard("{Enter}");
    await userEvent.keyboard("{Enter}");

    await expect.element(box).toHaveValue("");
    await expect.element(page.getByText("Sending…")).not.toBeInTheDocument();
    // One polite line tells a screen reader it went.
    await vi.waitFor(() => expect(said()).toBe("Sent"));
    expect(host.sends).toHaveLength(1);
    expect(host.sends[0]).toMatchObject({
      chatId: "chat-a",
      body: "Invented: the van is booked for Saturday",
    });
  });

  it("empties the box as the send starts, and puts the words back if it isn't kept", async () => {
    setup(null);
    await using _screen = await screen("chat-full");
    const held = Promise.withResolvers<Awaited<ReturnType<typeof avalonOutbox.enqueue>>>();
    using _enqueue = vi.spyOn(avalonOutbox, "enqueue").mockReturnValue(held.promise);
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: the van is booked for Saturday");
    await userEvent.keyboard("{Enter}");

    await expect.element(box).toHaveValue("");
    held.resolve({ _tag: "full" });
    await expect.element(box).toHaveValue("Invented: the van is booked for Saturday");
  });

  it("keeps the words, and anything typed during the send, when the send throws", async () => {
    setup(null);
    await using _screen = await screen("chat-throw");
    const held = Promise.withResolvers<Awaited<ReturnType<typeof avalonOutbox.enqueue>>>();
    using _enqueue = vi.spyOn(avalonOutbox, "enqueue").mockReturnValue(held.promise);
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: the van is booked");
    await userEvent.keyboard("{Enter}");
    await expect.element(box).toHaveValue("");
    await userEvent.type(box, " for Saturday");

    held.reject(new Error("Invented: storage unavailable"));
    await expect.element(box).toHaveValue("Invented: the van is booked for Saturday");
  });

  it("does not announce an old refusal again when a later send is echoed", async () => {
    setup("refused");
    await using _screen = await screen("chat-echo");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: first");
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Not sent: you can't post here");
    expect(said()).toBe("Not sent");

    host.refuse = null;
    await userEvent.type(box, "Invented: next");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() => expect(said()).toBe("Sent"));
    await act(() => avalonOutbox.forgetEchoed(new Set([String(host.sends[1]!.clientMessageId)])));
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Not sent: you can't post here");
    expect(said()).toBe("Sent");
  });

  it("says so when Edit comes too late to take a message back", async () => {
    setup("refused");
    await using _screen = await screen("chat-late-edit");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: the van is booked");
    await userEvent.keyboard("{Enter}");
    // Another tab started sending it just now.
    using _taken = vi.spyOn(avalonOutbox, "discard").mockResolvedValue(null);
    using toasts = vi.spyOn(toastManager, "add");
    await userEvent.click(page.getByRole("button", { name: "Edit" }));
    await vi.waitFor(() =>
      expect(toasts).toHaveBeenCalledWith(
        expect.objectContaining({ title: "Couldn't take this message back." }),
      ),
    );
    await expect.element(box).toHaveValue("");
  });

  it("shows the host's refusal on the message, and Edit puts its words back in the box", async () => {
    setup("refused");
    await using _screen = await screen("chat-b");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: the van is booked for Saturday");
    await userEvent.keyboard("{Enter}");

    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Not sent: you can't post here");
    expect(said()).toBe("Not sent");
    await userEvent.click(page.getByRole("button", { name: "Edit" }));
    await expect.element(box).toHaveValue("Invented: the van is booked for Saturday");
    expect(host.sends).toHaveLength(1);
  });
});

// The Send spot is Stop while an agent here works and the box is empty; the working line has none.
describe("Stop sits beside Send", () => {
  it("stops the one working agent from the composer, and the line says it is stopping", async () => {
    setup(null);
    await using _screen = await screen("chat-one");
    const stop = page.getByRole("button", { name: "Stop Ada" });
    await expect.element(stop).toBeVisible();
    expect(page.getByRole("button", { name: /^Stop/ }).all()).toHaveLength(1);

    const box = page.getByRole("textbox");
    await userEvent.type(box, "x");
    await expect.element(page.getByRole("button", { name: "Submit message" })).toBeVisible();
    // Typing never hides Stop.
    await expect.element(stop).toBeVisible();
    await userEvent.clear(box);
    // Enter in an empty box sends nothing and stops nothing.
    await userEvent.keyboard("{Enter}");
    await expect.element(stop).toBeVisible();
    expect(host.stopped).toEqual([]);

    await userEvent.click(stop);
    const stopping = page.getByRole("button", { name: "Stopping…" });
    await expect.element(stopping).toHaveAttribute("aria-disabled", "true");
    await expect.element(page.getByRole("status").filter({ hasText: /^Stopping…$/ })).toBeVisible();
    // Once Stop is pressed, the person's place is the box again.
    await expect.element(box).toHaveFocus();
    // aria-disabled keeps it focusable; a second click still asks nothing of the host.
    await userEvent.click(stopping, { force: true });
    expect(host.stopped).toEqual(["w-agent-ada"]);
  });

  it("in a direct chat names the agent it stops, in the reader's language, with no dialog", async () => {
    setup(null);
    await using _screen = await screen("chat-one", "de");
    const stop = page.getByRole("button", { name: "Ada stoppen" });
    await userEvent.hover(stop);
    await expect.element(page.getByText("Ada stoppen")).toBeVisible();
    await userEvent.click(stop);
    expect(page.getByRole("alertdialog").query()).toBeNull();
    expect(host.stopped).toEqual(["w-agent-ada"]);
  });

  it("in a group asks which agent in a dialog, and Stop all stops both, one by one where the host has no Stop all", async () => {
    setup(null);
    await using _screen = await screen("chat-two");
    await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
    const dialog = page.getByRole("alertdialog");
    await expect.element(dialog.getByRole("button", { name: "Stop Ada" })).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Stop Finn" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect.element(dialog).not.toBeInTheDocument();
    expect(host.stopped).toEqual([]);

    await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
    await userEvent.click(dialog.getByRole("button", { name: "Stop all" }));
    await expect.element(dialog.getByText("Stopping…").first()).toBeVisible();
    expect(host.stopped).toEqual(["w-agent-ada", "w-agent-finn"]);
  });

  it("in a group with only one running agent stops immediately in one click with no dialog", async () => {
    setup(null);
    await using _screen = await screen("group-one");
    await userEvent.click(page.getByRole("button", { name: "Stop Ada" }));
    expect(page.getByRole("alertdialog").query()).toBeNull();
    expect(host.stopped).toEqual(["w-agent-ada"]);
  });

  it("offers to try again when the host refuses the Stop", async () => {
    setup(null, true);
    await using _screen = await screen("chat-fail");
    await userEvent.click(page.getByRole("button", { name: "Stop Ada" }));
    await expect.element(page.getByRole("button", { name: "Try stopping again" })).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Couldn't stop");
    // A press after a refusal asks the host afresh; it never joins an earlier request.
    await userEvent.click(page.getByRole("button", { name: "Try stopping again" }));
    await vi.waitFor(() => expect(host.again).toBe(1));
  });

  it("keeps Send in its own place after this person sends, so a double click can't stop", async () => {
    setup(null);
    await using _screen = await screen("chat-hold");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: and bring the ladder");
    using _timers = fakeTimers();
    // Wait for enqueue's atom milestone and cross-tab write without moving fake time.
    const queued = Promise.withResolvers<void>();
    const stopWatching = appAtomRegistry.subscribe(
      avalonOutbox.chatAtom(EnvironmentId.make("env-1"), AvalonChatId.make("chat-hold")),
      (rows) => {
        if (rows.length > 0) queued.resolve();
      },
    );
    try {
      await act(async () => {
        box
          .element()
          .dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
          );
        await queued.promise;
        await avalonOutbox.flushWrites();
      });
    } finally {
      stopWatching();
    }
    expect(box.element()).toHaveValue("");

    const stop = page.getByRole("button", { name: "Stop Ada" });
    const send = page.getByRole("button", { name: "Submit message" });
    expect(stop.query()).not.toBeNull();
    expect(send.query()).not.toBeNull();
    // Stop never takes Send's place, so a second click on Send lands on Send.
    expect(stop.element()).not.toBe(send.element());
    await act(() => vi.advanceTimersByTime(AVALON_SEND_HOLD_MS));
    await expect.element(stop).toBeVisible();
    await expect.element(send).toBeVisible();
    expect(host.stopped).toEqual([]);
  });

  it("offers Stop again when the run hasn't stopped after 10 seconds, and a press asks again", async () => {
    setup(null);
    await using _screen = await screen("chat-late");
    const stop = page.getByRole("button", { name: "Stop Ada" });
    await expect.element(stop).toBeVisible();
    using _timers = fakeTimers({ now: Date.parse("2026-11-30T09:05:00.000Z") });
    // userEvent and a retried expect.element move fake time on while they wait, so until the mark
    // the press is a plain DOM click and the page is read once.
    await act(() => stop.element().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const stopping = page.getByRole("button", { name: "Stopping…" });
    expect(stopping.query()).not.toBeNull();
    await act(() => vi.advanceTimersByTime(AVALON_STOP_PENDING_MAX_MS - 1));
    expect(stopping.query()).not.toBeNull();
    await act(() => vi.advanceTimersByTime(1));
    const again = page.getByRole("button", { name: "Stop Ada" });
    await expect.element(again).toBeVisible();
    await expect.element(again).not.toHaveAttribute("aria-disabled");

    await userEvent.click(again);
    await expect.element(stopping).toBeVisible();
    expect(host.stopped).toEqual(["w-agent-ada", "w-agent-ada"]);
    expect(host.again).toBe(1);
  });

  it("keeps the new Stop's window when the first Stop's late answer is a refusal", async () => {
    setup(null);
    let answer = (_sent: boolean) => {};
    host.firstAnswer = new Promise<boolean>((resolve) => (answer = resolve));
    await using _screen = await screen("chat-stale");
    const stop = page.getByRole("button", { name: "Stop Ada" });
    await expect.element(stop).toBeVisible();
    using _timers = fakeTimers({ now: Date.parse("2026-11-30T09:05:00.000Z") });
    await act(() => stop.element().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    await act(() => vi.advanceTimersByTime(AVALON_STOP_PENDING_MAX_MS));
    await act(() => stop.element().dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(host.again).toBe(1);

    await act(async () => {
      answer(false);
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(page.getByRole("button", { name: "Try stopping again" }).query()).toBeNull();
    expect(page.getByRole("button", { name: "Stopping…" }).query()).not.toBeNull();
  });
});

describe("a message set to wait for the reply", () => {
  it("stays in the box, said so, when this browser can't save it", async () => {
    setup(null);
    window.localStorage.removeItem("t3code:avalon:waiting");
    await using _screen = await screen("direct-full");
    const setItem = Storage.prototype.setItem;
    using _full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === "t3code:avalon:waiting") throw new DOMException("full", "QuotaExceededError");
      setItem.call(this, key, value);
    });
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: also bring the ladder");
    await userEvent.click(page.getByRole("button", { name: "Choose when to send" }));
    await userEvent.click(page.getByRole("menuitem", { name: /Send after the reply/ }));

    await expect
      .element(page.getByRole("alert").filter({ hasText: "Not set to wait" }))
      .toBeVisible();
    await expect.element(box).toHaveValue("Invented: also bring the ladder");
    expect(page.getByText("Waiting", { exact: true }).query()).toBeNull();
    expect(host.sends).toEqual([]);
  });

  it("makes one waiting message of one draft, however often the shortcut is pressed while it saves", async () => {
    setup(null);
    window.localStorage.removeItem("t3code:avalon:waiting");
    await using _screen = await screen("direct-twice");
    const box = page.getByRole("textbox");
    await userEvent.type(box, "Invented: also bring the ladder");
    // Another tab is mid-write: this one's save waits for it.
    let release = () => {};
    await new Promise<void>((granted) => {
      void navigator.locks.request(
        "t3code:avalon:waiting",
        () =>
          new Promise<void>((done) => {
            release = done;
            granted();
          }),
      );
    });
    const mod = navigator.platform.includes("Mac") ? "Meta" : "Control";
    try {
      await userEvent.keyboard(`{${mod}>}{Enter}{Enter}{/${mod}}`);
    } finally {
      release();
    }

    await expect.element(box).toHaveValue("");
    await expect.element(page.getByText("Waiting", { exact: true })).toBeVisible();
    const stored = JSON.parse(window.localStorage.getItem("t3code:avalon:waiting")!);
    expect(stored.records.map((record: { body: string }) => record.body)).toEqual([
      "Invented: also bring the ladder",
    ]);
    expect(host.sends).toEqual([]);
  });
});

describe("opening a chat", () => {
  const chat = (message?: string) => (
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AvalonChatView
          environmentId={EnvironmentId.make("env-1")}
          orgId="org-1"
          chatId="chat-covered"
          message={message}
        />
      </SidebarProvider>
    </AppAtomRegistryProvider>
  );
  const box = () => page.getByRole("textbox", { name: /^Message/ });

  it("puts the cursor in the message box", async () => {
    setup(null);
    await using _screen = await render(chat());
    await expect.element(box()).toHaveFocus();
  });

  it("leaves focus alone on a link to a message, or while a dialog is open", async () => {
    setup(null);
    {
      await using _linked = await render(chat("message-1"));
      await expect.element(box()).toBeVisible();
      await expect.element(box()).not.toHaveFocus();
    }
    await using _behind = await render(
      <>
        <div role="dialog" aria-label="Invented">
          <input aria-label="Typing here" autoFocus />
        </div>
        {chat()}
      </>,
    );
    await expect.element(box()).toBeVisible();
    await expect.element(page.getByRole("textbox", { name: "Typing here" })).toHaveFocus();
  });
});

// The main view covers a chat that stays mounted underneath; the person reads a record, not it.
describe("a chat the main view covers", () => {
  const covered = (on: boolean) => (
    <AppAtomRegistryProvider>
      <AvalonChatCovered value={on}>
        <SidebarProvider>
          <AvalonChatView
            environmentId={EnvironmentId.make("env-1")}
            orgId="org-1"
            chatId="chat-covered"
          />
        </SidebarProvider>
      </AvalonChatCovered>
    </AppAtomRegistryProvider>
  );

  it("marks nothing read while covered; back on the chat, what came is new, then read", async () => {
    setup(null);
    await using view = await render(covered(false));
    await expect.element(page.getByText("Invented: the van is booked for Saturday.")).toBeVisible();

    host.covered = true;
    await view.rerender(covered(true));
    await act(() => host.arrive!(appAtomRegistry as never));
    await expect
      .element(page.getByText("Invented: the quote for the van came in."))
      .toBeInTheDocument();

    host.covered = false;
    await view.rerender(covered(false));
    const line = page.getByText("New", { exact: true });
    await expect.element(line).toBeVisible();
    const quote = page.getByText("Invented: the quote for the van came in.").element();
    expect(
      line.element().compareDocumentPosition(quote) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 2, covered: false }]));
    // Another device marked the same message unread while this chat was covered.
    await view.rerender(covered(true));
    await view.rerender(covered(false));
    await vi.waitFor(() =>
      expect(host.reads).toEqual([
        { seq: 2, covered: false },
        { seq: 2, covered: false },
      ]),
    );
  });
});

describe("marking a chat read", () => {
  const openTall = (chatId: string, message?: string) =>
    render(
      <div className="flex h-dvh min-h-0 w-full flex-col">
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <AvalonChatView
              environmentId={EnvironmentId.make("env-1")}
              orgId="org-1"
              chatId={chatId}
              message={message}
            />
          </SidebarProvider>
        </AppAtomRegistryProvider>
      </div>,
    );

  const scroller = () => {
    const node = document.querySelector<HTMLElement>(".scrollbar-gutter-both");
    expect(node).not.toBeNull();
    return node!;
  };

  const distanceFromEnd = (node: HTMLElement) =>
    node.scrollHeight - node.scrollTop - node.clientHeight;

  const hideTab = () => {
    const spy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    return () => {
      spy.mockRestore();
      document.dispatchEvent(new Event("visibilitychange"));
    };
  };

  const scrollToBottom = async (node: HTMLElement) => {
    await vi.waitFor(async () => {
      await act(() => {
        node.scrollTop = node.scrollHeight;
        node.dispatchEvent(new Event("scroll"));
      });
      expect(distanceFromEnd(node)).toBeLessThanOrEqual(2);
    });
  };

  it("does not mark read when opened on an older message above unread messages, then marks read on scrolling to the bottom", async () => {
    setup(null);
    await page.viewport(1024, 600);
    await using _view = await openTall("chat-read-tall", "chat-read-tall-2");
    await expect
      .element(page.getByText(/Invented update 2: crate 2 checked and logged\./))
      .toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeGreaterThan(100));
    expect(host.reads).toEqual([]);

    // Landing on the message takes a few frames and can undo a scroll made meanwhile.
    await vi.waitFor(async () => {
      await scrollToBottom(scroller());
      expect(host.reads).toEqual([{ seq: 30, covered: false }]);
    });
  });

  it("does not mark read when opened at the New divider above more than a screen of unread messages, then marks read at the bottom", async () => {
    setup(null);
    await page.viewport(1024, 600);
    await using _view = await openTall("chat-read-tall");
    await expect.element(page.getByText("New", { exact: true })).toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeGreaterThan(100));
    expect(host.reads).toEqual([]);

    await scrollToBottom(scroller());
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 30, covered: false }]));
  });

  it("marks read normally when opening a short unread chat or jumping to the newest message", async () => {
    setup(null);
    await page.viewport(1024, 600);
    {
      await using _short = await openTall("chat-read-short");
      await expect.element(page.getByText("Invented short update 3: van ready.")).toBeVisible();
      await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 3, covered: false }]));
    }
    setup(null);
    {
      await using _newest = await openTall("chat-read-tall", "chat-read-tall-30");
      await expect
        .element(page.getByText(/Invented update 30: crate 30 checked and logged\./))
        .toBeVisible();
      await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 30, covered: false }]));
    }
  });

  it("waits to mark read while the tab is hidden, and marks read once the tab becomes visible", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const restoreTab = hideTab();
    try {
      await using _view = await openTall("chat-read-short");
      await expect.element(page.getByText("Invented short update 3: van ready.")).toBeVisible();
      expect(host.reads).toEqual([]);

      await act(() => {
        restoreTab();
      });
      await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 3, covered: false }]));
    } finally {
      restoreTab();
    }
  });

  it("does not fire a follow-up markRead after an earlier one finishes if the tab went hidden meanwhile, then marks read on return", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const gate = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    host.nextReadGate = gate.promise;
    host.onReadFinished = () => finished.resolve();
    await using _view = await openTall("chat-read-live");
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 20, covered: false }]));

    await act(() => host.arriveReadLive!(appAtomRegistry as never));
    await expect
      .element(page.getByText(/Invented live update 21: final crate arrived/))
      .toBeInTheDocument();

    const spy = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      // Even before visibilitychange reaches React, resolving the in-flight markRead must not
      // chain a follow-up while document.visibilityState is hidden.
      await act(async () => {
        gate.resolve();
        await finished.promise;
      });
      await act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(host.reads).toEqual([{ seq: 20, covered: false }]);

      spy.mockRestore();
      await act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await vi.waitFor(() =>
        expect(host.reads).toEqual([
          { seq: 20, covered: false },
          { seq: 21, covered: false },
        ]),
      );
    } finally {
      spy.mockRestore();
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });

  it("does not fire a follow-up markRead after an earlier one finishes if the reader scrolled up meanwhile, then marks read at the bottom", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const gate = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    host.nextReadGate = gate.promise;
    host.onReadFinished = () => finished.resolve();
    await using _view = await openTall("chat-read-live");
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 20, covered: false }]));

    await act(() => host.arriveReadLive!(appAtomRegistry as never));
    const node = scroller();
    await vi.waitFor(() => expect(node.scrollHeight).toBeGreaterThan(node.clientHeight + 100));

    // User wheels up and the first mark-read resolves before React re-renders.
    node.dispatchEvent(new WheelEvent("wheel", { deltaY: -400, bubbles: true }));
    node.scrollTop = 0;
    node.dispatchEvent(new Event("scroll"));
    await act(async () => {
      gate.resolve();
      await finished.promise;
    });
    expect(host.reads).toEqual([{ seq: 20, covered: false }]);
    await expect.element(page.getByRole("button", { name: "Scroll to end" })).toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(node)).toBeGreaterThan(100));
    // Wait two frames so LegendList's scroll-state listener reports leaving the end (`away = true`).
    await act(
      () =>
        new Promise<void>((resolve) =>
          // oxlint-disable-next-line t3code/no-frame-waits-in-browser-tests -- LegendList reports leaving the end on its post-scroll animation frame
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );

    await scrollToBottom(node);
    await vi.waitFor(() =>
      expect(host.reads).toEqual([
        { seq: 20, covered: false },
        { seq: 21, covered: false },
      ]),
    );
  });

  it("does not wedge read marks or end-pinning when opened on an undrawn message", async () => {
    setup(null);
    await page.viewport(1024, 600);
    await using _view = await openTall("chat-read-undrawn", "undrawn-note-1");
    await expect.element(page.getByText("Invented undrawn reply 3: all good.")).toBeVisible();
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 3, covered: false }]));
    expect(page.getByRole("button", { name: "Scroll to end" }).query()).toBeNull();
  });

  it("does not prematurely mark unread messages read when a seek history page fails at the top, and recovers cleanly", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const { makeAvalonFixtureMessages } =
      await import("@t3tools/client-runtime/avalon/avalonChatFixtures");
    const [template] = makeAvalonFixtureMessages(1);
    let calls = 0;
    host.readHistory = async () => {
      calls += 1;
      if (calls === 1) return { ok: false };
      return {
        ok: true,
        hasMore: false,
        messages: [
          {
            ...template,
            messageId: "seek-fail-target",
            chatId: "chat-read-seek-fail",
            seq: 90,
            body: "Invented older target 90: found after retry.",
            replyTo: null,
            createdAt: "2026-11-30T08:15:00.000Z",
            author: {
              _tag: "agent",
              agentId: "agent-ada",
              memberId: "m-ada",
              ownerPersonId: "p-1",
              threadId: "thread-ada",
            },
          },
        ],
      };
    };

    await using _view = await openTall("chat-read-seek-fail", "seek-fail-target");
    await expect.element(page.getByText("Couldn't load earlier messages.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Retry loading earlier" })).toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeGreaterThan(100));
    expect(host.reads).toEqual([]);

    // Retrying loads the older target and lands on it without marking newer messages read.
    await userEvent.click(page.getByRole("button", { name: "Retry loading earlier" }));
    await expect
      .element(page.getByText("Invented older target 90: found after retry."))
      .toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeGreaterThan(100));
    expect(host.reads).toEqual([]);

    // Scrolling to the bottom then marks read cleanly.
    await scrollToBottom(scroller());
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 130, covered: false }]));
  });

  it("scrolls cleanly to the end without stranding mid-history when a paged seek target is gone", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const { makeAvalonFixtureMessages } =
      await import("@t3tools/client-runtime/avalon/avalonChatFixtures");
    const [template] = makeAvalonFixtureMessages(1);
    host.readHistory = async () => ({
      ok: true,
      hasMore: false,
      messages: Array.from({ length: 30 }, (_, index) => {
        const seq = 21 + index;
        return {
          ...template,
          messageId: `chat-read-seek-gone-${seq}`,
          chatId: "chat-read-seek-gone",
          seq,
          body: `Invented older shipment ${seq}: archived manifest.\nHistory line for ${seq}.`,
          replyTo: null,
          createdAt: new Date(Date.parse("2026-11-30T08:00:00.000Z") + seq * 60_000).toISOString(),
          author: {
            _tag: "agent",
            agentId: "agent-ada",
            memberId: "m-ada",
            ownerPersonId: "p-1",
            threadId: "thread-ada",
          },
        };
      }),
    });

    await using _view = await openTall("chat-read-seek-gone", "seek-gone-missing");
    await expect
      .element(page.getByText("That message isn’t available in this chat."))
      .toBeVisible();
    await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeLessThanOrEqual(2));
    await expect
      .element(page.getByText(/Invented seek-gone update 80: shipment 80 staged\./))
      .toBeVisible();
    await vi.waitFor(() => expect(host.reads).toEqual([{ seq: 80, covered: false }]));
  });

  it("keeps the reader's place when clicking a quote during an opening scroll instead of snapping back to the bottom", async () => {
    setup(null);
    await page.viewport(1024, 600);
    const clicked = Promise.withResolvers<void>();
    const observer = new MutationObserver(() => {
      const button = document.querySelector<HTMLButtonElement>(
        'button[aria-label^="Replying to Ada: Invented quoted origin: bring the tall ladder."]',
      );
      if (button === null) return;
      observer.disconnect();
      button.click();
      clicked.resolve();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      // Open on the newest message without waiting for its opening scroll to settle; click the
      // quote on the very first frame it mounts while scrollToIndex is still in flight.
      const opening = openTall("chat-read-quote", "chat-read-quote-30");
      await clicked.promise;
      await using _view = await opening;
      await vi.waitFor(() => expect(distanceFromEnd(scroller())).toBeGreaterThan(100));
      await expect
        .element(
          page.getByRole("article", { name: /Invented quoted origin: bring the tall ladder\./ }),
        )
        .toBeVisible();
      await expect.element(page.getByRole("button", { name: "Scroll to end" })).toBeVisible();
      expect(host.reads).toEqual([]);
    } finally {
      observer.disconnect();
    }
  });
});

describe("the line above the box while agents are stopped", () => {
  // Set VITE_AVALON_STOP_PICTURES to a folder name to save the line as pictures next to this file.
  async function snap(name: string) {
    const folder = import.meta.env.VITE_AVALON_STOP_PICTURES;
    if (!folder) return;
    document.body.style.background = "var(--background)";
    for (const theme of ["light", "dark"] as const) {
      document.documentElement.classList.toggle("dark", theme === "dark");
      for (const width of [390, 1100]) {
        await page.viewport(width, 700);
        await page.screenshot({ path: `__screenshots__/${folder}/${name}-${width}-${theme}.png` });
      }
    }
    document.documentElement.classList.remove("dark");
    document.body.style.background = "";
  }

  it("says what still runs while anything does, then all stopped once it ends", async () => {
    setup(null);
    host.paused = { agents: ["agent-ledger", "agent-scout"], other: false };
    host.readPause();
    await using _screen = await screen("chat-one");
    await expect
      .element(page.getByText("Paused, but these are still running: Ledger and Scout."))
      .toBeVisible();
    expect(page.getByText(/^All agents are stopped\./).elements()).toHaveLength(0);
    await snap("chat-line-partial");
    // The host says the last one ended: the line reads all stopped without a reload.
    host.paused = { agents: [], other: false };
    host.readPause();
    await expect.element(page.getByText(/^All agents are stopped\./)).toBeVisible();
    expect(page.getByText(/still running/).elements()).toHaveLength(0);
  });

  it("reads the agent list for the stop line only while the company is paused", async () => {
    setup(null);
    host.paused = null;
    host.readPause();
    host.leadsReads = 0;
    // A group's screen reads no agent list of its own.
    await using _screen = await screen("chat-two");
    await expect.element(page.getByRole("button", { name: /^Stop/ })).toBeVisible();
    expect(host.leadsReads).toBe(0);
    host.paused = { agents: ["agent-ledger"], other: false };
    host.readPause();
    await expect
      .element(page.getByText("Paused, but this is still running: Ledger."))
      .toBeVisible();
    expect(host.leadsReads).toBeGreaterThan(0);
  });
});
