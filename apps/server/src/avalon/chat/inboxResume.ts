import {
  avalonInboxGroupFaces,
  type AvalonChatListEvent,
  type AvalonChatSummary,
  type AvalonInboxGroup,
  type AvalonWaitingId,
  type AvalonWaitingItem,
} from "@t3tools/contracts/avalonChat";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { shortHash } from "../shortHash.ts";

type Snapshot = Extract<AvalonChatListEvent, { _tag: "snapshot" }>;
type Live = Extract<AvalonChatListEvent, { _tag: "chat" | "waiting" }>;
const MAX_CHECKPOINTS = 256;
const MAX_ROWS = 2048;
const MAX_CHANGES = 64;

const chatKey = ({ orgId, chatId }: Pick<AvalonChatSummary, "orgId" | "chatId">) =>
  `${orgId}:${chatId}`;
const groupDigest = (
  group: AvalonInboxGroup,
  [
    chatId,
    memberId,
    title,
    created,
    activity,
    lastSeq,
    unread,
    text,
    author,
    otherMemberId,
    brief,
  ]: AvalonInboxGroup["rows"][number],
  index: number,
) => {
  const { orgId, personId, role, kind, agentId, agentRole, leadAgentId, since } = group;
  const resolvedAuthor = author === 0 ? (agentId ?? null) : (author ?? null);
  // The wire's timestamp origin and shared group headers are normalized so grouping changes don't
  // invalidate unchanged rows.
  return shortHash(
    JSON.stringify([
      orgId,
      personId,
      role,
      kind,
      kind === "direct" ? (agentId ?? null) : null,
      kind === "direct" ? (agentRole ?? "member") : null,
      leadAgentId ?? null,
      chatId,
      memberId,
      title,
      since + created,
      since + activity,
      lastSeq,
      unread,
      text,
      resolvedAuthor,
      otherMemberId ?? null,
      brief ?? null,
      avalonInboxGroupFaces(group, index) ?? null,
    ]),
    32,
  );
};
const digest = (row: AvalonChatSummary | AvalonWaitingItem) => shortHash(JSON.stringify(row), 32);
const chatGrant = ({ archivedAt, members }: AvalonChatSummary) =>
  shortHash(
    JSON.stringify([
      archivedAt,
      members.map(({ memberId, role, joinedAt, leftAt }) => [memberId, role, joinedAt, leftAt]),
    ]),
    32,
  );
const chatVersion = (chat: AvalonChatSummary) => ({ digest: digest(chat), grant: chatGrant(chat) });

interface Checkpoint {
  readonly scope: string;
  readonly chats: HashMap.HashMap<string, ReturnType<typeof chatVersion>>;
  readonly waiting: HashMap.HashMap<AvalonWaitingId, string>;
}

/** Chat message cursors can't describe a person's inbox. Keep bounded row fingerprints for its
 * opaque cursor, and only send rows read again under the viewer's current grants. */
export function makeInboxResume() {
  const recent = new Map<string, Checkpoint>();

  return (
    resumeFrom: string | null,
    grants: ReadonlyArray<readonly [string, string, boolean, string]>,
    revisions: ReadonlyMap<string, number>,
    previews: boolean,
    others: boolean,
    full: Snapshot,
    sent: Snapshot,
    extended = false,
  ) => {
    const scope = JSON.stringify([
      previews,
      others,
      extended,
      grants.map((grant) => JSON.stringify(grant)).sort(),
      [...revisions].sort(),
    ]);
    const old = resumeFrom === null ? undefined : recent.get(resumeFrom);
    if (full.chats.length + full.waiting.length > MAX_ROWS)
      return {
        initial: { ...sent, cursor: null },
        live: (event: Live) => ({ ...event, cursor: null }),
      };
    const compact = new Map(
      (sent.groups ?? []).flatMap((group) =>
        group.rows.map(
          (row, index) =>
            [
              chatKey({ orgId: group.orgId, chatId: row[0] }),
              groupDigest(group, row, index),
            ] as const,
        ),
      ),
    );
    let state: Checkpoint = {
      scope,
      chats: HashMap.fromIterable(
        full.chats.map((chat) => {
          const key = chatKey(chat);
          return [
            key,
            { digest: compact.get(key) ?? digest(chat), grant: chatGrant(chat) },
          ] as const;
        }),
      ),
      waiting: HashMap.fromIterable(
        full.waiting.map((item) => [item.waitingId, digest(item)] as const),
      ),
    };
    let previous: string | null = null;
    const remember = (checkpoint: Checkpoint | null) => {
      if (previous !== null) recent.delete(previous);
      if (
        checkpoint === null ||
        HashMap.size(checkpoint.chats) + HashMap.size(checkpoint.waiting) > MAX_ROWS
      )
        return (previous = null);
      const cursor = SecureRandom.uuidV4Unsafe();
      recent.set(cursor, checkpoint);
      if (recent.size > MAX_CHECKPOINTS) {
        const oldest = recent.keys().next();
        if (!oldest.done) recent.delete(oldest.value);
      }
      previous = cursor;
      return cursor;
    };
    const cursor = remember(state);
    const initial = (): AvalonChatListEvent => {
      if (cursor === null || old === undefined || old.scope !== scope) return { ...sent, cursor };
      for (const [key, row] of old.chats) {
        const now = HashMap.get(state.chats, key);
        if (Option.isNone(now) || now.value.grant !== row.grant) return { ...sent, cursor };
      }
      const changed = (key: string) =>
        HashMap.getUnsafe(state.chats, key).digest !==
        Option.getOrUndefined(HashMap.get(old.chats, key))?.digest;
      const chats = sent.chats.filter((chat) => changed(chatKey(chat)));
      const groups = (sent.groups ?? []).flatMap((group) => {
        const kept = group.rows.flatMap((row, index) =>
          changed(chatKey({ orgId: group.orgId, chatId: row[0] })) ? [{ row, index }] : [],
        );
        if (kept.length === 0) return [];
        const rows = kept.map(({ row }) => row);
        const { faces } = group;
        return [
          faces === undefined
            ? { ...group, rows }
            : { ...group, rows, faces: kept.map(({ index }) => faces[index] ?? []) },
        ];
      });
      const changedRows =
        chats.length + groups.reduce((count, group) => count + group.rows.length, 0);
      const waiting = full.waiting.filter(
        (item) =>
          HashMap.getUnsafe(state.waiting, item.waitingId) !==
          Option.getOrUndefined(HashMap.get(old.waiting, item.waitingId)),
      );
      const removedWaiting = [...HashMap.keys(old.waiting)].filter(
        (id) => !HashMap.has(state.waiting, id),
      );
      return changedRows + waiting.length + removedWaiting.length > MAX_CHANGES
        ? { ...sent, cursor }
        : {
            _tag: "resumed",
            chats,
            ...(groups.length > 0 ? { groups } : {}),
            waiting,
            removedWaiting,
            cursor,
          };
    };
    return {
      initial: initial(),
      live: (event: Live): Live => {
        if (event._tag === "waiting") {
          const { item } = event;
          state = {
            ...state,
            waiting:
              item.resolvedAt === null
                ? HashMap.set(state.waiting, item.waitingId, digest(item))
                : HashMap.remove(state.waiting, item.waitingId),
          };
        } else {
          const { chat } = event;
          const key = chatKey(chat);
          if (
            chat.archivedAt !== null ||
            (chat.members.length > 0 && chat.members.every((member) => member.leftAt !== null))
          ) {
            state = {
              ...state,
              chats: HashMap.remove(state.chats, key),
              // The client also drops the chat's waiting rows locally. Require a fresh snapshot
              // after a live loss until a new subscription can establish its exact state.
              scope: "",
            };
          } else {
            state = { ...state, chats: HashMap.set(state.chats, key, chatVersion(chat)) };
          }
        }
        return { ...event, cursor: remember(state.scope === "" ? null : state) };
      },
    };
  };
}
