import {
  applyAvalonInboxEvent,
  type AvalonChatState,
  type AvalonInboxState,
} from "@t3tools/client-runtime/avalon/avalonInboxModel";
import { AvalonChatId, AvalonOrgId, type AvalonChatSummary } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const BASE_TIME_MS = Date.parse("2026-12-08T10:00:00.000Z");

const tracker = vi.hoisted(() => ({
  feedRowsCalls: 0,
  messageRowRenders: 0,
  chatAtom: null as Atom.Writable<unknown> | null,
  inboxAtom: null as Atom.Writable<unknown> | null,
  initialChat: null as AvalonChatState | null,
  initialInbox: null as AvalonInboxState | null,
}));

vi.mock(import("@t3tools/client-runtime/avalon/avalonChatScreen"), async (importOriginal) => {
  const real = await importOriginal();
  return {
    ...real,
    avalonChatFeedRows: (...args: Parameters<typeof real.avalonChatFeedRows>) => {
      tracker.feedRowsCalls += 1;
      return real.avalonChatFeedRows(...args);
    },
  };
});

vi.mock(import("./AvalonMessageRows"), async (importOriginal) => {
  const real = await importOriginal();
  const Row = real.AvalonMessageRow;
  return {
    ...real,
    AvalonMessageRow: ((props: Parameters<typeof Row>[0]) => {
      tracker.messageRowRenders += 1;
      return <Row {...props} />;
    }) as typeof Row,
  };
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
            agents: [{ agentId: "agent-ada", displayName: "Ada", retired: false }],
          },
        ],
        me: [{ orgId: "org-1", personId: "p-1", displayName: "Nish" }],
      },
    },
  })) as never,
  avalonHostConnected: () => true,
}));

vi.mock(import("../state/presentation"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A } = await import("effect/reactivity");
  const connected = A.make(new Map([["env-1", { entry: {}, connection: { phase: "connected" } }]]));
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

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult: AR, Atom: A } = await import("effect/reactivity");
  const { emptyAvalonChat: empty } =
    await import("@t3tools/client-runtime/avalon/avalonInboxModel");
  const { makeAvalonFixtureMessages: makeMsgs } =
    await import("@t3tools/client-runtime/avalon/avalonChatFixtures");
  const baseTime = Date.parse("2026-12-08T10:00:00.000Z");
  const messages = makeMsgs(12).map((m, i) => ({
    ...m,
    chatId: "chat-iso" as AvalonChatId,
    orgId: "org-1" as AvalonOrgId,
    createdAt: new Date(baseTime - (12 - i) * 30_000).toISOString(),
  }));
  const chatState: AvalonChatState = { ...empty, messages, contiguousSeq: 12 };
  const summary = (chatId: string, lastSeq: number): AvalonChatSummary =>
    ({
      orgId: AvalonOrgId.make("org-1"),
      chatId: AvalonChatId.make(chatId),
      kind: "direct",
      title: chatId,
      teamId: null,
      members: [],
      lastSeq,
      unreadCount: 0,
      archivedAt: null,
    }) as unknown as AvalonChatSummary;
  const inboxState: AvalonInboxState = {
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
    avalonClient: {
      ...real.avalonClient,
      chat: () => chatAtom,
      inbox: () => inboxAtom,
      chatPinsSupported: () => nope,
      chatPins: () => noPins,
      leadInterrupt: { ...real.avalonClient.leadInterrupt, permissionAtom: () => allowed },
      chatStopAll: { ...real.avalonClient.chatStopAll, permissionAtom: () => allowed },
      leadRestore: { ...real.avalonClient.leadRestore, permissionAtom: () => allowed },
      react: { ...real.avalonClient.react, permissionAtom: () => allowed },
      retryReply: { ...real.avalonClient.retryReply, permissionAtom: () => allowed },
    },
  } as never;
});

import "~/index.css";
import { act, render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonChatView } from "./AvalonChatView";

describe("AvalonChatView feed isolation", () => {
  it("ignores unrelated inbox updates without re-rendering the feed", async () => {
    await using _screen = await render(
      <div style={{ height: 600, width: 800, display: "flex" }}>
        <AppAtomRegistryProvider>
          <SidebarProvider>
            <AvalonChatView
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
    const nextInbox = applyAvalonInboxEvent(tracker.initialInbox!, {
      _tag: "chat",
      chat: {
        orgId: AvalonOrgId.make("org-1"),
        chatId: AvalonChatId.make("chat-other"),
        kind: "direct",
        title: "chat-other",
        teamId: null,
        members: [],
        lastSeq: 99,
        unreadCount: 5,
        archivedAt: null,
      } as unknown as AvalonChatSummary,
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
  });
});
