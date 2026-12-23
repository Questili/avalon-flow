import * as Rpc from "effect/rpc/Rpc";
import * as Schema from "effect/Schema";

import {
  AuthAvalonChatScope,
  AuthOrchestrationOperateScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { NonNegativeInt } from "./baseSchemas.ts";
import { AvalonChatError, AvalonOrgId } from "./avalonChat.ts";

/**
 * What an Avalon read is about, for refreshing it. Records and files have their own live reads,
 * `avalon.engine.live` and `avalon.files.subscribe`; these cover the rest.
 */
export const AVALON_REFRESH_TOPICS = [
  "company",
  "recipes",
  "memory",
  "people",
  "leads",
  "timeZone",
  "visualHosts",
  "connections",
  "workChoices",
  "moneyBudgets",
  "moneyStatements",
  "billSenders",
  "pulse",
  "budget",
  "workLists",
  "imports",
  "stop",
  "pins",
  "shell",
  "numbers",
  "scheduled",
  "bell",
] as const;
export const AvalonRefreshTopic = Schema.Literals(AVALON_REFRESH_TOPICS);
export type AvalonRefreshTopic = typeof AvalonRefreshTopic.Type;

/**
 * Each topic's revision: it moves after a committed change, and only for topics the viewer may
 * read. A read made under one revision is behind once it moves. No data rides on it.
 */
export const AvalonRefreshes = Schema.Struct({
  company: Schema.optional(NonNegativeInt),
  recipes: Schema.optional(NonNegativeInt),
  memory: Schema.optional(NonNegativeInt),
  people: Schema.optional(NonNegativeInt),
  leads: Schema.optional(NonNegativeInt),
  timeZone: Schema.optional(NonNegativeInt),
  visualHosts: Schema.optional(NonNegativeInt),
  connections: Schema.optional(NonNegativeInt),
  workChoices: Schema.optional(NonNegativeInt),
  moneyBudgets: Schema.optional(NonNegativeInt),
  moneyStatements: Schema.optional(NonNegativeInt),
  billSenders: Schema.optional(NonNegativeInt),
  pulse: Schema.optional(NonNegativeInt),
  budget: Schema.optional(NonNegativeInt),
  /** A list's definition: made, renamed, archived, its fields or numbering. Absent from older hosts. */
  workLists: Schema.optional(NonNegativeInt),
  /** Imports and undos of a file going on and done. Absent from older hosts. */
  imports: Schema.optional(NonNegativeInt),
  /** The company stop switch (`avalon.org.get`), for every member. Absent from older hosts. */
  stop: Schema.optional(NonNegativeInt),
  /** Live cards pinned in chats. Absent from older hosts. */
  pins: Schema.optional(NonNegativeInt),
  shell: Schema.optional(NonNegativeInt),
  numbers: Schema.optional(NonNegativeInt),
  /** Scheduled items and their runs (`avalon.scheduled.*`). Absent from older hosts. */
  scheduled: Schema.optional(NonNegativeInt),
  /** What bells hold (`avalon.bell.list`): the read shows each person only their own. */
  bell: Schema.optional(NonNegativeInt),
  /**
   * The host run these revisions count in. Unchanged across a reconnect, an unchanged revision
   * means nothing moved; a new one means anything may have. Absent from older hosts.
   */
  boot: Schema.optional(Schema.String.check(Schema.isMaxLength(64))),
  /**
   * Live reads this host streams (`AVALON_STREAMS`): a client follows those instead of reading again
   * on each move. Names it doesn't know are skipped. Absent from older hosts.
   */
  streams: Schema.optional(
    Schema.Array(Schema.String.check(Schema.isMaxLength(40))).check(Schema.isMaxLength(20)),
  ),
});
export type AvalonRefreshes = typeof AvalonRefreshes.Type;

/** `pulse`: `avalon.pulse.subscribe`; `open`: `avalon.open.subscribe`. */
export const AVALON_STREAMS = ["pulse", "money", "open"] as const;

export const AvalonRefreshesSubscribeInput = Schema.Struct({ orgId: AvalonOrgId });
export type AvalonRefreshesSubscribeInput = typeof AvalonRefreshesSubscribeInput.Type;

/** What a write made outside the server, such as the `avalon` CLI's, changed: its clients read again. */
export const AvalonRefreshesAnnounceInput = Schema.Struct({
  orgId: AvalonOrgId,
  topics: Schema.Array(AvalonRefreshTopic).check(Schema.isMaxLength(AVALON_REFRESH_TOPICS.length)),
  records: Schema.Boolean,
});
export type AvalonRefreshesAnnounceInput = typeof AvalonRefreshesAnnounceInput.Type;

/** The revisions now, then again after each settled burst of changes. */
export const AvalonRefreshRpcs = [
  Rpc.make("avalon.refreshes.subscribe", {
    payload: AvalonRefreshesSubscribeInput,
    success: AvalonRefreshes,
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
    stream: true,
  }),
  Rpc.make("avalon.refreshes.announce", {
    payload: AvalonRefreshesAnnounceInput,
    success: Schema.Struct({}),
    error: Schema.Union([AvalonChatError, EnvironmentAuthorizationError]),
  }),
] as const;

// Any member: the server leaves out the topics the viewer can't read.
export const AVALON_REFRESH_RPC_SCOPES = {
  "avalon.refreshes.subscribe": AuthAvalonChatScope,
  // The owner's own writes from the host CLI; the server checks the caller is the owner.
  "avalon.refreshes.announce": AuthOrchestrationOperateScope,
} as const;
