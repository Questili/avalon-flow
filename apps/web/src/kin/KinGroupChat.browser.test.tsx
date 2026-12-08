import { EnvironmentId } from "@t3tools/contracts";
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
vi.mock(import("./useKinHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinHostAt: (() => ({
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
  kinHostConnected: () => true,
}));
vi.mock(import("../state/presentation"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom } = await import("effect/reactivity");
  const connected = Atom.make(new Map([["env-1", { connection: { phase: "connected" } }]]));
  return {
    ...real,
    environmentPresentations: { ...real.environmentPresentations, presentationsAtom: connected },
  } as never;
});
vi.mock(import("./KinComposerAttachments"), async (importOriginal) => ({
  ...(await importOriginal()),
  KinComposerAttachmentStrip: () => null,
  useKinComposerAttachments: (() => ({
    count: 0,
    refusal: null,
    blockReason: null,
    canAttach: false,
    add: async () => false,
    settle: async () => ({ _tag: "ready", attachments: [], images: [] }),
    clear: () => {},
  })) as never,
}));
vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => host.ownerLevel,
}));
vi.mock(import("./KinChatRail"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    useKinChatRail: ((...args: Parameters<typeof real.useKinChatRail>) => {
      host.feedRenders++;
      return real.useKinChatRail(...args);
    }) as typeof real.useKinChatRail,
  };
});
vi.mock(import("./KinMessageRows"), async (importOriginal) => {
  const real = await importOriginal();
  const Row = real.KinMessageRow;
  return {
    ...real,
    KinMessageRow: ((props: Parameters<typeof Row>[0]) => {
      host.rowRenders++;
      return <Row {...props} />;
    }) as typeof Row,
  };
});
vi.mock(import("./kinPictures"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult } = await import("effect/reactivity");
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
  const profiles = AsyncResult.success({
    profiles: [
      profile("p-meera", "Meera", "meera-i"),
      profile("p-sam1", "Sam", "samlee"),
      profile("p-sam2", "Sam", "sampatel"),
      profile("p-ana", "Ana", "ana-k"),
      profile("p-ravi", "Ravi", "ravi"),
    ],
  });
  return { ...real, useKinProfiles: (() => profiles) as never };
});
vi.mock(import("./kinClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const { emptyKinChat } = await import("@t3tools/client-runtime/kin/kinInboxModel");
  const { makeKinFixtureMessages } = await import("@t3tools/client-runtime/kin/kinChatFixtures");
  const [posted] = makeKinFixtureMessages(1);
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
    ...emptyKinChat,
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
    const registry = (globalThis as { __kinRegistry?: { get: Function; set: Function } })
      .__kinRegistry!;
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
  const inbox = Atom.make(synced({ chats: [...chats.keys()].map(summary) }));
  const orgs = Atom.make(AsyncResult.success({ orgs: [], me: [] }));
  const command = (label: string, record: (input: Record<string, unknown>) => void) => ({
    label,
    permissionAtom: () => allowed,
    run: commandRun(
      async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
        record(input);
        return AsyncResult.success({ interrupted: 2, cancelled: 0 });
      },
    ),
  });
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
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
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { KinChatView } from "./KinChatView";
import { kinNowMs } from "@t3tools/client-runtime/kin/kinNow";

(globalThis as { __kinRegistry?: unknown }).__kinRegistry = appAtomRegistry;

function setup(ownerLevel = true) {
  window.localStorage.removeItem("t3code:kin:outbox");
  host.typing = [];
  host.stopAll = [];
  host.stopped = [];
  host.sends = [];
  host.ownerLevel = ownerLevel;
  host.stopAllFound = 2;
  appAtomRegistry.set(host.stopAllAllowed as never, true as never);
  host.feedRenders = 0;
  host.rowRenders = 0;
}

const screen = (chatId: string) =>
  render(
    <AppAtomRegistryProvider>
      <KinChatView environmentId={EnvironmentId.make("env-1")} orgId="org-1" chatId={chatId} />
    </AppAtomRegistryProvider>,
  );

// Typing marks are times on the app clock, as the stream stamps them.
const soon = (ms: number) => kinNowMs() + ms;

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

  it("shows who a sent message named", async () => {
    setup();
    await using _screen = await screen("chat-crew");
    const bubble = page.getByRole("article").filter({ hasText: "can we split it?" });
    await expect.element(bubble.getByText("@Finance")).toHaveProperty("tagName", "STRONG");
    await expect.element(bubble.getByText("@samlee")).toHaveProperty("tagName", "STRONG");
  });

  it("shows as named exactly whom the host named: handles too, never inside a link or an address", async () => {
    setup();
    await using _screen = await screen("chat-handles");
    const bubble = page.getByRole("article").filter({ hasText: "the quote" });
    await expect.element(bubble.getByText("@ana-k")).toHaveProperty("tagName", "STRONG");
    await expect.element(bubble.getByText("@meera-i")).toHaveProperty("tagName", "STRONG");
    await expect
      .element(bubble.getByRole("link", { name: "the quote" }))
      .toHaveAttribute("href", "https://x.example/@Finance");
    const strong = [...bubble.element().querySelectorAll("strong")].map((one) => one.textContent);
    expect(strong).toEqual(["@ana-k", "@meera-i", "@Finance"]);
  });

  it("says once in the empty box that agents here answer only when named", async () => {
    setup();
    await using _screen = await screen("chat-named");
    await expect
      .element(page.getByRole("textbox"))
      .toHaveAttribute("placeholder", "Name an agent with @ to get an answer");
  });
});

describe("Stop all", () => {
  it("stops every agent answering in one call from where Stop is", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "Stop all" }));
    await expect.element(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
    expect(host.stopAll).toEqual(["chat-busy"]);
    expect(host.stopped).toEqual([]);
  });

  it("stops them all from the Stop shortcut too, where someone set one", async () => {
    setup();
    await using _screen = await screen("chat-busy");
    await userEvent.click(page.getByRole("textbox"));
    await userEvent.keyboard("{Control>}.{/Control}");
    await expect.element(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
    expect(host.stopAll).toEqual(["chat-busy"]);
  });

  it("says plainly when the host found nothing running", async () => {
    setup();
    host.stopAllFound = 0;
    await using _screen = await screen("chat-busy");
    await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "Stop all" }));
    await expect.element(page.getByText("Nothing was running").first()).toBeVisible();
    expect(host.stopAll).toEqual(["chat-busy"]);
    expect(host.stopped).toEqual([]);
  });

  it("asks for each run instead where this person may not stop all at once", async () => {
    setup();
    appAtomRegistry.set(host.stopAllAllowed as never, false as never);
    await using _screen = await screen("chat-busy");
    await userEvent.click(page.getByRole("button", { name: "Stop", exact: true }));
    await userEvent.click(page.getByRole("menuitem", { name: "Stop all" }));
    await expect.element(page.getByRole("button", { name: "Stopping…" })).toBeVisible();
    expect(host.stopAll).toEqual([]);
    expect(host.stopped).toEqual(["w-agent-finance", "w-agent-growth"]);
  });

  it("is not offered to a teammate who started neither run", async () => {
    setup(false);
    await using _screen = await screen("chat-theirs");
    await expect.element(page.getByText("Invented: the banner quote is 120.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Stop/ })).not.toBeInTheDocument();
  });
});
