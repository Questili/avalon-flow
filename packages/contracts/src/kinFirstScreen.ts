import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import { AuthKinChatScope, EnvironmentAuthorizationError } from "./auth.ts";
import { KinChatError, KinOrgId } from "./kinChat.ts";

/**
 * A teammate's first screen before the app loads: exactly what Chats or Tasks draws, worked out on
 * the host from the reads the app makes (`kin.chats.subscribe`, `kin.orgs.list`, `kin.leads.list`,
 * `kin.work.list` by move), so the page that draws it ships no contracts and reads a few hundred
 * bytes. The app reads its own data once it loads.
 */
const Text = Schema.String;
const Flag = Schema.optional(Schema.Literal(true));

export const KinFirstChat = Schema.Struct({
  chatId: Text,
  orgId: Text,
  title: Text,
  /** The avatar's seed (`kinAvatarView`): a person's initials when it starts "person:". */
  seed: Text,
  /** "You", an agent's name or a group member's; absent when the row names nobody. */
  author: Schema.optional(Text),
  preview: Text,
  at: Schema.NullOr(Text),
  created: Text,
  unread: Schema.Number,
  working: Flag,
  fresh: Flag,
  noMessages: Flag,
  company: Flag,
  teamRoom: Flag,
  retired: Flag,
  main: Flag,
  muted: Flag,
  pinnedAt: Schema.optional(Text),
});
export type KinFirstChat = typeof KinFirstChat.Type;

export const KinFirstChats = Schema.Struct({
  chats: Schema.Array(KinFirstChat),
  /** What waits on the viewer, oldest first: a title and the chat it is in. */
  waiting: Schema.Array(Schema.Struct({ title: Text, chatId: Text })),
  agents: Schema.Array(Schema.Struct({ agentId: Text, name: Text, intro: Schema.optional(Text) })),
});
export type KinFirstChats = typeof KinFirstChats.Type;

export const KinFirstTask = Schema.Struct({
  key: Text,
  title: Text,
  /** `kin.work.list`'s byMove place: a group, or where a Needs you row is drawn instead. */
  place: Schema.Literals(["needsYou", "waiting", "rest", "noDate", "comingUp"]),
  /** "20 days late" (late) or "Due tomorrow", in the company's zone. */
  due: Schema.optional(Text),
  late: Flag,
  /** Who holds it, when not the viewer. */
  holder: Schema.optional(Text),
  /** The project and client it is for, joined as the row writes them. */
  rest: Schema.optional(Text),
  done: Flag,
});
export type KinFirstTask = typeof KinFirstTask.Type;

export const KinFirstTasks = Schema.Struct({
  rows: Schema.Array(KinFirstTask),
  counts: Schema.Struct({
    needsYou: Schema.Number,
    waiting: Schema.Number,
    noDate: Schema.Number,
    comingUp: Schema.Number,
    rest: Schema.Number,
    doneRecently: Schema.Number,
    team: Schema.Number,
  }),
  ownerLevel: Schema.Boolean,
});
export type KinFirstTasks = typeof KinFirstTasks.Type;

const error = Schema.Union([KinChatError, EnvironmentAuthorizationError]);
export const KinFirstScreenRpcs = [
  Rpc.make("kin.first.chats", {
    payload: Schema.Struct({}),
    success: KinFirstChats,
    error,
    stream: true,
  }),
  Rpc.make("kin.first.tasks", {
    payload: Schema.Struct({ orgId: KinOrgId }),
    success: KinFirstTasks,
    error,
  }),
] as const;

export const KIN_FIRST_SCREEN_RPC_SCOPES = {
  "kin.first.chats": AuthKinChatScope,
  "kin.first.tasks": AuthKinChatScope,
} as const;
