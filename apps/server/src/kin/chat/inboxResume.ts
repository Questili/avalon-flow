import {
  kinInboxGroupFaces,
  type KinChatListEvent,
  type KinChatSummary,
  type KinInboxGroup,
  type KinWaitingId,
  type KinWaitingItem,
} from "@t3tools/contracts";
import * as HashMap from "effect/HashMap";
import * as Option from "effect/Option";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { shortHash } from "../shortHash.ts";

type Snapshot = Extract<KinChatListEvent, { _tag: "snapshot" }>;
type Live = Extract<KinChatListEvent, { _tag: "chat" | "waiting" }>;
const MAX_CHECKPOINTS = 256;
const MAX_ROWS = 2048;
const MAX_CHANGES = 64;

const chatKey = ({ orgId, chatId }: Pick<KinChatSummary, "orgId" | "chatId">) =>
  `${orgId}:${chatId}`;
const groupDigest = (
  group: KinInboxGroup,
  [chatId, memberId, title, created, activity, ...rest]: KinInboxGroup["rows"][number],
  index: number,
) => {
  const { orgId, personId, role, kind, since } = group;
  // The wire's timestamp origin is shared; changing that origin doesn't change the row.
  return shortHash(
    JSON.stringify([
      orgId,
      personId,
      role,
      kind,
      chatId,
      memberId,
      title,
      since + created,
      since + activity,
      kinInboxGroupFaces(group, index) ?? null,
      ...rest,
    ]),
    32,
  );
};
const digest = (row: KinChatSummary | KinWaitingItem) => shortHash(JSON.stringify(row), 32);
const chatGrant = ({ archivedAt, members }: KinChatSummary) =>
  shortHash(
    JSON.stringify([
      archivedAt,
      members.map(({ memberId, role, joinedAt, leftAt }) => [memberId, role, joinedAt, leftAt]),
    ]),
    32,
  );
const chatVersion = (chat: KinChatSummary) => ({ digest: digest(chat), grant: chatGrant(chat) });

interface Checkpoint {
  readonly scope: string;
  readonly chats: HashMap.HashMap<string, ReturnType<typeof chatVersion>>;
  readonly waiting: HashMap.HashMap<KinWaitingId, string>;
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
  ) => {
    const scope = JSON.stringify([
      previews,
      others,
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
    const initial = (): KinChatListEvent => {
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
