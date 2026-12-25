import {
  avalonIsBrief,
  avalonMessageShape,
  avalonPageGist,
  avalonPreviewText,
  type AvalonAgentId,
  type AvalonChatListEvent,
  type AvalonChatMember,
  type AvalonChatSummary,
  type AvalonInboxGroup,
  type AvalonMessageId,
  type AvalonPrincipal,
  STORED_ID,
} from "@t3tools/contracts";

type Snapshot = Extract<AvalonChatListEvent, { _tag: "snapshot" }>;
type Building = Omit<AvalonInboxGroup, "rows" | "principals" | "faces"> & {
  rows: AvalonInboxGroup["rows"][number][];
  principals: AvalonPrincipal[];
  faces: number[][];
};

const principalIndex = (group: Building, face: AvalonPrincipal) => {
  const index = group.principals.findIndex((held) =>
    held._tag === "person"
      ? face._tag === "person" && face.personId === held.personId
      : face._tag === "agent" && face.agentId === held.agentId,
  );
  return index === -1 ? group.principals.push(face) - 1 : index;
};

const plainMember = (member: AvalonChatMember | undefined, createdAt: string) =>
  member !== undefined &&
  member.leftAt === null &&
  member.mutedUntil === null &&
  member.pinnedAt === undefined &&
  member.joinedAt === createdAt;

export function compactInboxSnapshot(
  snapshot: Snapshot,
  sentShort: (chat: AvalonChatSummary, messageId: AvalonMessageId) => void,
  options?: { readonly extended?: boolean },
): Snapshot {
  const extended = options?.extended === true;
  const waitingChats = new Set(snapshot.waiting.map(({ orgId, chatId }) => `${orgId}:${chatId}`));
  const chats: AvalonChatSummary[] = [];
  const groups = new Map<string, Building>();
  for (const chat of snapshot.chats) {
    const { kind, chatId, orgId, title, lastMessage: last } = chat;
    const isDirect = kind === "direct";
    const isGroup = kind === "team_group" || kind === "project_group";
    // Full rows still carry the fields that drive cards, special rooms and linked notices.
    if (
      (!isGroup && !(extended && isDirect)) ||
      chat.teamId !== null ||
      (!isDirect && title === null) ||
      chat.archivedAt !== null ||
      (!extended && chat.leadAgentId != null) ||
      (isDirect && chat.leadAgentId != null) ||
      chat.task !== undefined ||
      chat.working === true ||
      chat.stalledSince !== undefined ||
      chat.activeWakeups !== undefined ||
      (!extended && chat.lastPreview !== undefined) ||
      chat.lastMessageAt === null ||
      last === null ||
      (last.author._tag !== "human" && !(extended && last.author._tag === "agent")) ||
      last.kind !== "text" ||
      last.status !== "posted" ||
      last.progress === true ||
      last.withdrawn !== undefined ||
      last.widgetId !== null ||
      last.messageId.startsWith(STORED_ID.noLead) ||
      last.attachments !== undefined ||
      last.links !== undefined ||
      waitingChats.has(`${orgId}:${chatId}`)
    ) {
      chats.push(chat);
      continue;
    }
    // Keep short briefs without lastPreview uncompacted so we never drop their greeting or invent lastPreview.
    if (
      last.author._tag === "agent" &&
      chat.lastPreview === undefined &&
      avalonIsBrief(last.body, last.form)
    ) {
      chats.push(chat);
      continue;
    }
    let viewerMember: AvalonChatMember | undefined;
    let agentMember: AvalonChatMember | undefined;
    if (isDirect) {
      if (chat.members.length !== 2) {
        chats.push(chat);
        continue;
      }
      viewerMember = chat.members.find((m) => m.principal._tag === "person");
      agentMember = chat.members.find((m) => m.principal._tag === "agent");
      if (!plainMember(viewerMember, chat.createdAt) || !plainMember(agentMember, chat.createdAt)) {
        chats.push(chat);
        continue;
      }
    } else {
      if (chat.members.length !== 1) {
        chats.push(chat);
        continue;
      }
      viewerMember = chat.members[0];
      if (viewerMember?.principal._tag !== "person" || !plainMember(viewerMember, chat.createdAt)) {
        chats.push(chat);
        continue;
      }
    }
    const created = Date.parse(chat.createdAt);
    const activity = Date.parse(chat.lastMessageAt);
    if (!Number.isFinite(created) || !Number.isFinite(activity)) {
      chats.push(chat);
      continue;
    }
    const personId =
      viewerMember!.principal._tag === "person" ? viewerMember!.principal.personId : undefined;
    if (personId === undefined) {
      chats.push(chat);
      continue;
    }
    const counterpartAgentId: AvalonAgentId | undefined =
      agentMember?.principal._tag === "agent" ? agentMember.principal.agentId : undefined;
    const sharedAgentId: AvalonAgentId | undefined =
      counterpartAgentId ?? (last.author._tag === "agent" ? last.author.agentId : undefined);
    const agentRole =
      isDirect && agentMember !== undefined && agentMember.role !== "member"
        ? agentMember.role
        : undefined;
    const leadAgentId = chat.leadAgentId ?? undefined;
    sentShort(chat, last.messageId);
    const key = JSON.stringify([
      orgId,
      personId,
      viewerMember!.role,
      kind,
      sharedAgentId ?? null,
      agentRole ?? null,
      leadAgentId ?? null,
    ]);
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        orgId,
        personId,
        role: viewerMember!.role,
        kind,
        ...(sharedAgentId === undefined ? {} : { agentId: sharedAgentId }),
        ...(agentRole === undefined ? {} : { agentRole }),
        ...(leadAgentId === undefined ? {} : { leadAgentId }),
        since: created,
        rows: [],
        principals: [],
        faces: [],
      };
      groups.set(key, group);
    }
    group.faces.push(
      chat.faces === undefined
        ? []
        : [chat.faces.count, ...chat.faces.shown.map((face) => principalIndex(group, face))],
    );
    const text =
      chat.lastPreview !== undefined
        ? chat.lastPreview.gist
        : last.author._tag === "agent" && avalonMessageShape(last) === "page"
          ? avalonPreviewText(avalonPageGist(last.body))
          : avalonPreviewText(last.body);
    const author: AvalonInboxGroup["rows"][number][8] =
      last.author._tag === "agent"
        ? last.author.agentId === sharedAgentId
          ? 0
          : last.author.agentId
        : last.author.personId === personId
          ? undefined
          : ([last.author.personId, chat.lastAuthorName ?? null] as const);
    const otherMemberId = isDirect ? (agentMember?.memberId ?? null) : undefined;
    const brief = chat.lastPreview?.brief;
    const base = [
      chatId,
      viewerMember!.memberId,
      title,
      created - group.since,
      activity - group.since,
      chat.lastSeq,
      chat.unread,
      text,
    ] as const;
    if (brief !== undefined) {
      group.rows.push([...base, author ?? null, otherMemberId ?? null, brief]);
    } else if (otherMemberId !== undefined) {
      group.rows.push([...base, author ?? null, otherMemberId]);
    } else if (author !== undefined) {
      group.rows.push([...base, author]);
    } else {
      group.rows.push(base);
    }
  }
  return groups.size === 0
    ? snapshot
    : {
        ...snapshot,
        chats,
        groups: [...groups.values()].map(({ principals, faces, ...group }) =>
          faces.every((face) => face.length === 0) ? group : { ...group, principals, faces },
        ),
      };
}
