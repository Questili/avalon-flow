// @effect-diagnostics globalDate:off -- compact wire timestamps use offsets from a shared origin.
import {
  kinPreviewText,
  type KinChatListEvent,
  type KinChatSummary,
  type KinInboxGroup,
  type KinMessageId,
} from "@t3tools/contracts";

type Snapshot = Extract<KinChatListEvent, { _tag: "snapshot" }>;

export function compactInboxSnapshot(
  snapshot: Snapshot,
  sentShort: (chat: KinChatSummary, messageId: KinMessageId) => void,
): Snapshot {
  const waitingChats = new Set(snapshot.waiting.map(({ orgId, chatId }) => `${orgId}:${chatId}`));
  const chats: KinChatSummary[] = [];
  const groups = new Map<
    string,
    Omit<KinInboxGroup, "rows"> & { rows: KinInboxGroup["rows"][number][] }
  >();
  for (const chat of snapshot.chats) {
    const { kind, chatId, orgId, title, lastMessage: last } = chat;
    const [member] = chat.members;
    // Full rows still carry the fields that drive cards, direct-agent state and linked notices.
    if (
      (kind !== "team_group" && kind !== "project_group") ||
      chat.teamId !== null ||
      title === null ||
      chat.archivedAt !== null ||
      chat.leadAgentId != null ||
      chat.task !== undefined ||
      chat.working === true ||
      chat.activeWakeups !== undefined ||
      chat.fresh !== undefined ||
      chat.lastPreview !== undefined ||
      chat.members.length !== 1 ||
      member?.principal._tag !== "person" ||
      member.leftAt !== null ||
      member.mutedUntil !== null ||
      member.pinnedAt !== undefined ||
      member.joinedAt !== chat.createdAt ||
      chat.lastMessageAt === null ||
      last === null ||
      last.author._tag !== "human" ||
      last.kind !== "text" ||
      last.status !== "posted" ||
      last.progress === true ||
      last.withdrawn !== undefined ||
      last.widgetId !== null ||
      last.messageId.startsWith("kin-no-lead:") ||
      last.attachments !== undefined ||
      last.links !== undefined ||
      waitingChats.has(`${orgId}:${chatId}`)
    ) {
      chats.push(chat);
      continue;
    }
    const created = Date.parse(chat.createdAt);
    const activity = Date.parse(chat.lastMessageAt);
    if (!Number.isFinite(created) || !Number.isFinite(activity)) {
      chats.push(chat);
      continue;
    }
    sentShort(chat, last.messageId);
    const { personId } = member.principal;
    const key = JSON.stringify([orgId, personId, member.role, kind]);
    let group = groups.get(key);
    if (group === undefined) {
      group = { orgId, personId, role: member.role, kind, since: created, rows: [] };
      groups.set(key, group);
    }
    const base = [
      chatId,
      member.memberId,
      title,
      created - group.since,
      activity - group.since,
      chat.lastSeq,
      chat.unread,
      kinPreviewText(last.body),
    ] as const;
    group.rows.push(
      last.author.personId === personId
        ? base
        : [...base, [last.author.personId, chat.lastAuthorName ?? null]],
    );
  }
  return groups.size === 0 ? snapshot : { ...snapshot, chats, groups: [...groups.values()] };
}
