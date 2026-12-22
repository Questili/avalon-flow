import {
  AvalonChatId,
  type AvalonAgentId,
  type AvalonDraft,
  type AvalonOrgId,
  type AvalonPresence as Presence,
  type AvalonWakeupId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { toPersistenceSqlError } from "../../persistence/Errors.ts";
import * as Hub from "../chat/AvalonChatHub.ts";
import { destination } from "../lead/Audience.ts";
import { AvalonTurnOverlap, overlapBlockerSql } from "../lead/AvalonEventQueue.ts";
import { PHASE_LABELS } from "./classify.ts";
import { stopStarter } from "./replyLane.ts";

/** Draft deltas go out at most this often per chat. */
const DRAFT_THROTTLE_MS = 250;

type DraftState = {
  readonly agentId: AvalonAgentId;
  readonly wakeupId: AvalonWakeupId;
  full: string;
  sent: number;
  lastSentAt: number;
  flushing: boolean;
  // Its turn may no longer write to the chat: nothing more of it is sent, ever.
  refused: boolean;
};
type DraftInput = AvalonDraft & { readonly wakeupId: AvalonWakeupId };
type Line = {
  readonly presence: Map<AvalonAgentId, Presence>;
  readonly drafts: Map<string, DraftState>;
};

/**
 * The live part of a chat: each agent's status line and its streaming drafts. In memory only;
 * a restart loses that live state.
 */
export class AvalonPresence extends Context.Service<
  AvalonPresence,
  {
    readonly set: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
      presence: Presence,
    ) => Effect.Effect<void>;
    readonly clear: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
      agentId: AvalonAgentId,
    ) => Effect.Effect<void>;
    /**
     * The line for a message still in the queue, unless a wake-up already shows one in that
     * chat.
     */
    readonly queued: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
      agentId: AvalonAgentId,
      label: QueueLabel,
      at: number,
    ) => Effect.Effect<void>;
    /** Drops the agent's queue lines in every chat of the organization except `keep`. */
    readonly clearQueued: (
      orgId: AvalonOrgId,
      agentId: AvalonAgentId,
      keep: ReadonlySet<AvalonChatId>,
    ) => Effect.Effect<void>;
    /**
     * `text` is the whole draft so far; only its new tail is sent, and only while its wake-up may
     * write to the chat (`destination`), as a post must.
     */
    readonly draft: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
      draft: DraftInput,
    ) => Effect.Effect<void>;
    /** For a current member of the chat: its lines, and the drafts their wake-ups may show. */
    readonly snapshot: (
      orgId: AvalonOrgId,
      chatId: AvalonChatId,
    ) => Effect.Effect<{
      readonly presence: ReadonlyArray<Presence>;
      readonly drafts: ReadonlyArray<AvalonDraft>;
    }>;
    /** The chat's status lines, which carry no text of the lead's. */
    readonly lines: (orgId: AvalonOrgId, chatId: AvalonChatId) => ReadonlyArray<Presence>;
  }
>()("t3/avalon/reply/AvalonPresence") {}

type QueueLabel = (typeof PHASE_LABELS)["queued" | "preparing" | "held" | "paused"];

const same = (a: Presence | undefined, b: Presence) =>
  a !== undefined &&
  a.state === b.state &&
  a.label === b.label &&
  a.wakeupId === b.wakeupId &&
  a.since === b.since &&
  a.startedAt === b.startedAt;

const make = Effect.gen(function* () {
  const hub = yield* Hub.AvalonChatHub;
  const sql = yield* SqlClient.SqlClient;
  const scope = yield* Effect.scope;
  // Per throttled send, not per delta: whether the draft's wake-up may still write to the chat.
  const allowed = Effect.fnUntraced(
    function* (orgId: AvalonOrgId, chatId: AvalonChatId, state: DraftState) {
      if (state.refused) return false;
      const where = yield* destination(
        { orgId, agentId: state.agentId, wakeupId: state.wakeupId },
        chatId,
      ).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      if (where !== "allowed") state.refused = true;
      return where === "allowed";
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Avalon draft check failed; withholding it", { cause }).pipe(
        Effect.as(false),
      ),
    ),
  );
  const lines = new Map<string, Line>();
  const keyOf = (orgId: AvalonOrgId, chatId: AvalonChatId) => `${orgId}\u0000${chatId}`;
  const line = (orgId: AvalonOrgId, chatId: AvalonChatId) => {
    const key = keyOf(orgId, chatId);
    let found = lines.get(key);
    if (found === undefined) {
      found = { presence: new Map(), drafts: new Map() };
      lines.set(key, found);
    }
    return found;
  };
  const prune = (orgId: AvalonOrgId, chatId: AvalonChatId) => {
    const key = keyOf(orgId, chatId);
    const found = lines.get(key);
    if (found !== undefined && found.presence.size === 0 && found.drafts.size === 0)
      lines.delete(key);
  };
  const send = Effect.fnUntraced(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    draftId: string,
    state: DraftState,
  ) {
    const text = state.full.slice(state.sent);
    if (text === "" || !(yield* allowed(orgId, chatId, state))) return;
    const offset = state.sent;
    state.sent = state.full.length;
    state.lastSentAt = yield* Clock.currentTimeMillis;
    yield* hub.publish({
      type: "draft.updated",
      orgId,
      chatId,
      wakeupId: state.wakeupId,
      draft: {
        draftId,
        agentId: state.agentId,
        sourceWakeupId: state.wakeupId,
        offset,
        text,
      },
    });
  });
  const set = Effect.fn("AvalonPresence.set")(function* (
    orgId: AvalonOrgId,
    chatId: AvalonChatId,
    presence: Presence,
  ) {
    const current = line(orgId, chatId);
    const previous = current.presence.get(presence.agentId);
    if (same(previous, presence)) return;
    const starter =
      presence.wakeupId === null || presence.wakeupId === previous?.wakeupId
        ? undefined
        : yield* stopStarter(orgId, presence.wakeupId).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.orElseSucceed(() => undefined),
          );
    const personId =
      previous !== undefined && previous.wakeupId === presence.wakeupId
        ? previous.startedByPersonId
        : starter?.chatId === chatId
          ? starter.personId
          : undefined;
    const shown = personId === undefined ? presence : { ...presence, startedByPersonId: personId };
    current.presence.set(presence.agentId, shown);
    yield* hub.publish({
      type: "presence.updated",
      orgId,
      chatId,
      agentId: presence.agentId,
      presence: shown,
    });
  });
  return AvalonPresence.of({
    set,
    queued: Effect.fn("AvalonPresence.queued")(function* (orgId, chatId, agentId, label, at) {
      const current = lines.get(keyOf(orgId, chatId))?.presence.get(agentId);
      if (current !== undefined && current.wakeupId !== null) return;
      // A label change keeps the line's start, so its timer doesn't restart.
      const iso = current?.startedAt ?? DateTime.formatIso(DateTime.makeUnsafe(at));
      yield* set(orgId, chatId, {
        agentId,
        wakeupId: null,
        state: label === PHASE_LABELS.paused ? "paused" : "starting",
        label,
        startedAt: iso,
        since: iso,
      });
    }),
    clearQueued: Effect.fn("AvalonPresence.clearQueued")(function* (orgId, agentId, keep) {
      const prefix = `${orgId}\u0000`;
      for (const [key, found] of lines) {
        if (!key.startsWith(prefix)) continue;
        const chatId = AvalonChatId.make(key.slice(prefix.length));
        if (keep.has(chatId)) continue;
        const current = found.presence.get(agentId);
        if (current === undefined || current.wakeupId !== null) continue;
        found.presence.delete(agentId);
        prune(orgId, chatId);
        yield* hub.publish({ type: "presence.updated", orgId, chatId, agentId, presence: null });
      }
    }),
    clear: Effect.fn("AvalonPresence.clear")(function* (orgId, chatId, agentId) {
      const current = line(orgId, chatId);
      const had = current.presence.delete(agentId);
      prune(orgId, chatId);
      if (had)
        yield* hub.publish({ type: "presence.updated", orgId, chatId, agentId, presence: null });
    }),
    // Per-delta work; a span per provider chunk would swamp tracing.
    draft: Effect.fnUntraced(function* (orgId, chatId, draft) {
      const current = line(orgId, chatId);
      let state = current.drafts.get(draft.draftId);
      if (state === undefined) {
        state = {
          agentId: draft.agentId,
          wakeupId: draft.wakeupId,
          full: "",
          sent: 0,
          lastSentAt: 0,
          flushing: false,
          refused: false,
        };
        current.drafts.set(draft.draftId, state);
      }
      if (state.refused) return;
      // Assistant text only grows; anything else waits for the durable message.
      if (!draft.text.startsWith(state.full)) return;
      state.full = draft.text;
      const now = yield* Clock.currentTimeMillis;
      if (now - state.lastSentAt >= DRAFT_THROTTLE_MS)
        return yield* send(orgId, chatId, draft.draftId, state);
      if (state.flushing) return;
      state.flushing = true;
      const held = state;
      yield* Effect.sleep(DRAFT_THROTTLE_MS - (now - state.lastSentAt)).pipe(
        Effect.andThen(
          Effect.suspend(() => {
            held.flushing = false;
            return current.drafts.get(draft.draftId) === held
              ? send(orgId, chatId, draft.draftId, held)
              : Effect.void;
          }),
        ),
        Effect.forkIn(scope),
      );
    }),
    lines: (orgId, chatId) => [...(lines.get(keyOf(orgId, chatId))?.presence.values() ?? [])],
    snapshot: Effect.fn("AvalonPresence.snapshot")(function* (orgId, chatId) {
      const current = lines.get(keyOf(orgId, chatId));
      if (current === undefined) return { presence: [], drafts: [] };
      const drafts: Array<AvalonDraft> = [];
      for (const [draftId, state] of current.drafts) {
        if (state.sent === 0 || !(yield* allowed(orgId, chatId, state))) continue;
        // What was already sent, so the next delta's offset lines up.
        drafts.push({
          draftId,
          agentId: state.agentId,
          sourceWakeupId: state.wakeupId,
          text: state.full.slice(0, state.sent),
        });
      }
      return { presence: [...current.presence.values()], drafts };
    }),
  });
});

export const layer = Layer.effect(AvalonPresence, make);

/**
 * Chats where a human message, card tap or waking reaction to the agent is queued and ready, and
 * chats where work a limit held back waits for tomorrow (`held`): the asker's, else the lead's own.
 */
const waitingChats = Effect.fn("AvalonPresence.waitingChats")(
  function* (orgId: AvalonOrgId, agentId: AvalonAgentId) {
    const sql = yield* SqlClient.SqlClient;
    const now = yield* Clock.currentTimeMillis;
    const rows = yield* sql<{ chatId: string; held: number }>`
      SELECT COALESCE(json_extract(e.json, '$.chatId'), l.owner_chat_id) AS "chatId",
        MIN(e.budget_deferred) AS held
      FROM avalon_events e JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
      WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.state = 'queued'
        AND ((e.tag IN ('chat.message', 'widget.action', 'chat.reaction')
            AND json_extract(e.json, '$.provenance._tag') = 'human'
            AND (e.not_before IS NULL OR e.not_before <= ${now}))
          OR (e.budget_deferred = 1 AND e.not_before > ${now}))
      GROUP BY 1 ORDER BY 1`;
    return new Map(rows.map((row) => [AvalonChatId.make(row.chatId), row.held === 1]));
  },
  Effect.mapError(toPersistenceSqlError("AvalonPresence.waitingChats")),
);

/**
 * Which label work waiting in `chatId` gets: the queued one while it waits on another of the
 * lead's turns, by the claim's own overlap rule, or behind older work in another chat.
 */
export const queueLabel = Effect.fn("AvalonPresence.queueLabel")(
  function* (orgId: AvalonOrgId, agentId: AvalonAgentId, chatId: AvalonChatId) {
    const sql = yield* SqlClient.SqlClient;
    const [paused] = yield* sql`SELECT 1 FROM avalon_agents
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND paused_at IS NOT NULL`;
    if (paused !== undefined) return PHASE_LABELS.paused;
    const [row] = yield* sql<{ running: number }>`SELECT COUNT(*) AS running FROM avalon_wakeups
      WHERE org_id = ${orgId} AND agent_id = ${agentId} AND status = 'running'`;
    const running = row?.running ?? 0;
    if (running === 0) return PHASE_LABELS.preparing;
    if (running >= (yield* AvalonTurnOverlap)) return PHASE_LABELS.queued;
    const waiting = sql`SELECT e.event_id FROM avalon_events e
      JOIN avalon_leads l ON l.org_id = e.org_id AND l.agent_id = e.agent_id
      WHERE e.org_id = ${orgId} AND e.agent_id = ${agentId} AND e.state = 'queued'
        AND COALESCE(json_extract(e.json, '$.chatId'), l.owner_chat_id) = ${chatId}`;
    const [behind] = yield* sql`SELECT 1 FROM avalon_events o
      JOIN avalon_leads l ON l.org_id = o.org_id AND l.agent_id = o.agent_id
      WHERE o.org_id = ${orgId} AND o.agent_id = ${agentId} AND o.state = 'queued'
        AND COALESCE(json_extract(o.json, '$.chatId'), l.owner_chat_id) <> ${chatId}
        AND o.received_at < (SELECT MIN(e.received_at) FROM avalon_events e
          WHERE e.event_id IN (${waiting}))
      LIMIT 1`;
    if (behind !== undefined) return PHASE_LABELS.queued;
    const blocked = yield* overlapBlockerSql(
      sql,
      { orgId, agentId },
      { chat: sql`${chatId}`, events: waiting },
    );
    return blocked.length > 0 ? PHASE_LABELS.queued : PHASE_LABELS.preparing;
  },
  Effect.mapError(toPersistenceSqlError("AvalonPresence.queueLabel")),
);

/**
 * After queued events left the queue or a wake-up claimed or ended: a queue line stays only
 * where something still waits, and shows there with the current label.
 */
export const syncQueued = Effect.fn("AvalonPresence.syncQueued")(
  function* (presence: AvalonPresence["Service"], orgId: AvalonOrgId, agentId: AvalonAgentId) {
    const waiting = yield* waitingChats(orgId, agentId);
    yield* presence.clearQueued(orgId, agentId, new Set(waiting.keys()));
    if (waiting.size === 0) return;
    const now = yield* Clock.currentTimeMillis;
    for (const [chatId, held] of waiting)
      yield* presence.queued(
        orgId,
        chatId,
        agentId,
        held ? PHASE_LABELS.held : yield* queueLabel(orgId, agentId, chatId),
        now,
      );
  },
  Effect.catchCause((cause) => Effect.logWarning("Avalon queue line sync failed", { cause })),
);
