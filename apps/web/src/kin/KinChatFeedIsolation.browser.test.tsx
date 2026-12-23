import {
  applyKinChatEvent,
  applyKinInboxEvent,
  type KinChatState,
  type KinInboxState,
} from "@t3tools/client-runtime/kin/kinInboxModel";
import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinOrgId,
  KinWakeupId,
  type KinChatSummary,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const BASE_TIME_MS = Date.parse("2026-12-08T10:00:00.000Z");

const tracker = vi.hoisted(() => ({
  feedRowsCalls: 0,
  messageRowRenders: 0,
  chatAtom: null as Atom.Writable<unknown> | null,
  inboxAtom: null as Atom.Writable<unknown> | null,
  initialChat: null as KinChatState | null,
  initialInbox: null as KinInboxState | null,
}));

vi.mock(import("@t3tools/client-runtime/kin/kinChatScreen"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    kinChatFeedRows: (...args: Parameters<typeof real.kinChatFeedRows>) => {
      tracker.feedRowsCalls += 1;
      return real.kinChatFeedRows(...args);
    },
  };
});

vi.mock(import("./KinMessageRows"), async (importOriginal) => {
  const real = await importOriginal();
  const Row = real.KinMessageRow;
  return {
    ...real,
    KinMessageRow: ((props: Parameters<typeof Row>[0]) => {
      tracker.messageRowRenders += 1;
      return <Row {...props} />;
    }) as typeof Row,
  };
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
            agents: [{ agentId: "agent-ada", displayName: "Ada", retired: false }],
          },
        ],
        me: [{ orgId: "org-1", personId: "p-1", displayName: "Nish" }],
      },
    },
  })) as never,
  kinHostConnected: () => true,
}));

vi.mock(import("../state/presentation"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const connected = A.make(new Map([["env-1", { connection: { phase: "connected" } }]]));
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

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult: AR, Atom: A } = await import("effect/reactivity");
  const { emptyKinChat: empty } = await import("@t3tools/client-runtime/kin/kinInboxModel");
  const { makeKinFixtureMessages: makeMsgs } =
    await import("@t3tools/client-runtime/kin/kinChatFixtures");
  const baseTime = Date.parse("2026-12-08T10:00:00.000Z");
  const messages = makeMsgs(12).map((m, i) => ({
    ...m,
    chatId: "chat-iso" as KinChatId,
    orgId: "org-1" as KinOrgId,
    createdAt: new Date(baseTime - (12 - i) * 30_000).toISOString(),
  }));
  const chatState: KinChatState = { ...empty, messages, contiguousSeq: 12 };
  const summary = (chatId: string, lastSeq: number): KinChatSummary =>
    ({
      orgId: KinOrgId.make("org-1"),
      chatId: KinChatId.make(chatId),
      kind: "direct",
      title: chatId,
      teamId: null,
      members: [],
      lastSeq,
      unreadCount: 0,
      archivedAt: null,
    }) as unknown as KinChatSummary;
  const inboxState: KinInboxState = {
    chats: [summary("chat-iso", 12), summary("chat-other", 1)],
    waiting: [],
  };
  tracker.initialChat = chatState;
  tracker.initialInbox = inboxState;
  const chatAtom = A.make(
    AR.success({ value: chatState, live: true, savedAt: new Date(baseTime).toISOString() }),
  );
  const inboxAtom = A.make(
    AR.success({ value: inboxState, live: true, savedAt: new Date(baseTime).toISOString() }),
  );
  tracker.chatAtom = chatAtom as Atom.Writable<unknown>;
  tracker.inboxAtom = inboxAtom as Atom.Writable<unknown>;
  const allowed = A.make(true);
  const nope = A.make(false);
  const noPins = A.make(AR.success({ pins: [] }));
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      chat: () => chatAtom,
      inbox: () => inboxAtom,
      chatPinsSupported: () => nope,
      chatPins: () => noPins,
      leadInterrupt: { ...real.kinClient.leadInterrupt, permissionAtom: () => allowed },
      chatStopAll: { ...real.kinClient.chatStopAll, permissionAtom: () => allowed },
      leadRestore: { ...real.kinClient.leadRestore, permissionAtom: () => allowed },
      react: { ...real.kinClient.react, permissionAtom: () => allowed },
      retryReply: { ...real.kinClient.retryReply, permissionAtom: () => allowed },
    },
  } as never;
});

import "~/index.css";
import { act, render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinChatView } from "./KinChatView";

describe("KinChatView feed isolation", () => {
  it("streams draft deltas and ignores unrelated inbox updates without re-rendering the feed", async () => {
    await using _screen = await render(
      <div style={{ height: 600, width: 800, display: "flex" }}>
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <KinChatView
              environmentId={EnvironmentId.make("env-1")}
              orgId="org-1"
              chatId="chat-iso"
            />
          </SidebarProvider>
        </AppAtomRegistryProvider>
      </div>,
    );
    await expect.element(page.getByRole("textbox")).toBeVisible();

    // Unrelated inbox chat update triggers zero feed rebuilds and zero sibling row renders.
    tracker.feedRowsCalls = 0;
    tracker.messageRowRenders = 0;
    const nextInbox = applyKinInboxEvent(tracker.initialInbox!, {
      _tag: "chat",
      chat: {
        orgId: KinOrgId.make("org-1"),
        chatId: KinChatId.make("chat-other"),
        kind: "direct",
        title: "chat-other",
        teamId: null,
        members: [],
        lastSeq: 99,
        unreadCount: 5,
        archivedAt: null,
      } as unknown as KinChatSummary,
      cursor: null,
    });
    await act(async () => {
      appAtomRegistry.set(
        tracker.inboxAtom as never,
        AsyncResult.success({
          value: nextInbox,
          live: true,
          savedAt: new Date(BASE_TIME_MS + 1_000).toISOString(),
        }) as never,
      );
    });
    expect(tracker.feedRowsCalls).toBe(0);
    expect(tracker.messageRowRenders).toBe(0);

    // Start a streaming draft, then emit deltas: only the draft row updates.
    let chatState = tracker.initialChat!;
    let offset = 0;
    const emitDraft = (chunk: string, idx: number) => {
      const at = new Date(BASE_TIME_MS + 2_000 + idx * 16).toISOString();
      chatState = applyKinChatEvent(
        chatState,
        {
          _tag: "draft",
          draftId: "draft-turn",
          sourceWakeupId: KinWakeupId.make("w-1"),
          agentId: KinAgentId.make("agent-ada"),
          offset,
          text: chunk,
        },
        at,
      );
      offset += chunk.length;
      appAtomRegistry.set(
        tracker.chatAtom as never,
        AsyncResult.success({ value: chatState, live: true, savedAt: at }) as never,
      );
    };

    emitDraft("Working on it", 0);
    await expect.element(page.getByText("Working on it")).toBeVisible();

    tracker.feedRowsCalls = 0;
    tracker.messageRowRenders = 0;
    for (let i = 1; i <= 10; i++) emitDraft(` delta-${i}`, i);
    await expect.element(page.getByText(/delta-10/)).toBeVisible();
    expect(tracker.feedRowsCalls).toBe(0);
    expect(tracker.messageRowRenders).toBe(0);
  });
});
