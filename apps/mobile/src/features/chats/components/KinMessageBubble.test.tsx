import type { KinOutboxEntry } from "@t3tools/client-runtime/kin/kinOutbox";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { asked, box, nothing } = vi.hoisted(() => ({
  asked: [] as Array<string>,
  box: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  nothing: () => null,
}));

vi.mock("react-native", () => ({
  // A tap is a click; a touch-and-hold is a double click here.
  Pressable: ({ children, onPress, onLongPress, disabled }: Props) => (
    <button
      type="button"
      disabled={disabled === true}
      onClick={onPress as (() => void) | undefined}
      onDoubleClick={onLongPress as (() => void) | undefined}
    >
      {children}
    </button>
  ),
  StyleSheet: { create: <T,>(styles: T) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  View: box,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Dialog", () => ({
  confirm: (ask: { readonly title: string }) => asked.push(ask.title),
}));
vi.mock("../../../components/ui/FilePreviewGallery", () => ({ FilePreviewGallery: nothing }));
vi.mock("../../../components/ui/Button", () => ({ Button: nothing }));
vi.mock("../../../components/ui/Chip", () => ({ Chip: nothing }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: nothing }));
vi.mock("expo-haptics", () => ({}));
vi.mock("expo-clipboard", () => ({ setStringAsync: async () => true }));
vi.mock("expo-image", () => ({ Image: nothing }));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("@legendapp/list/react-native", () => ({ useViewabilityAmount: () => {} }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("../../../lib/sentImageHandoff", () => ({ sentImageHandoff: {} }));
vi.mock("../../../native/SelectableMarkdownText", () => ({ SelectableMarkdownText: nothing }));
vi.mock("../../threads/ThreadFeed", () => ({
  AgentMessageFoldHeader: nothing,
  MessageAttachmentList: nothing,
}));
vi.mock("../../threads/messageImageGallery", () => ({ attachmentImageGallery: () => [] }));
vi.mock("../state/kinOutboxDelivery", () => ({ kinOutbox: { deliver: () => {} } }));
vi.mock("../widgets/KinVisual", () => ({ KinVisualInView: nothing }));
vi.mock("../widgets/KinWidgetView", () => ({ KinWidgetView: nothing }));
vi.mock("../widgets/KinAskBlocks", () => ({ KIN_ASK_PHONE_COPY: {} }));
vi.mock("../widgets/KinCardGroup", () => ({ KinCardGroup: nothing }));
vi.mock("./KinAskSheet", () => ({ KinAskSheet: nothing }));
vi.mock("./KinAttachmentImage", () => ({ KinAttachmentImage: nothing }));
vi.mock("./KinAvatar", () => ({ KinAvatar: nothing }));
vi.mock("./kinTextGrows", () => ({ kinLines: () => 1, useKinTextGrows: () => false }));
vi.mock("./KinDocRefs", () => ({ KinDocRefs: () => <p>doc link</p> }));
vi.mock("./KinMessagePage", () => ({
  KinLinkedText: nothing,
  KinMessagePage: nothing,
  useKinOpenTarget: () => () => {},
}));

import { buildKinFeedRows } from "@t3tools/client-runtime/kin/kinChatFeed";
import { makeKinFixtureMessages } from "@t3tools/client-runtime/kin/kinChatFixtures";
import type { KinMessage } from "@t3tools/contracts";

import { KinMessageBubble, KinPendingBubble } from "./KinMessageBubble";

const refused = (extra: Partial<KinOutboxEntry> = {}) =>
  ({
    environmentId: "env-1",
    chatId: "chat-1",
    clientMessageId: "m-1",
    body: "Send the proofs to the north desk.",
    createdAt: "2026-12-08T09:00:00.000Z",
    error: "Couldn't send that.",
    state: "failed",
    sent: null,
    ...extra,
  }) as unknown as KinOutboxEntry;

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function bubble(entry: KinOutboxEntry) {
  const said = { edited: 0, deleted: 0 };
  asked.length = 0;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <KinPendingBubble
        entry={entry}
        environmentId={"env-1" as never}
        orgId="org-1"
        onPressPreview={() => {}}
        connected
        continues={false}
        onEdit={() => (said.edited += 1)}
        onDiscard={() => (said.deleted += 1)}
      />,
    ),
  );
  unmount = () => act(async () => root.unmount());
  const find = (text: string) =>
    [...container.querySelectorAll("button")].find((one) => one.textContent === text);
  const tap = (text: string) => act(async () => find(text)?.click());
  return { said, find, tap, container };
}

describe("an unsent message on the phone", () => {
  it("edits on a tap of its words and deletes only from Delete, with no ask", async () => {
    const { said, tap } = await bubble(refused());
    await tap("Send the proofs to the north desk.");
    expect(said).toEqual({ edited: 1, deleted: 0 });
    await tap("Delete");
    expect(said).toEqual({ edited: 1, deleted: 1 });
    expect(asked).toEqual([]);
  });

  it("lays out a long one folded while it sends", async () => {
    const body = Array.from({ length: 60 }, (_, at) => `Invented site note ${at + 1}.`).join("\n");
    const { container } = await bubble(refused({ body, state: "sending", error: null } as never));
    expect(container.textContent).toContain("Invented site note 40.");
    expect(container.textContent).not.toContain("Invented site note 60.");
  });

  it("never deletes one with a doc link on a tap, and asks before Delete drops it", async () => {
    const entry = refused({ refs: [{ docId: "doc-1" }] as never });
    const { said, tap } = await bubble(entry);
    await tap("Send the proofs to the north desk.");
    expect(said).toEqual({ edited: 0, deleted: 0 });
    expect(asked).toEqual([]);
    await tap("Delete");
    expect(asked).toEqual(["Delete this message?"]);
    expect(said.deleted).toBe(0);
  });
});

describe("an agent's message it put new words in after reading a mail, on the phone", () => {
  const read = "mail from Lena Rao <lena@brightwell.example>: New terms";
  const drawn = async (afterReading?: string) => {
    const message = {
      ...makeKinFixtureMessages(1)[0]!,
      author: {
        _tag: "agent",
        agentId: "lead",
        memberId: "member-lead",
        ownerPersonId: "zoya",
        threadId: "thread-lead",
      },
      kind: "text",
      status: "posted",
      body: "Harbourline's terms are now 45 days.",
      editedAt: "2026-11-16T04:30:00.000Z",
      ...(afterReading === undefined ? {} : { afterReading }),
    } as unknown as KinMessage;
    const [row] = buildKinFeedRows(
      [message],
      { personId: "zoya" as never, agentNames: new Map() },
      new Set(),
    ).filter((one) => one.type === "message");
    if (row?.type !== "message") throw new Error("no message row");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement("div");
    const root = createRoot(container);
    await act(async () =>
      root.render(
        <KinMessageBubble
          row={row}
          markdownStyle={{} as never}
          ownMarkdownStyle={{} as never}
          updateMarkdownStyle={{} as never}
          onLinkPress={() => {}}
          widget={undefined}
          environmentId={"env-1" as never}
          viewerPersonId={"zoya" as never}
          reactions={[]}
          onReact={null}
          onOpenActions={null}
          direct
          onPressPreview={() => {}}
          onOpenReceipt={() => {}}
        />,
      ),
    );
    unmount = () => act(async () => root.unmount());
    return container.textContent ?? "";
  };

  it("says what it read under the new words, and nothing when it read nothing", async () => {
    expect(await drawn(read)).toContain(`Changed after reading: ${read}`);
    await unmount?.();
    unmount = null;
    expect(await drawn()).not.toContain("after reading");
  });
});
