import {
  KIN_ASKER_ONLY_REFUSAL,
  KIN_SETTER_LEFT_REFUSAL,
  KIN_START_AGAIN_REACH_REFUSAL,
  KIN_START_AGAIN_REFUSAL,
  KinChatError,
  KinChatId,
  KinDeferralCard,
  KinMessageId,
  KinPersonId,
  KinWidgetId,
  kinOwnerLevel,
  type KinFollowUp,
  type KinMemoryItemId,
  type KinOrgId,
  type KinPersonAccess,
  type MemoryItemHead,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Repository from "../chat/KinChatRepository.ts";
import * as Reach from "../lead/Reach.ts";
import { personReads } from "../chat/sharing.ts";
import { MemorySyncHooks, type MemorySyncSnapshot } from "../memory/Memory.ts";
import { CHAT_SOURCE, readableSources } from "../memory/quoteAccess.ts";
import { accessSql, ownerInChatSql, ownerLevelSql } from "../people/KinAccess.ts";
import * as KinShell from "../shell/KinShell.ts";
import { looksLikeRecordReference, resolveSections } from "../shell/sections.ts";
import { shortHash } from "../shortHash.ts";
import { askerOf } from "../triggers/deferralOrigin.ts";
import { cancelDeferralRun, rearmDeferralRun } from "../triggers/KinTriggerService.ts";
import {
  confirmText,
  deferralOpen,
  deferralWidgetId,
  makeDeferralCards,
  promiserLead,
  START_AGAIN_ACTIONS,
} from "../triggers/deferrals.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import {
  KIN_OWNER_LEVEL,
  listNumberSeenBy,
  seenBy,
  unreadableBy,
  viewerOfPeople,
} from "../work/teamView.ts";
import type { WatchReader } from "./readRpcs.ts";
import { iso } from "../dayText.ts";
import { textLocale } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import { followUpsMoved, LIVE_RUN_STATES } from "../scheduled/wait.ts";

export class KinFollowUpItems extends Context.Service<
  KinFollowUpItems,
  {
    readonly get: (orgId: KinOrgId) => MemorySyncSnapshot | undefined;
    readonly remember: (orgId: KinOrgId, snapshot: MemorySyncSnapshot) => void;
  }
>()("t3/kin/watches/followUps/KinFollowUpItems") {}

export const itemsLayer = Layer.sync(KinFollowUpItems, () => {
  const snapshots = new Map<KinOrgId, MemorySyncSnapshot>();
  return {
    get: (orgId) => snapshots.get(orgId),
    remember: (orgId, snapshot) => void snapshots.set(orgId, snapshot),
  };
});

// Memory load can synchronize runs on the writer. The RPC uses the same committed snapshot without doing I/O.
export const rememberSnapshots = Layer.effect(
  MemorySyncHooks,
  Effect.gen(function* () {
    const hooks = yield* MemorySyncHooks;
    const items = yield* Effect.serviceOption(KinFollowUpItems);
    return {
      syncItems: Effect.fn("KinFollowUps.syncItems")(function* (orgId, snapshot) {
        yield* hooks.syncItems(orgId, snapshot);
        if (Option.isSome(items) && items.value.get(orgId)?.head !== snapshot.head)
          items.value.remember(orgId, snapshot);
      }),
    };
  }),
);

const CLOSED_RECORD_STATES = ["done", "closed", "cancelled", "void", "paid", "dropped"];
const decodeCard = Schema.decodeUnknownOption(Schema.fromJsonString(KinDeferralCard));

const recordReferences = (head: MemoryItemHead) => {
  // Deferrals.sectionOff returns a boolean; the list also needs the matching section.
  const mentioned =
    head.title.match(
      /(?<![\w/-])(?:[A-Z][A-Z0-9]{0,7}-[1-9]\d{0,8}|[A-Z0-9-]+(?:\/[A-Z0-9-]+)+)(?![\w/-])/gi,
    ) ?? [];
  return new Set([
    ...head.links
      .map((value) => value.trim())
      .filter((value) => looksLikeRecordReference(value, true)),
    ...mentioned.filter((value) => looksLikeRecordReference(value)),
  ]);
};

interface Run {
  readonly itemId: KinMemoryItemId;
  readonly state: string;
  readonly dueAt: number | null;
  readonly updatedAt: number;
  readonly movedFrom: number | null;
  readonly stoppedBy: string | null;
  readonly stoppedByName: string | null;
  readonly stoppedAt: number | null;
  readonly onDue: KinFollowUp["onDue"];
  readonly card: string | null;
  readonly cardChatId: string | null;
  readonly cardReadable: number;
}

const runs = Effect.fn("KinFollowUps.runs")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  itemId?: KinMemoryItemId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Run>`SELECT d.item_id AS "itemId", d.state, d.due_at AS "dueAt",
      d.updated_at AS "updatedAt",
      CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.movedFrom') END AS "movedFrom",
      CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.stoppedBy') END AS "stoppedBy",
      sp.display_name AS "stoppedByName",
      CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.stoppedAt') END AS "stoppedAt",
      d.on_due AS "onDue",
      w.state_json AS card, w.chat_id AS "cardChatId", EXISTS (
        SELECT 1 FROM kin_messages WHERE kin_messages.org_id = w.org_id
          AND kin_messages.message_id = w.message_id AND kin_messages.status = 'posted'
          AND ${personReads(sql, reader.personId)}
      ) AS "cardReadable"
    FROM kin_deferral_runs d
    LEFT JOIN kin_people sp ON sp.org_id = d.org_id
      AND sp.person_id = CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.stoppedBy') END
    LEFT JOIN kin_widgets w ON w.org_id = d.org_id AND w.type = 'deferral'
      AND w.widget_id = 'deferral:' || d.org_id || ':' || d.item_id
    WHERE d.org_id = ${orgId}
      ${
        itemId === undefined
          ? sql`AND (d.state IN ${sql.in(LIVE_RUN_STATES)}
              OR (d.state = 'undone' AND NOT (json_valid(d.snapshot_json)
                AND EXISTS (SELECT 1 FROM json_each(d.snapshot_json, '$.hiddenFor') h
                  WHERE h.value = ${reader.personId}))))`
          : sql`AND d.item_id = ${itemId}`
      }
    ORDER BY d.due_at, d.item_id`;
});

const subjectClosed = Effect.fn("KinFollowUps.subjectClosed")(function* (
  orgId: KinOrgId,
  refs: ReadonlySet<string>,
) {
  if (refs.size === 0) return false;
  const sql = yield* SqlClient.SqlClient;
  const upper = [...refs].map((ref) => ref.toUpperCase());
  const rows = yield* sql<{ state: string }>`SELECT r.state FROM kin_records r
    WHERE r.org_id = ${orgId}
      AND (r.key IN ${sql.in(upper)} OR json_extract(r.fields_json, '$.number') IN ${sql.in([...refs])})`;
  return rows.length > 0 && rows.every((row) => CLOSED_RECORD_STATES.includes(row.state));
});

const titleMayName = Effect.fn("KinFollowUps.titleMayName")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  refs: ReadonlySet<string>,
) {
  if (refs.size === 0) return true;
  const sql = yield* SqlClient.SqlClient;
  const [hidden] = yield* sql`SELECT 1 FROM kin_records r WHERE r.org_id = ${orgId}
    AND (r.key IN ${sql.in([...refs].map((ref) => ref.toUpperCase()))}
      OR json_extract(r.fields_json, '$.number') IN ${sql.in([...refs])})
    AND (NOT (${seenBy(sql, reader.viewer)})
      OR (json_extract(r.fields_json, '$.number') IN ${sql.in([...refs])}
        AND NOT (${listNumberSeenBy(sql, reader.viewer)})))
    ORDER BY r.key LIMIT 1`;
  return hidden === undefined;
});

const cardOf = (run: Run) => {
  const card = run.card === null ? undefined : Option.getOrUndefined(decodeCard(run.card));
  return card?.itemId === run.itemId ? card : undefined;
};

const asker = (sql: SqlClient.SqlClient, orgId: KinOrgId, head: MemoryItemHead, run: Run) =>
  askerOf(sql, orgId, cardOf(run)?.askedBy?.personId ?? head.said_by);

const matchesDue = (head: MemoryItemHead, run: Run) => {
  const due = memoryDateMillis(head.due);
  return run.dueAt !== null && (run.dueAt === due || run.movedFrom === due);
};

/**
 * Single visibility rule shared by `list`, `stop`, and `start`: owner-level sees all org
 * follow-ups; the asker sees their own; any other teammate sees and may stop it only when they can
 * read the source message or posted card (with matching title) and every referenced record/word
 * in the title passes `titleMayName` and `unreadableBy`. Start again is narrower (`startAgain`).
 */
const followUpAccess = Effect.fn("KinFollowUps.access")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  reader: WatchReader,
  head: MemoryItemHead,
  run: Run,
) {
  const owner = reader.viewer._tag === "ownerLevel";
  const askedBy = yield* asker(sql, orgId, head, run);
  const refs = recordReferences(head);
  const card = cardOf(run);
  const canShowTitle =
    owner ||
    ((run.card === null
      ? (yield* readableSources(orgId, reader.personId, [head.source])).has(head.source)
      : run.cardReadable === 1 && card?.title === head.title) &&
      (yield* titleMayName(orgId, reader, refs)) &&
      (yield* unreadableBy(orgId, reader.personId, head.title)) === undefined);
  const visible = owner || askedBy?.personId === reader.personId || canShowTitle;
  // Who may stop it, on the card and in the list: its setter, or someone owner level now and
  // still in its chat (`ownerInChatSql`). Owning the agent or a chat role never counts.
  const chat = run.cardChatId ?? head.chat ?? chatFromSource(head.source);
  const [inChat] =
    askedBy?.personId === reader.personId
      ? [{ ok: 1 }]
      : yield* sql<{ ok: number }>`SELECT ${
          chat === undefined
            ? sql.literal(ownerLevelSql("p.org_id", "p.person_id"))
            : ownerInChatSql(sql, orgId, sql`${chat}`, sql`p.person_id`)
        } AS ok FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${reader.personId}
          AND p.removed_at IS NULL`;
  const mayStop = visible && inChat?.ok === 1;
  // Start again: who may stop it, or whoever stopped it, for their own stop; never once its setter
  // has left (it can't run for them, as Resume), and only on an agent the restarter reaches.
  const lead = yield* promiserLead(sql, orgId, head);
  const reaches =
    lead === undefined ||
    (yield* Reach.reaches(
      orgId,
      Reach.person(KinPersonId.make(reader.personId)),
      Reach.agent(lead.agentId),
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql)));
  const startAgain =
    visible &&
    askedBy?.left !== true &&
    reaches &&
    (mayStop || (run.stoppedBy !== null && run.stoppedBy === reader.personId));
  return { visible, canShowTitle, askedBy, refs, card, mayStop, startAgain, reaches };
});

const chatFromSource = (source: string): KinChatId | undefined => {
  const chatId = CHAT_SOURCE.exec(source)?.[1];
  return chatId === undefined ? undefined : KinChatId.make(chatId);
};

/** The switch a person turns back on: Invoices and Deals stay off while Money or Clients is. */
export const heldSwitch = (
  shell: Parameters<typeof KinShell.sectionOn>[0],
  section: Parameters<typeof KinShell.sectionOn>[1],
) =>
  section === "invoices" && !KinShell.sectionOn(shell, "money")
    ? "money"
    : section === "deals" && !KinShell.sectionOn(shell, "clients")
      ? "clients"
      : section;

export const list = Effect.fn("KinFollowUps.list")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
) {
  const sql = yield* SqlClient.SqlClient;
  const items = yield* KinFollowUpItems;
  const now = yield* Clock.currentTimeMillis;
  const followUps: Array<KinFollowUp> = [];
  const snapshot = items.get(orgId);
  if (snapshot === undefined) return { followUps };
  const rows = yield* runs(orgId, reader);
  const heads = new Map(snapshot.items.map(({ head }) => [head.id, head]));
  const shell = rows.some((row) => row.state !== "undone" && row.dueAt !== null && row.dueAt <= now)
    ? yield* KinShell.get(orgId)
    : undefined;
  for (const run of rows) {
    const head = heads.get(run.itemId);
    if (
      head === undefined ||
      head.orgId !== orgId ||
      snapshot.duplicateIds.has(head.id) ||
      head.every !== undefined ||
      !deferralOpen(head) ||
      run.dueAt === null ||
      !matchesDue(head, run)
    )
      continue;
    const access = yield* followUpAccess(sql, orgId, reader, head, run);
    if (!access.visible) continue;
    if (run.state === "undone" && (yield* subjectClosed(orgId, access.refs))) continue;
    const stopped =
      run.state === "undone"
        ? {
            at: iso(run.stoppedAt ?? run.updatedAt),
            // No name when no person stopped it: its agent, or Avalon Flow when a restarter left.
            ...(run.stoppedBy === null
              ? {}
              : {
                  by: {
                    personId: KinPersonId.make(run.stoppedBy),
                    name: run.stoppedByName ?? "",
                    you: run.stoppedBy === reader.personId,
                  },
                }),
            ...(access.card?.closed === "cancelled" ? { cancelled: true } : {}),
          }
        : undefined;
    let held: KinFollowUp["held"];
    if (
      stopped === undefined &&
      access.canShowTitle &&
      run.dueAt <= now &&
      shell !== undefined &&
      !KinShell.builtInsOn(shell)
    ) {
      const sectionOf = yield* resolveSections(orgId, access.refs, KIN_OWNER_LEVEL);
      for (const reference of access.refs) {
        const section = sectionOf(reference);
        if (section !== null && !KinShell.sectionOn(shell, section)) {
          const off = heldSwitch(shell, section);
          held = { section: off, sectionName: KinShell.sectionName(shell, off) };
          break;
        }
      }
    }
    const lead = yield* promiserLead(sql, orgId, head);
    followUps.push({
      itemId: run.itemId,
      title: access.canShowTitle ? head.title : "",
      dueAt: iso(run.dueAt),
      onDue: run.onDue,
      agent: lead === undefined ? null : { agentId: lead.agentId, name: lead.name },
      ...(access.askedBy === undefined ? {} : { askedBy: access.askedBy }),
      ...(stopped === undefined ? {} : { stopped }),
      ...(stopped === undefined && access.mayStop ? { mayStop: true } : {}),
      ...(stopped !== undefined && access.startAgain ? { startAgain: true } : {}),
      ...(held === undefined ? {} : { held }),
    });
  }
  return { followUps };
});

/** Who may start a stopped follow-up again (`followUpAccess`'s `startAgain`), in their words. */
export const START_AGAIN_REFUSAL = KIN_START_AGAIN_REFUSAL;
export const SETTER_LEFT_REFUSAL = KIN_SETTER_LEFT_REFUSAL;

const notFound = () =>
  new KinChatError({ reason: "not_found", message: "No such follow-up here." });

/** A one-time follow-up, the only kind a person stops, starts again or removes. */
const oneTimeFollowUp = (head: MemoryItemHead | undefined): head is MemoryItemHead =>
  head !== undefined && head.kind === "deferral" && head.every === undefined;

/**
 * The item the list's Stop, Start again and Remove act on, from the committed snapshot: none for an
 * id memory holds twice, as a card's own read of memory gives none (`lead/layer.ts`).
 */
const snapshotHead = (
  snapshot: MemorySyncSnapshot | undefined,
  orgId: KinOrgId,
  itemId: KinMemoryItemId,
) =>
  snapshot === undefined || snapshot.duplicateIds.has(itemId)
    ? undefined
    : snapshot.items.find(({ head }) => head.id === itemId && head.orgId === orgId)?.head;

const activeReader = Effect.fn("KinFollowUps.activeReader")(function* (
  sql: SqlClient.SqlClient,
  orgId: KinOrgId,
  reader: WatchReader,
) {
  const [person] = yield* sql<{
    access: KinPersonAccess;
    name: string;
  }>`SELECT ${sql.literal(accessSql("p"))} AS access, p.display_name AS name
    FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${reader.personId}
      AND p.removed_at IS NULL ORDER BY p.person_id`;
  if (person === undefined) return yield* notFound();
  const effective: WatchReader = {
    personId: reader.personId,
    viewer:
      reader.viewer._tag === "ownerLevel" && kinOwnerLevel(person.access)
        ? KIN_OWNER_LEVEL
        : viewerOfPeople([reader.personId]),
  };
  return { person, effective };
});

export const stop = Effect.fn("KinFollowUps.stop")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  itemId: KinMemoryItemId,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.KinChatRepository;
  const items = yield* KinFollowUpItems;
  const cards = yield* makeDeferralCards;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { person, effective } = yield* activeReader(sql, orgId, reader);
      const now = yield* Clock.currentTimeMillis;
      const [run] = yield* runs(orgId, effective, itemId);
      if (run === undefined) return yield* notFound();
      const head = snapshotHead(items.get(orgId), orgId, itemId);
      if (!oneTimeFollowUp(head)) return yield* notFound();
      const access = yield* followUpAccess(sql, orgId, effective, head, run);
      if (!access.visible) return yield* notFound();
      // As its card: a teammate stops only what they set.
      if (!access.mayStop)
        return yield* new KinChatError({ reason: "not_allowed", message: KIN_ASKER_ONLY_REFUSAL });
      if (!deferralOpen(head) || !LIVE_RUN_STATES.includes(run.state) || !matchesDue(head, run))
        return;
      // The undone run is the memory reader's cancelled overlay, just as for a card tap.
      if (!(yield* cancelDeferralRun({ orgId, itemId, now, stoppedBy: effective.personId })))
        return;
      const widget = yield* repo.getWidget({
        orgId,
        widgetId: KinWidgetId.make(deferralWidgetId(orgId, itemId)),
      });
      const at = iso(now);
      if (Option.isSome(widget) && widget.value.closedAt === null) {
        const card = access.card;
        if (card === undefined)
          return yield* new KinChatError({
            reason: "invalid_state",
            message: "Invalid widget state.",
          });
        const closed = yield* repo.updateWidget({
          ...widget.value,
          audience: "chat",
          state: { ...card, actions: START_AGAIN_ACTIONS, closed: "cancelled" },
          expectedRevision: widget.value.revision,
          closedAt: at,
          updatedAt: at,
        });
        yield* cards.publish({ type: "widget.updated", orgId, widget: closed });
      }
      if (access.askedBy !== undefined && access.askedBy.personId !== effective.personId) {
        const targetChatId = Option.isSome(widget)
          ? widget.value.chatId
          : (head.chat ?? chatFromSource(head.source));
        if (targetChatId !== undefined) {
          const [chat] = yield* sql<{ kind: string }>`SELECT kind FROM kin_chats
            WHERE org_id = ${orgId} AND chat_id = ${targetChatId}`;
          if (chat !== undefined) {
            const body =
              chat.kind === "direct" && head.title.trim() !== ""
                ? `${person.name} stopped the follow-up: ${head.title}`
                : `${person.name} stopped a follow-up.`;
            const messageId = KinMessageId.make(
              `kin-followup-stopped:${shortHash(`${orgId}:${itemId}:${effective.personId}:${now}`, 24)}`,
            );
            if (Option.isNone(yield* repo.getMessage({ orgId, messageId }))) {
              const message = yield* repo.insertMessage({
                orgId,
                chatId: targetChatId,
                audience: "chat",
                messageId,
                author: { _tag: "system" },
                kind: "system",
                body,
                intent: null,
                mentions: [],
                replyTo: null,
                widgetId: null,
                floorRunId: null,
                status: "posted",
                sentBy: null,
                clientMessageId: null,
                createdAt: at,
                editedAt: null,
              });
              yield* cards.publish({ type: "message.posted", orgId, message });
            }
          }
        }
      }
      yield* followUpsMoved(orgId);
    }),
  );
});

/**
 * Starts a stopped follow-up again: the one path for the list and the card's Start again, for
 * whom `startAgain` allows. It then runs with the restarter's reach (`restartedBy`). False when it
 * is no longer open, its due moved, or its subject closed.
 */
export const restartFollowUp = Effect.fn("KinFollowUps.restart")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  itemId: KinMemoryItemId,
  head: MemoryItemHead | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.KinChatRepository;
  const cards = yield* makeDeferralCards;
  const { effective } = yield* activeReader(sql, orgId, reader);
  const now = yield* Clock.currentTimeMillis;
  const [run] = yield* runs(orgId, effective, itemId);
  if (run === undefined || !oneTimeFollowUp(head)) return yield* notFound();
  const access = yield* followUpAccess(sql, orgId, effective, head, run);
  if (!access.visible) return yield* notFound();
  if (!access.startAgain)
    return yield* new KinChatError({
      reason: "not_allowed",
      message:
        access.askedBy?.left === true
          ? SETTER_LEFT_REFUSAL
          : !access.reaches
            ? KIN_START_AGAIN_REACH_REFUSAL
            : START_AGAIN_REFUSAL,
    });
  if (
    !deferralOpen(head) ||
    run.state !== "undone" ||
    !matchesDue(head, run) ||
    (yield* subjectClosed(orgId, access.refs))
  )
    return false;
  if (!(yield* rearmDeferralRun({ orgId, itemId, now, restartedBy: effective.personId })))
    return false;
  const widget = yield* repo.getWidget({
    orgId,
    widgetId: KinWidgetId.make(deferralWidgetId(orgId, itemId)),
  });
  if (
    Option.isSome(widget) &&
    widget.value.closedAt !== null &&
    (access.card?.closed === "cancelled" || access.card?.closed === "undone")
  ) {
    const {
      closed: _closed,
      phase: _phase,
      graceEndsAt: _grace,
      note: _note,
      lateSince: _late,
      ...openCard
    } = access.card;
    // Started again past its due, the run now fires at a new time: the card says that time, and
    // its Undo acts on it, as a Monday move's does.
    const [armed] = yield* sql<{ dueAt: number | null }>`SELECT due_at AS "dueAt"
      FROM kin_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId}`;
    const dueAt = armed?.dueAt ?? Date.parse(openCard.dueAt);
    const moved =
      dueAt === Date.parse(openCard.dueAt)
        ? {}
        : {
            dueAt: iso(dueAt),
            text: confirmText(dueAt, openCard.onDue, {
              zone: yield* ownerZone(orgId),
              locale: yield* textLocale(orgId),
            }),
          };
    const reopened = yield* repo.updateWidget({
      ...widget.value,
      audience: "chat",
      state: { ...openCard, ...moved, actions: ["undo"] },
      expectedRevision: widget.value.revision,
      closedAt: null,
      updatedAt: iso(now),
    });
    yield* cards.publish({ type: "widget.updated", orgId, widget: reopened });
  }
  yield* followUpsMoved(orgId);
  return true;
});

export const start = Effect.fn("KinFollowUps.start")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  itemId: KinMemoryItemId,
) {
  const sql = yield* SqlClient.SqlClient;
  const items = yield* KinFollowUpItems;
  return yield* sql.withTransaction(
    Effect.asVoid(
      restartFollowUp(orgId, reader, itemId, snapshotHead(items.get(orgId), orgId, itemId)),
    ),
  );
});

export const remove = Effect.fn("KinFollowUps.remove")(function* (
  orgId: KinOrgId,
  reader: WatchReader,
  itemId: KinMemoryItemId,
) {
  const sql = yield* SqlClient.SqlClient;
  const items = yield* KinFollowUpItems;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const { effective } = yield* activeReader(sql, orgId, reader);
      const [run] = yield* runs(orgId, effective, itemId);
      if (run === undefined) return yield* notFound();
      const head = snapshotHead(items.get(orgId), orgId, itemId);
      if (!oneTimeFollowUp(head)) return yield* notFound();
      const access = yield* followUpAccess(sql, orgId, effective, head, run);
      if (!access.visible) return yield* notFound();
      if (run.state !== "undone") return;
      // Off this reader's list only: whoever else sees it keeps it, to start again or remove.
      yield* sql`UPDATE kin_deferral_runs SET
          snapshot_json = CASE WHEN json_valid(snapshot_json)
            THEN json_set(snapshot_json, '$.hiddenFor', json((SELECT json_group_array(value) FROM (
              SELECT h.value FROM json_each(snapshot_json, '$.hiddenFor') h
              UNION SELECT ${effective.personId}))))
            ELSE json_object('hiddenFor', json_array(${effective.personId})) END
        WHERE org_id = ${orgId} AND item_id = ${itemId} AND state = 'undone'`;
      yield* followUpsMoved(orgId);
    }),
  );
});
