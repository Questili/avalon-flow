import {
  AvalonAgentId,
  AvalonChatId,
  AvalonChatListEvent,
  AvalonChatSummary,
  AvalonMemberId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonInboxGroup,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { previewRow } from "./chatRowPreview.ts";
import { compactInboxSnapshot } from "./inboxGroupRows.ts";
import { makeInboxResume } from "./inboxResume.ts";

const orgId = AvalonOrgId.make("org-1");
const ownerId = AvalonPersonId.make("person-1");
const created = "2026-11-06T00:00:00.000Z";
const decodeSummary = Schema.decodeUnknownSync(AvalonChatSummary);
const decodeEvent = Schema.decodeUnknownSync(AvalonChatListEvent);

const longBrief = `## Needs you\n- Approve the venue deposit\n\n## Money\n${"- An invented invoice was paid in full.\n".repeat(20)}`;

const makeDirectChat = (
  index: number,
  options: {
    readonly agentId?: string;
    readonly author?: "agent" | "human";
    readonly body?: string;
    readonly form?: "brief";
  } = {},
): AvalonChatSummary => {
  const agentId = options.agentId ?? "agent-1";
  const author = options.author ?? "agent";
  return decodeSummary({
    orgId,
    chatId: `direct-${index}`,
    kind: "direct",
    title: null,
    teamId: null,
    lastSeq: 10 + index,
    lastMessageAt: created,
    createdAt: created,
    archivedAt: null,
    members: [
      {
        orgId,
        chatId: `direct-${index}`,
        memberId: `member-p-${index}`,
        principal: { _tag: "person", personId: ownerId },
        role: "owner",
        joinedAt: created,
        leftAt: null,
        mutedUntil: null,
      },
      {
        orgId,
        chatId: `direct-${index}`,
        memberId: `member-a-${index}`,
        principal: { _tag: "agent", agentId },
        role: "member",
        joinedAt: created,
        leftAt: null,
        mutedUntil: null,
      },
    ],
    lastMessage: {
      orgId,
      chatId: `direct-${index}`,
      messageId: `msg-d-${index}`,
      seq: 10 + index,
      author:
        author === "agent"
          ? {
              _tag: "agent",
              agentId,
              memberId: `member-a-${index}`,
              ownerPersonId: ownerId,
              threadId: `thread-${agentId}`,
            }
          : {
              _tag: "human",
              personId: ownerId,
              memberId: `member-p-${index}`,
            },
      authorRole: author === "agent" ? "member" : "owner",
      kind: "text",
      body: options.body ?? longBrief,
      ...(options.form === undefined ? {} : { form: options.form }),
      intent: "answer",
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      createdAt: created,
      editedAt: null,
    },
    unread: index % 3,
  });
};

const makeAgentGroupChat = (
  index: number,
  options: { readonly body?: string; readonly form?: "brief" } = {},
): AvalonChatSummary =>
  decodeSummary({
    orgId,
    chatId: `group-${index}`,
    kind: "project_group",
    title: `Launch ${index}`,
    teamId: null,
    leadAgentId: "agent-1",
    lastSeq: 20 + index,
    lastMessageAt: created,
    createdAt: created,
    archivedAt: null,
    members: [
      {
        orgId,
        chatId: `group-${index}`,
        memberId: `member-g-${index}`,
        principal: { _tag: "person", personId: ownerId },
        role: "owner",
        joinedAt: created,
        leftAt: null,
        mutedUntil: null,
      },
    ],
    faces: {
      shown: [
        { _tag: "agent", agentId: "agent-1" },
        { _tag: "person", personId: ownerId },
      ],
      count: 2,
    },
    lastMessage: {
      orgId,
      chatId: `group-${index}`,
      messageId: `msg-g-${index}`,
      seq: 20 + index,
      author: {
        _tag: "agent",
        agentId: "agent-1",
        memberId: `member-ga-${index}`,
        ownerPersonId: ownerId,
        threadId: "thread-agent-1",
      },
      authorRole: "member",
      kind: "text",
      body: options.body ?? longBrief,
      ...(options.form === undefined ? {} : { form: options.form }),
      intent: "answer",
      mentions: [],
      replyTo: null,
      widgetId: null,
      floorRunId: null,
      status: "posted",
      sentBy: null,
      createdAt: created,
      editedAt: null,
    },
    unread: 1,
  });

describe("compactInboxSnapshot extended compaction", () => {
  it("leaves direct, agent-authored, and lastPreview rows uncompacted unless extended is enabled", () => {
    const direct = previewRow(makeDirectChat(0), () => false);
    const group = previewRow(makeAgentGroupChat(0), () => false);
    const snapshot = {
      _tag: "snapshot" as const,
      cursor: null,
      chats: [direct, group],
      waiting: [],
    };
    const legacy = compactInboxSnapshot(snapshot, () => {});
    expect(legacy.chats).toHaveLength(2);
    expect(legacy.groups).toBeUndefined();
  });

  it("compacts direct chats, agent-authored groups, and lastPreview rows while sharing headers", () => {
    const directPreview = previewRow(makeDirectChat(0, { form: "brief" }), () => false);
    const directHuman = makeDirectChat(1, { author: "human", body: "Sounds **good**" });
    const groupPreview = previewRow(makeAgentGroupChat(0), () => false);
    const groupBubble = makeAgentGroupChat(1, { body: "On it now." });
    const snapshot = {
      _tag: "snapshot" as const,
      cursor: null,
      chats: [directPreview, directHuman, groupPreview, groupBubble],
      waiting: [],
    };
    const shortened: Array<AvalonMessageId> = [];
    const compacted = compactInboxSnapshot(
      snapshot,
      (_chat, messageId) => {
        shortened.push(messageId);
      },
      { extended: true },
    );
    expect(compacted.chats).toEqual([]);
    expect(shortened).toHaveLength(4);
    expect(compacted.groups).toHaveLength(2);

    // Schema-valid on the wire
    const encoded = JSON.parse(JSON.stringify(compacted));
    const decoded = decodeEvent(encoded);
    expect(decoded._tag).toBe("snapshot");
    if (decoded._tag !== "snapshot") return;

    const directGroup = decoded.groups?.find((g: AvalonInboxGroup) => g.kind === "direct");
    expect(directGroup).toMatchObject({
      orgId,
      personId: ownerId,
      role: "owner",
      kind: "direct",
      agentId: AvalonAgentId.make("agent-1"),
    });
    expect(directGroup?.rows).toHaveLength(2);
    expect(directGroup?.rows[0]).toEqual([
      AvalonChatId.make("direct-0"),
      AvalonMemberId.make("member-p-0"),
      null,
      0,
      0,
      10,
      0,
      "Approve the venue deposit",
      0,
      AvalonMemberId.make("member-a-0"),
      true,
    ]);
    expect(directGroup?.rows[1]).toEqual([
      AvalonChatId.make("direct-1"),
      AvalonMemberId.make("member-p-1"),
      null,
      0,
      0,
      11,
      1,
      "Sounds good",
      null,
      AvalonMemberId.make("member-a-1"),
    ]);

    const projectGroup = decoded.groups?.find((g: AvalonInboxGroup) => g.kind === "project_group");
    expect(projectGroup).toMatchObject({
      orgId,
      personId: ownerId,
      role: "owner",
      kind: "project_group",
      agentId: AvalonAgentId.make("agent-1"),
      leadAgentId: AvalonAgentId.make("agent-1"),
    });
    expect(projectGroup?.rows).toHaveLength(2);
    expect(projectGroup?.faces).toEqual([
      [2, 0, 1],
      [2, 0, 1],
    ]);
  });

  it("resumes extended compact groups cleanly and sends only changed rows", () => {
    const resume = makeInboxResume();
    const chat0 = previewRow(makeDirectChat(0), () => false);
    const chat1 = previewRow(makeDirectChat(1), () => false);
    const full1 = { _tag: "snapshot" as const, cursor: null, chats: [chat0, chat1], waiting: [] };
    const sent1 = compactInboxSnapshot(full1, () => {}, { extended: true });
    const grants = [[orgId, ownerId, false, "links-1"] as const];
    const revisions = new Map<string, number>();

    const first = resume(null, grants, revisions, true, false, full1, sent1, true);
    expect(first.initial._tag).toBe("snapshot");
    const cursor1 = first.initial.cursor;
    expect(cursor1).not.toBeNull();

    // Unchanged reconnect yields empty resumed event
    const second = resume(cursor1, grants, revisions, true, false, full1, sent1, true);
    expect(second.initial._tag).toBe("resumed");
    if (second.initial._tag === "resumed") {
      expect(second.initial.chats).toEqual([]);
      expect(second.initial.groups).toBeUndefined();
    }

    // Mutate only chat1's unread count
    const chat1Updated = { ...chat1, unread: 5 };
    const full2 = {
      _tag: "snapshot" as const,
      cursor: null,
      chats: [chat0, chat1Updated],
      waiting: [],
    };
    const sent2 = compactInboxSnapshot(full2, () => {}, { extended: true });
    const third = resume(second.initial.cursor, grants, revisions, true, false, full2, sent2, true);
    expect(third.initial._tag).toBe("resumed");
    if (third.initial._tag === "resumed") {
      expect(third.initial.chats).toEqual([]);
      expect(third.initial.groups).toHaveLength(1);
      expect(third.initial.groups?.[0]?.rows).toHaveLength(1);
      expect(third.initial.groups?.[0]?.rows[0]?.[0]).toBe(AvalonChatId.make("direct-1"));
      expect(third.initial.groups?.[0]?.rows[0]?.[6]).toBe(5);
    }

    // Reconnecting without acceptCompact forces a fresh snapshot
    const legacySent = compactInboxSnapshot(full2, () => {}, { extended: false });
    const downgraded = resume(
      third.initial.cursor,
      grants,
      revisions,
      true,
      false,
      full2,
      legacySent,
      false,
    );
    expect(downgraded.initial._tag).toBe("snapshot");
  });
});
