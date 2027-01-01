import {
  AvalonChatError,
  AvalonChatId,
  AvalonPersonId,
  AvalonWidgetId,
  avalonOwnerLevel,
  type AvalonOrgId,
  type AvalonPersonAccess,
} from "@t3tools/contracts/avalonChat";
import {
  AVALON_SETTER_LEFT_REFUSAL,
  AVALON_START_AGAIN_REACH_REFUSAL,
  AVALON_START_AGAIN_REFUSAL,
  AvalonDeferralCard,
  type AvalonMemoryItemId,
  type MemoryItemHead,
} from "@t3tools/contracts/avalonLead";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import * as Repository from "../chat/AvalonChatRepository.ts";
import { personReads } from "../chat/sharing.ts";
import { iso } from "../dayText.ts";
import { docSeenBy } from "../docs/access.ts";
import * as Reach from "../lead/Reach.ts";
import { memoryDateMillis } from "../memory/frontMatter.ts";
import { CHAT_SOURCE, readableSources } from "../memory/quoteAccess.ts";
import { accessSql, ownerInChatSql, ownerLevelSql } from "../people/AvalonAccess.ts";
import { projectOncePause } from "../scheduled/cardState.ts";
import {
  canPersonSeeRecord,
  extractSerialTokens,
  extractSpaceRecordIds,
  isRecordDone,
  resolveRecordRef,
} from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { textLocale } from "../work/companyProfile.ts";
import { ownerZone } from "../work/recordRows.ts";
import {
  AVALON_OWNER_LEVEL,
  unreadableBy,
  viewerOfPeople,
  type AvalonViewer,
} from "../work/teamView.ts";
import { askerOf } from "./deferralOrigin.ts";
import {
  confirmText,
  deferralOpen,
  deferralWidgetId,
  makeDeferralCards,
  promiserLead,
} from "./deferrals.ts";
import { rearmDeferralRun } from "./AvalonTriggerService.ts";

/** Who taps Start again: their person, and what they see. */
export interface StartAgainReader {
  readonly personId: AvalonPersonId;
  readonly viewer: AvalonViewer;
}

const decodeCard = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonDeferralCard));

/** Extracts Space record ids (`kind:n`) and serial tokens named in a follow-up's links or title. */
export const recordReferences = (
  head: Pick<MemoryItemHead, "title" | "links">,
): ReadonlySet<string> => {
  const fromLinks = head.links
    .map((value) => value.trim())
    .filter((value) => [...extractSpaceRecordIds(value), ...extractSerialTokens(value)].length > 0);
  return new Set([
    ...fromLinks,
    ...extractSpaceRecordIds(head.title),
    ...extractSerialTokens(head.title),
  ]);
};

interface Run {
  readonly itemId: AvalonMemoryItemId;
  readonly state: string;
  readonly dueAt: number | null;
  readonly movedFrom: number | null;
  readonly stoppedBy: string | null;
  readonly card: string | null;
  readonly cardChatId: string | null;
  readonly cardReadable: number;
}

const runOf = Effect.fn("AvalonStartAgain.run")(function* (
  orgId: AvalonOrgId,
  reader: StartAgainReader,
  itemId: AvalonMemoryItemId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [run] = yield* sql<Run>`SELECT d.item_id AS "itemId", d.state, d.due_at AS "dueAt",
      CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.movedFrom') END AS "movedFrom",
      CASE WHEN json_valid(d.snapshot_json) THEN json_extract(d.snapshot_json, '$.stoppedBy') END AS "stoppedBy",
      w.state_json AS card, w.chat_id AS "cardChatId", EXISTS (
        SELECT 1 FROM avalon_messages WHERE avalon_messages.org_id = w.org_id
          AND avalon_messages.message_id = w.message_id AND avalon_messages.status = 'posted'
          AND ${personReads(sql, reader.personId)}
      ) AS "cardReadable"
    FROM avalon_deferral_runs d
    LEFT JOIN avalon_widgets w ON w.org_id = d.org_id AND w.type = 'deferral'
      AND w.widget_id = 'deferral:' || d.org_id || ':' || d.item_id
    WHERE d.org_id = ${orgId} AND d.item_id = ${itemId}`;
  return run;
});

/** True when at least one reference resolves to a live Space record and every resolved record is done. */
const subjectClosed = Effect.fn("AvalonStartAgain.subjectClosed")(function* (
  orgId: AvalonOrgId,
  refs: ReadonlySet<string>,
) {
  if (refs.size === 0) return false;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  const sql = yield* SqlClient.SqlClient;
  const docs = yield* sql<{ state: string }>`SELECT state FROM avalon_docs
    WHERE org_id = ${orgId} AND key IN ${sql.in([...refs].map((ref) => ref.toUpperCase()))}`;
  if (docs.some((doc) => doc.state !== "dropped")) return false;
  let found = docs.length;
  for (const refInput of refs) {
    const ref = yield* resolveRecordRef(orgId, refInput, company);
    if (ref === undefined) continue;
    found += 1;
    if (!(yield* isRecordDone(orgId, ref, company))) return false;
  }
  return found > 0;
});

/** True when every live Space record named in `refs` is open to `reader`. */
const titleMayName = Effect.fn("AvalonStartAgain.titleMayName")(function* (
  orgId: AvalonOrgId,
  reader: StartAgainReader,
  refs: ReadonlySet<string>,
) {
  if (refs.size === 0 || reader.viewer._tag === "ownerLevel") return true;
  const sql = yield* SqlClient.SqlClient;
  const [hidden] = yield* sql`SELECT 1 FROM avalon_docs r WHERE r.org_id = ${orgId}
    AND r.key IN ${sql.in([...refs].map((ref) => ref.toUpperCase()))}
    AND NOT (${docSeenBy(sql, reader.viewer)}) LIMIT 1`;
  if (hidden !== undefined) return false;
  const store = yield* spaceStore();
  const company = yield* store.company(orgId);
  for (const refInput of refs) {
    const ref = yield* resolveRecordRef(orgId, refInput, company);
    if (ref === undefined) continue;
    if (!(yield* canPersonSeeRecord(orgId, reader.personId, ref))) return false;
  }
  return true;
});

const cardOf = (run: Run) => {
  const card = run.card === null ? undefined : Option.getOrUndefined(decodeCard(run.card));
  return card?.itemId === run.itemId ? card : undefined;
};

const matchesDue = (head: MemoryItemHead, run: Run) => {
  const due = memoryDateMillis(head.due);
  return run.dueAt !== null && (run.dueAt === due || run.movedFrom === due);
};

const chatFromSource = (source: string): AvalonChatId | undefined => {
  const chatId = CHAT_SOURCE.exec(source)?.[1];
  return chatId === undefined ? undefined : AvalonChatId.make(chatId);
};

/**
 * Who sees a follow-up and who may start it again: owner level sees all; the asker sees their own;
 * a teammate only when they can read its card or source and every Space record its title names.
 */
const startAgainAccess = Effect.fn("AvalonStartAgain.access")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  reader: StartAgainReader,
  head: MemoryItemHead,
  run: Run,
) {
  const owner = reader.viewer._tag === "ownerLevel";
  const card = cardOf(run);
  const askedBy = yield* askerOf(sql, orgId, card?.askedBy?.personId ?? head.said_by);
  const refs = recordReferences(head);
  const canShowTitle =
    owner ||
    ((run.card === null
      ? (yield* readableSources(orgId, reader.personId, [head.source])).has(head.source)
      : run.cardReadable === 1 && card?.title === head.title) &&
      (yield* titleMayName(orgId, reader, refs)) &&
      (yield* unreadableBy(orgId, reader.personId, head.title)) === undefined);
  const visible = owner || askedBy?.personId === reader.personId || canShowTitle;
  const chat = run.cardChatId ?? head.chat ?? chatFromSource(head.source);
  const [inChat] =
    askedBy?.personId === reader.personId
      ? [{ ok: 1 }]
      : yield* sql<{ ok: number }>`SELECT ${
          chat === undefined
            ? sql.literal(ownerLevelSql("p.org_id", "p.person_id"))
            : ownerInChatSql(sql, orgId, sql`${chat}`, sql`p.person_id`)
        } AS ok FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${reader.personId}
          AND p.removed_at IS NULL`;
  const mayStop = visible && inChat?.ok === 1;
  const lead = yield* promiserLead(sql, orgId, head);
  const reaches =
    lead === undefined ||
    (yield* Reach.reaches(
      orgId,
      Reach.person(AvalonPersonId.make(reader.personId)),
      Reach.agent(lead.agentId),
    ).pipe(Effect.provideService(SqlClient.SqlClient, sql)));
  const startAgain =
    visible &&
    askedBy?.left !== true &&
    reaches &&
    (mayStop || (run.stoppedBy !== null && run.stoppedBy === reader.personId));
  return { visible, askedBy, refs, card, startAgain, reaches };
});

const notFound = () =>
  new AvalonChatError({ reason: "not_found", message: "No such follow-up here." });

const oneTimeFollowUp = (head: MemoryItemHead | undefined): head is MemoryItemHead =>
  head !== undefined && head.kind === "deferral" && head.every === undefined;

const activeReader = Effect.fn("AvalonStartAgain.activeReader")(function* (
  sql: SqlClient.SqlClient,
  orgId: AvalonOrgId,
  reader: StartAgainReader,
) {
  const [person] = yield* sql<{
    access: AvalonPersonAccess;
  }>`SELECT ${sql.literal(accessSql("p"))} AS access
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${reader.personId}
      AND p.removed_at IS NULL ORDER BY p.person_id`;
  if (person === undefined) return yield* notFound();
  return {
    personId: reader.personId,
    viewer:
      reader.viewer._tag === "ownerLevel" && avalonOwnerLevel(person.access)
        ? AVALON_OWNER_LEVEL
        : viewerOfPeople([reader.personId]),
  } satisfies StartAgainReader;
});

/**
 * Starts a stopped follow-up again from its card's Start again. It then runs with the restarter's
 * reach (`restartedBy`). False when it is no longer open, its due moved, or its Space record closed.
 */
export const restartFollowUp = Effect.fn("AvalonStartAgain.restart")(function* (
  orgId: AvalonOrgId,
  reader: StartAgainReader,
  itemId: AvalonMemoryItemId,
  head: MemoryItemHead | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const repo = yield* Repository.AvalonChatRepository;
  const cards = yield* makeDeferralCards;
  const effective = yield* activeReader(sql, orgId, reader);
  const now = yield* Clock.currentTimeMillis;
  const run = yield* runOf(orgId, effective, itemId);
  if (run === undefined || !oneTimeFollowUp(head)) return yield* notFound();
  const access = yield* startAgainAccess(sql, orgId, effective, head, run);
  if (!access.visible) return yield* notFound();
  if (!access.startAgain)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message:
        access.askedBy?.left === true
          ? AVALON_SETTER_LEFT_REFUSAL
          : !access.reaches
            ? AVALON_START_AGAIN_REACH_REFUSAL
            : AVALON_START_AGAIN_REFUSAL,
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
    widgetId: AvalonWidgetId.make(deferralWidgetId(orgId, itemId)),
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
    const [armed] = yield* sql<{ dueAt: number | null }>`SELECT due_at AS "dueAt"
      FROM avalon_deferral_runs WHERE org_id = ${orgId} AND item_id = ${itemId}`;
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
      // A pause its restarter couldn't lift still holds it (`rearmDeferralRun`).
      state: yield* projectOncePause(sql, orgId, { ...openCard, ...moved, actions: ["undo"] }),
      expectedRevision: widget.value.revision,
      closedAt: null,
      updatedAt: iso(now),
    });
    yield* cards.publish({ type: "widget.updated", orgId, widget: reopened });
  }
  return true;
});
