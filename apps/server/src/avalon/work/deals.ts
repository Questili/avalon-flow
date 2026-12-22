import {
  AVALON_CAMPAIGN_SOURCE,
  AvalonChatError,
  type AvalonDealAddStepInput,
  type AvalonDealCan,
  type AvalonDealConcern,
  type AvalonDealConcernCount,
  type AvalonDealCreateInput,
  type AvalonDealMove,
  type AvalonDealMoveInput,
  type AvalonDealNext,
  type AvalonDealNumbers,
  type AvalonDealPersonNumbers,
  type AvalonDealWeekRow,
  type AvalonDealPage,
  type AvalonDealPageInput,
  type AvalonDealQuote,
  type AvalonDealRow,
  type AvalonRecordRef,
  type AvalonDealsInput,
  type AvalonDealsResult,
  type AvalonDealStage,
  AvalonDealStage as AvalonDealStageSchema,
  type AvalonDealStagesResult,
  type AvalonDealStagesSetInput,
  type AvalonDealQuietDaysSetInput,
  type AvalonDealStepInput,
  type AvalonDealUpdateInput,
  type AvalonMoney,
  AvalonAgentId,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonRecordId,
  type AvalonRecordChange,
  type AvalonWorkPrincipal,
  AVALON_DEALS_CAP,
  AVALON_DEAL_STEP_FIELD,
  AVALON_LEFT_FIELD,
  AVALON_RECORD_CHANGES_CAP,
  STORED_ID,
} from "@t3tools/contracts";
import { titleKey, typedName } from "./nameMatch.ts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { oneLine } from "../text.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { type AssignNotice, movedNotices } from "./assignNotices.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { sectionOnFor as sectionOn } from "../shell/AvalonShell.ts";
import { DEALS_OFF } from "../shell/sections.ts";
import { campaignsNamed, dealsFromCampaign, sourceShown } from "./crm.ts";
import { DEFAULT_STAGES, stageLine, stageMove, stagesOf } from "./dealStages.ts";
import { dealValueSeen, dealValuesSeen, type DealValuesSeen, valueSql } from "./dealValues.ts";
import * as Docs from "./docs.ts";
import { WINNING_CUSTOMERS_ORIGIN } from "./playbookSeeds.ts";
import { playbookThreshold } from "./playbooks.ts";
import { fromsOf } from "./promises.ts";
import { AvalonRecords, requestHashOf, type Patch, type Writer } from "./AvalonRecords.ts";
import { fieldList, fieldText, isMoney, parseFields, type FieldValue } from "./lists.ts";
import { dayIn, monthOf, shiftMonth } from "./money.ts";
import { teamRights } from "../spaces/editors.ts";
import { dueMillis, ownerWriter, tellOnScreen, viewerOf } from "./ownerWork.ts";
import {
  byId,
  byKey,
  endOfDay,
  iso,
  isSuggestion,
  notBouncedBack,
  ownerZone,
  parseChanges,
  principal,
  type RecordRow,
  samePrincipal,
  selectRecords,
  startOfDay,
  type StoredChange,
  toRecord,
  workFailure,
} from "./recordRows.ts";
import {
  crmSeenBy,
  crmVisible,
  hasLiveTeamSession,
  AVALON_OWNER_LEVEL,
  keyedViewer,
  allSeeClients,
  placesOf,
  teamClients,
  teamSeesField,
  teamRecordIn,
  teamSeq,
  viewerOfPeople,
  type AvalonViewer,
} from "./teamView.ts";
import { DAY_MS } from "../durations.ts";

/**
 * AvalonDeals. Every rule is decided here, in the write's transaction, from stored rows; `AvalonRecords`
 * refuses a deal written any other way (`Writer.deal`). A member with Clients on adds deals on
 * clients they see and changes the ones they look after; Keep private stays the owner level's.
 */

/** Who a deal write is for: whose rules it follows, and who it is written as. */
export type DealActor = {
  readonly orgId: AvalonOrgId;
  readonly writer: Writer;
  /** Each person the checks run for; empty for the owner level. */
  readonly members: ReadonlyArray<AvalonPersonId>;
  /** Whoever a new deal and its follow-ups default to; null for an agent's own. */
  readonly person: AvalonPersonId | null;
};

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });
const NO_CLIENTS = refused("Deals are for owners and teammates with Clients on.");
const NOT_YOURS_TO_GIVE = refused(
  "You can add a deal you look after. An owner can assign it to someone else.",
);
const OWNERS_LABEL = refused("Only an owner keeps a deal private.");
const notTheirs = (key: string) =>
  refused(`Only the person who looks after ${key} or an owner can change it.`);
const VENDOR = invalid("A deal is with a client or prospect, never a vendor.");
const closedParty = (key: string) =>
  invalid(`${key} is closed. Reopen it before adding a deal to it.`);
const unknownStage = (id: string, stages: ReadonlyArray<AvalonDealStage>) =>
  invalid(
    `No stage ${id.slice(0, 40)}. The stages are ${stages.map((s) => `${s.name} (${s.id})`).join(", ")}.`,
  );
const notADeal = (key: string) =>
  new AvalonChatError({ reason: "not_found", message: `No deal ${key.slice(0, 40)}.` });

const me = (personId: AvalonPersonId): AvalonWorkPrincipal => ({ _tag: "person", personId });
const ownerOf = (row: RecordRow): AvalonWorkPrincipal =>
  principal(row.ownerKind, row.ownerId) ?? {
    _tag: "agent",
    agentId: AvalonAgentId.make(row.ownerId),
  };
const looksAfter = (row: Pick<RecordRow, "ownerKind" | "ownerId">, personId: AvalonPersonId) =>
  samePrincipal(principal(row.ownerKind, row.ownerId), me(personId));

/** A person calling from their own app. */
const personActor = Effect.fn("AvalonDeals.personActor")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  return {
    actor: {
      orgId,
      writer: { ...ownerWriter(viewer.person), deal: true },
      members: viewer.teammate ? [viewer.person.personId] : [],
      person: viewer.person.personId,
    } satisfies DealActor,
    viewer: viewer.teammate ? viewerOfPeople([viewer.person.personId]) : AVALON_OWNER_LEVEL,
    person: viewer.person,
  };
});

/** An agent's write: as each person its turn is read by, or the owner level in his own turns. */
export const agentActor = Effect.fn("AvalonDeals.agentActor")(function* (
  orgId: AvalonOrgId,
  writer: Writer,
) {
  const members: Array<AvalonPersonId> = [];
  for (const person of writer.view?.people ?? [])
    if (!(yield* ownerLevel(orgId, person).pipe(workFailure))) members.push(person);
  const { view: _view, teammate: _teammate, ...plain } = writer;
  return {
    orgId,
    writer: { ...plain, deal: true },
    members,
    person: writer.askedBy ?? null,
  } satisfies DealActor;
});

/** Clients for every member (`allSeeClients`): without it, no deals at all. */
export const switchedOn = Effect.fn("AvalonDeals.switchedOn")(function* (
  orgId: AvalonOrgId,
  members: ReadonlyArray<AvalonPersonId>,
) {
  if (members.length > 0 && !(yield* allSeeClients(orgId, members))) return yield* NO_CLIENTS;
});

/** A deal by key, as every member here sees it; one they don't is no deal at all. */
const dealIn = Effect.fn("AvalonDeals.dealIn")(function* (actor: DealActor, key: string) {
  yield* switchedOn(actor.orgId, actor.members);
  const row = yield* byKey(actor.orgId, key);
  if (row === undefined || row.registerId !== "deals") return yield* notADeal(key);
  for (const personId of actor.members)
    if (!(yield* crmVisible(actor.orgId, personId, [row.recordId])).has(row.recordId))
      return yield* notADeal(key);
  return row;
});
/** `dealIn`, and each member looks after it. */
const theirDeal = Effect.fn("AvalonDeals.theirDeal")(function* (actor: DealActor, key: string) {
  const row = yield* dealIn(actor, key);
  for (const personId of actor.members)
    if (!looksAfter(row, personId)) return yield* notTheirs(row.key);
  return row;
});

/** A client by key, as every member here sees it through their Clients switch. */
const seenParty = Effect.fn("AvalonDeals.seenParty")(function* (actor: DealActor, key: string) {
  yield* switchedOn(actor.orgId, actor.members);
  const missing = new AvalonChatError({
    reason: "not_found",
    message: `No client or prospect ${key.slice(0, 40)}.`,
  });
  const row = yield* byKey(actor.orgId, key);
  if (row === undefined || row.registerId !== "clients") return yield* missing;
  for (const personId of actor.members)
    if (!(yield* teamClients(actor.orgId, personId, [row.recordId])).has(row.recordId))
      return yield* missing;
  return row;
});
/** One a deal may be added to: open, and a client or prospect, never a vendor. */
const partyFor = Effect.fn("AvalonDeals.partyFor")(function* (actor: DealActor, key: string) {
  const row = yield* seenParty(actor, key);
  if (row.category === "vendor") return yield* VENDOR;
  if (row.state === "dropped") return yield* closedParty(row.key);
  return row;
});

/** A quote to link: in the quotes list, the deal's client's (or no one's), seen by each member. */
const quoteFor = Effect.fn("AvalonDeals.quoteFor")(function* (
  actor: DealActor,
  key: string,
  partyId: string,
) {
  const row = yield* byKey(actor.orgId, key);
  const missing = new AvalonChatError({
    reason: "not_found",
    message: `No quote ${key.slice(0, 40)}.`,
  });
  if (row === undefined || row.registerId !== "quotes") return yield* missing;
  for (const personId of actor.members)
    if (!(yield* crmVisible(actor.orgId, personId, [row.recordId])).has(row.recordId))
      return yield* missing;
  if (row.partyId !== null && row.partyId !== partyId)
    return yield* invalid(`${row.key} is another client's quote.`);
  return row;
});

/** A concern as stored: its label, or its label, ": " and what was heard. */
const concernOf = (item: string): AvalonDealConcern => {
  const at = item.indexOf(": ");
  const label = oneLine(at < 0 ? item : item.slice(0, at));
  const heard = at < 0 ? "" : oneLine(item.slice(at + 2));
  return heard === "" ? { label } : { label, heard };
};
/** Two labels that read the same are one concern. */
const foldConcern = (label: string) => oneLine(label.normalize("NFKC")).toLowerCase();
const CONCERN_LABEL_MAX = 80;
/** The concerns a write gives, as stored; empty or null clears them. */
const concernsFor = Effect.fn("AvalonDeals.concernsFor")(function* (
  items: ReadonlyArray<string> | null,
) {
  if (items === null || items.length === 0) return null;
  const seen = new Set<string>();
  const stored: Array<string> = [];
  for (const item of items) {
    const concern = concernOf(item);
    if (concern.label === "" || concern.label.length > CONCERN_LABEL_MAX)
      return yield* invalid(
        `A concern is a short label of at most ${CONCERN_LABEL_MAX} characters.`,
      );
    const folded = foldConcern(concern.label);
    if (seen.has(folded)) return yield* invalid(`${concern.label} is given twice.`);
    seen.add(folded);
    stored.push(concern.heard === undefined ? concern.label : `${concern.label}: ${concern.heard}`);
  }
  return stored;
});

/** A concerns change's labels before and after, one a line, kept on its history line. */
const concernNames = (row: RecordRow, after: ReadonlyArray<string> | null) => {
  const labels = (items: ReadonlyArray<string>) =>
    items.length === 0 ? null : items.map((item) => concernOf(item).label).join("\n");
  return {
    from: labels(fieldList(parseFields(row.fieldsJson), "concerns")),
    to: labels(after ?? []),
  };
};

const liveStage = (stages: ReadonlyArray<AvalonDealStage>, id: string) => {
  if (stages.some((stage) => stage.id === id.trim())) return Effect.succeed(id.trim());
  const matches = stages.filter((stage) => typedName(stage.name) === typedName(id));
  return matches.length === 1
    ? Effect.succeed(matches[0]!.id)
    : Effect.fail(unknownStage(id, stages));
};

const expectedAt = Effect.fn("AvalonDeals.expectedAt")(function* (
  orgId: AvalonOrgId,
  day: string | null | undefined,
) {
  if (day === undefined) return {};
  if (day === null) return { dueAt: null, dueAllDay: false };
  return { dueAt: endOfDay(day, yield* ownerZone(orgId)), dueAllDay: true };
});

const stepDue = Effect.fn("AvalonDeals.stepDue")(function* (
  orgId: AvalonOrgId,
  step: AvalonDealStepInput,
) {
  return {
    dueAt: step.dueAt === undefined ? null : yield* dueMillis(orgId, step.dueAt, step.dueAllDay),
    dueAllDay: step.dueAt !== undefined && step.dueAllDay === true,
  };
});

/** A follow-up of ours on the deal's client, linked to the deal, in the caller's transaction. */
const addStep = Effect.fn("AvalonDeals.addStep")(function* (
  actor: DealActor,
  deal: RecordRow,
  step: AvalonDealStepInput,
  originKey: string,
  holder: AvalonWorkPrincipal = actor.person === null ? ownerOf(deal) : me(actor.person),
) {
  const records = yield* AvalonRecords;
  return yield* records.create(actor.orgId, actor.writer, {
    originKey,
    requestHash: requestHashOf({ clientRequestId: originKey, ...step }),
    title: step.title,
    owner: holder,
    category: "task",
    side: "ours",
    partyId: deal.partyId,
    ...(yield* stepDue(actor.orgId, step)),
    links: [{ kind: "record", target: deal.recordId, relation: "relates" }],
  });
});

/** What a new deal is, from its caller: refs already resolved to rows here. */
export type DealDraft = {
  readonly partyKey: string;
  readonly title: string;
  readonly stage?: string | undefined;
  readonly value?: AvalonMoney | undefined;
  readonly dueAt?: number | null | undefined;
  readonly dueAllDay?: boolean | undefined;
  readonly source?: string | undefined;
  readonly owner?: AvalonWorkPrincipal | undefined;
  readonly sensitive?: boolean | undefined;
  readonly notes?: string | undefined;
  readonly quoteKey?: string | undefined;
  readonly next?: AvalonDealStepInput | undefined;
  readonly concerns?: ReadonlyArray<string> | undefined;
  readonly originKey: string;
  readonly requestHash?: string | undefined;
};

/**
 * Makes a deal, and its first next step when given, in one transaction. A retry makes one. The
 * step written with the deal is its keeper's, whoever wrote it; `notices` tells them it is theirs.
 */
export const createAs = Effect.fn("AvalonDeals.create")(function* (
  actor: DealActor,
  draft: DealDraft,
) {
  const records = yield* AvalonRecords;
  const party = yield* partyFor(actor, draft.partyKey);
  const owner = draft.owner ?? (actor.person === null ? null : me(actor.person));
  if (owner === null) return yield* invalid("Say who looks after the deal.");
  for (const personId of actor.members)
    if (!samePrincipal(owner, me(personId))) return yield* NOT_YOURS_TO_GIVE;
  if (draft.sensitive !== undefined && actor.members.length > 0) return yield* OWNERS_LABEL;
  const { stages } = yield* stagesOf(actor.orgId);
  const stage = yield* liveStage(stages, draft.stage ?? stages[0]?.id ?? DEFAULT_STAGES[0]!.id);
  const quote =
    draft.quoteKey === undefined
      ? undefined
      : yield* quoteFor(actor, draft.quoteKey, party.recordId);
  const source = draft.source ?? fieldText(parseFields(party.fieldsJson), "source") ?? undefined;
  const concerns = draft.concerns === undefined ? null : yield* concernsFor(draft.concerns);
  const fields: Record<string, FieldValue> = {
    stage,
    ...(draft.value === undefined ? {} : { value: draft.value }),
    ...(source === undefined ? {} : { source }),
    ...(concerns === null ? {} : { concerns }),
  };
  const { row, created } = yield* records.create(actor.orgId, actor.writer, {
    list: "deals",
    originKey: draft.originKey,
    ...(draft.requestHash === undefined ? {} : { requestHash: draft.requestHash }),
    title: draft.title,
    owner,
    partyId: party.recordId,
    ...(draft.dueAt === undefined || draft.dueAt === null
      ? {}
      : { dueAt: draft.dueAt, dueAllDay: draft.dueAllDay === true }),
    ...(draft.notes === undefined ? {} : { notes: draft.notes }),
    ...(draft.sensitive === undefined ? {} : { sensitive: draft.sensitive }),
    fields,
    ...(quote === undefined
      ? {}
      : {
          links: [
            { kind: "record", target: quote.recordId, relation: "relates", label: quote.key },
          ],
        }),
  });
  // Decided on the stored row, so the one rule is a hand-over's; a refusal rolls the write back.
  yield* seesItAfter(actor.orgId, row, owner, "the new deal");
  const step =
    draft.next === undefined
      ? undefined
      : yield* addStep(actor, row, draft.next, `${draft.originKey}-next`, owner);
  return {
    row,
    created,
    notices: step?.created === true ? movedNotices(undefined, step.row) : [],
  };
});

/** The change a caller asks for, refs resolved; `undefined` leaves a field as it is. */
export type DealChange = {
  readonly title?: string | undefined;
  readonly notes?: string | undefined;
  readonly value?: AvalonMoney | null | undefined;
  readonly dueAt?: number | null | undefined;
  readonly dueAllDay?: boolean | undefined;
  readonly source?: string | null | undefined;
  readonly owner?: AvalonWorkPrincipal | undefined;
  readonly sensitive?: boolean | undefined;
  readonly quoteKey?: string | null | undefined;
  /** The whole list as it should stand; null or empty clears it. */
  readonly concerns?: ReadonlyArray<string> | null | undefined;
};

/** Changes what a deal says, hands it over or links its quote; never its stage or state. */
export const updateAs = Effect.fn("AvalonDeals.update")(function* (
  actor: DealActor,
  key: string,
  change: DealChange,
  rev?: number,
) {
  const records = yield* AvalonRecords;
  const row = yield* theirDeal(actor, key);
  if (change.sensitive !== undefined && actor.members.length > 0) return yield* OWNERS_LABEL;
  const concerns = change.concerns === undefined ? undefined : yield* concernsFor(change.concerns);
  const fields: Record<string, FieldValue | null> = {
    ...(change.value === undefined ? {} : { value: change.value }),
    ...(change.source === undefined ? {} : { source: change.source }),
    ...(concerns === undefined ? {} : { concerns }),
  };
  const patch: Patch = {
    ...(concerns === undefined ? {} : { names: { concerns: concernNames(row, concerns) } }),
    ...(change.title === undefined ? {} : { title: change.title }),
    ...(change.notes === undefined ? {} : { notes: change.notes }),
    ...(change.dueAt === undefined
      ? {}
      : { dueAt: change.dueAt, dueAllDay: change.dueAt !== null && change.dueAllDay === true }),
    ...(change.owner === undefined ? {} : { owner: change.owner }),
    ...(change.sensitive === undefined ? {} : { sensitive: change.sensitive }),
    ...(Object.keys(fields).length === 0 ? {} : { fields }),
  };
  const steps = change.owner === undefined ? [] : yield* keepersSteps(actor, row, change.owner);
  const after =
    Object.keys(patch).length === 0
      ? row
      : yield* records.update(
          actor.orgId,
          actor.writer,
          row.key,
          patch,
          rev,
          steps.map((step) => ({
            field: AVALON_DEAL_STEP_FIELD,
            from: null,
            to: step.key,
            names: { from: null, to: `${step.key} ${step.title}` },
          })),
        );
  if (change.owner !== undefined) yield* seesItAfter(actor.orgId, after, change.owner);
  if (change.quoteKey !== undefined) yield* relinkQuote(actor, after, change.quoteKey);
  const notices: Array<AssignNotice> = [];
  for (const step of steps) {
    const moved = yield* records.update(actor.orgId, actor.writer, step.key, {
      owner: change.owner!,
    });
    notices.push(...movedNotices(step, moved));
  }
  return { row: after, notices, movedTaskIds: steps.map((step) => step.recordId) };
});

const keepersSteps = Effect.fn("AvalonDeals.keepersSteps")(function* (
  actor: DealActor,
  deal: RecordRow,
  to: AvalonWorkPrincipal,
) {
  if (samePrincipal(to, ownerOf(deal))) return [];
  const { orgId, writer } = actor;
  const byOwner =
    actor.members.length === 0 &&
    writer.actor._tag === "person" &&
    writer.via === "owner" &&
    writer.codingAgentKey === undefined &&
    writer.wakeupId === undefined;
  const turn =
    writer.actor._tag === "agent" && writer.wakeupId !== undefined
      ? { agentId: writer.actor.agentId, wakeupId: writer.wakeupId }
      : undefined;
  const sql = yield* SqlClient.SqlClient;
  const keys = yield* sql<{ key: string }>`SELECT r.key FROM avalon_record_links l
      JOIN avalon_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
    WHERE l.org_id = ${orgId} AND l.kind = 'record' AND l.target = ${deal.recordId}
      AND r.register_id = 'work' AND r.state IN ('open', 'doing', 'waiting') AND r.side = 'ours'
      AND r.sensitive = 0 AND r.owner_kind = ${deal.ownerKind} AND r.owner_id = ${deal.ownerId}
    GROUP BY r.key ORDER BY r.key`.pipe(workFailure);
  const steps: Array<RecordRow> = [];
  for (const { key } of keys) {
    const step = yield* byKey(orgId, key).pipe(workFailure);
    if (
      step !== undefined &&
      (byOwner || (yield* notBouncedBack(orgId, step, to, turn)) === undefined)
    )
      steps.push(step);
  }
  return steps;
});

/** Whoever looks after a deal must see it: owner level, or Clients on and in their Clients. */
const seesItAfter = Effect.fn("AvalonDeals.seesItAfter")(function* (
  orgId: AvalonOrgId,
  deal: RecordRow,
  to: AvalonWorkPrincipal,
  named: string = deal.key,
) {
  if (to._tag !== "person") return;
  if (yield* ownerLevel(orgId, to.personId).pipe(workFailure)) return;
  const sees =
    (yield* placesOf(orgId, to.personId)).clients &&
    (yield* crmVisible(orgId, to.personId, [deal.recordId])).has(deal.recordId);
  if (sees) return;
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${to.personId}`;
  return yield* invalid(
    `${person?.name ?? "They"} can't see ${named}: give it to an owner or someone with Clients on who sees its client.`,
  );
});

const relinkQuote = Effect.fn("AvalonDeals.relinkQuote")(function* (
  actor: DealActor,
  deal: RecordRow,
  quoteKey: string | null,
) {
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  const quote =
    quoteKey === null ? undefined : yield* quoteFor(actor, quoteKey, deal.partyId ?? "");
  const linked = yield* sql<{ target: string; shown: string; at: number }>`SELECT l.target,
      COALESCE(l.label, l.target) AS shown, l.created_at AS at
    FROM avalon_record_links l JOIN avalon_records q ON q.org_id = l.org_id AND q.record_id = l.target
    WHERE l.org_id = ${actor.orgId} AND l.record_id = ${deal.recordId} AND l.kind = 'record'
      AND q.register_id = 'quotes'
    ORDER BY l.created_at, l.target`;
  for (const link of linked)
    if (link.target !== quote?.recordId)
      yield* records.unlink(actor.orgId, actor.writer, deal.recordId, {
        kind: "record",
        shown: link.shown,
        at: link.at,
      });
  if (quote !== undefined && !linked.some((link) => link.target === quote.recordId))
    yield* records.link(actor.orgId, actor.writer, deal.recordId, {
      kind: "record",
      target: quote.recordId,
      relation: "relates",
      label: quote.key,
    });
});

/**
 * Moves a deal: to a live stage while open, to won or lost (lost keeps its one line of reason),
 * or back to open in its last stage. Winning makes its prospect a client in the same step,
 * logged on the client; reopening leaves the client a client. The same move again changes nothing.
 */
export const moveAs = Effect.fn("AvalonDeals.move")(function* (
  actor: DealActor,
  key: string,
  to: AvalonDealMove,
  rev?: number,
) {
  const records = yield* AvalonRecords;
  const row = yield* theirDeal(actor, key);
  const { stages } = yield* stagesOf(actor.orgId);
  const stage = fieldText(parseFields(row.fieldsJson), "stage");
  const update = (patch: Patch) => records.update(actor.orgId, actor.writer, row.key, patch, rev);
  switch (to._tag) {
    case "stage": {
      const next = yield* liveStage(stages, to.stage);
      if (row.state !== "open")
        return yield* invalid(
          `${row.key} is ${row.state === "done" ? "won" : "lost"}. Reopen it to move it.`,
        );
      if (stage === next) return { row, becameClient: false };
      return { row: yield* update(stageMove(stages, stage, next)), becameClient: false };
    }
    case "won": {
      if (row.state === "done") return { row, becameClient: false };
      if (row.state !== "open") return yield* invalid(`${row.key} is lost. Reopen it first.`);
      const won = yield* update({ state: "done" });
      const party = row.partyId === null ? undefined : yield* byId(actor.orgId, row.partyId);
      if (party === undefined || party.category !== "prospect")
        return { row: won, becameClient: false };
      yield* records.update(actor.orgId, actor.writer, party.key, { category: "client" });
      return { row: won, becameClient: true };
    }
    case "lost": {
      const reason = to.reason.trim();
      if (reason === "") return yield* invalid("Say in a line why it was lost.");
      if (
        row.state === "dropped" &&
        fieldText(parseFields(row.fieldsJson), "lostReason") === reason
      )
        return { row, becameClient: false };
      if (row.state !== "open") return yield* invalid(`${row.key} is won. Reopen it first.`);
      return {
        row: yield* update({ state: "dropped", fields: { lostReason: reason } }),
        becameClient: false,
      };
    }
    case "reopen": {
      if (row.state === "open") return { row, becameClient: false };
      const back =
        stage !== null && stages.some((one) => one.id === stage)
          ? stage
          : (stages[0]?.id ?? DEFAULT_STAGES[0]!.id);
      return {
        row: yield* update({
          state: "open",
          fields: { stage: back, ...(row.state === "dropped" ? { lostReason: null } : {}) },
          names: stageMove(stages, stage, back).names,
        }),
        becameClient: false,
      };
    }
  }
});

/** A follow-up on a deal, by whoever may change it. A retry makes one. */
export const stepAs = Effect.fn("AvalonDeals.step")(function* (
  actor: DealActor,
  key: string,
  step: AvalonDealStepInput,
  originKey: string,
) {
  const row = yield* theirDeal(actor, key);
  yield* addStep(actor, row, step, originKey);
  return row;
});

// Reads.

export const dealState = (state: RecordRow["state"]) =>
  state === "done" ? ("won" as const) : state === "dropped" ? ("lost" as const) : ("open" as const);

const NOTHING_CAN: AvalonDealCan = { edit: false, move: false, give: false, mark: false };
const ALL_CAN: AvalonDealCan = { edit: true, move: true, give: true, mark: true };
/** What this viewer may do to a deal: the one rule Deals and spaces both answer with. */
export const canFor = (
  viewer: AvalonViewer,
  row: Pick<RecordRow, "ownerKind" | "ownerId">,
): AvalonDealCan => {
  if (viewer._tag === "ownerLevel") return ALL_CAN;
  return viewer.people.every((personId) => looksAfter(row, personId))
    ? { edit: true, move: true, give: true, mark: false }
    : NOTHING_CAN;
};

/**
 * Open follow-ups linked to these deals that this viewer reads in Clients (`crmSeenBy`), soonest
 * first, the deal's own steps before its promises at the head (its `next`), and the deals that
 * have such a step this viewer doesn't read (`hidden`): only that.
 */
const stepsFor = Effect.fn("AvalonDeals.steps")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  dealIds: ReadonlyArray<string>,
  now: number,
) {
  const out = new Map<string, Array<AvalonDealNext>>();
  const hidden = new Set<string>();
  if (dealIds.length === 0) return { steps: out, hidden };
  const promises = new Set<string>();
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    dealId: string;
    key: string;
    title: string;
    dueAt: number | null;
    dueAllDay: number;
    seen: number;
    promise: number;
  }>`SELECT l.target AS "dealId", r.key, r.title, r.due_at AS "dueAt",
      r.due_all_day AS "dueAllDay", CASE WHEN ${crmSeenBy(sql, viewer)} THEN 1 ELSE 0 END AS seen,
      COALESCE(r.category = 'obligation', 0) AS promise
    FROM avalon_record_links l JOIN avalon_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
    WHERE l.org_id = ${orgId} AND l.kind = 'record' AND l.target IN ${sql.in([...dealIds])}
      AND r.register_id = 'work' AND r.state NOT IN ('done', 'dropped') AND r.side = 'ours'
    ORDER BY r.due_at IS NULL, r.due_at, r.created_at, r.key`;
  for (const row of rows) {
    if (row.seen !== 1) {
      hidden.add(row.dealId);
      continue;
    }
    const steps = out.get(row.dealId) ?? [];
    if (steps.some((step) => step.key === row.key)) continue;
    const step: AvalonDealNext = {
      key: row.key,
      title: row.title as AvalonDealNext["title"],
      dueAt: row.dueAt === null ? null : iso(row.dueAt),
      dueAllDay: row.dueAllDay === 1,
      late: row.dueAt !== null && row.dueAt < now,
    };
    steps.push(step);
    if (row.promise === 1) promises.add(row.key);
    out.set(row.dealId, steps);
  }
  for (const steps of out.values()) {
    const own = steps.findIndex((step) => !promises.has(step.key));
    if (own > 0) steps.unshift(...steps.splice(own, 1));
  }
  return { steps: out, hidden };
});

/** The newest linked quote of each deal that this viewer may see. */
const quotesFor = Effect.fn("AvalonDeals.quotes")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  dealIds: ReadonlyArray<string>,
) {
  const out = new Map<string, AvalonDealQuote>();
  if (dealIds.length === 0) return out;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    dealId: string;
    recordId: string;
    key: string;
    title: string;
    state: string;
  }>`SELECT l.record_id AS "dealId", r.record_id AS "recordId", r.key, r.title, r.state
    FROM avalon_record_links l JOIN avalon_records r ON r.org_id = l.org_id AND r.record_id = l.target
    WHERE l.org_id = ${orgId} AND l.kind = 'record' AND l.record_id IN ${sql.in([...dealIds])}
      AND r.register_id = 'quotes' AND ${crmSeenBy(sql, viewer)}
    ORDER BY l.created_at DESC, r.key`;
  for (const row of rows)
    if (!out.has(row.dealId))
      out.set(row.dealId, {
        recordId: AvalonRecordId.make(row.recordId),
        key: row.key,
        title: row.title as AvalonDealQuote["title"],
        accepted: row.state === "done",
      });
  return out;
});

/** The deal's client's quotes this viewer may see, newest first: what Edit offers to link. */
const quoteChoices = Effect.fn("AvalonDeals.quoteChoices")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  deal: RecordRow,
) {
  if (deal.partyId === null) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; key: string; title: string; state: string }>`SELECT
      r.record_id AS "recordId", r.key, r.title, r.state FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.register_id = 'quotes' AND r.party_id = ${deal.partyId}
      AND ${crmSeenBy(sql, viewer)}
    ORDER BY r.created_at DESC, r.key`;
  return rows.map((row): AvalonDealQuote => ({
    recordId: AvalonRecordId.make(row.recordId),
    key: row.key,
    title: row.title as AvalonDealQuote["title"],
    accepted: row.state === "done",
  }));
});

/** Quotes are Money's: the owner level, and members whose Money place it is, read them. */
const readsQuotes = Effect.fn("AvalonDeals.readsQuotes")(function* (
  orgId: AvalonOrgId,
  actor: DealActor,
) {
  for (const personId of actor.members)
    if (!(yield* placesOf(orgId, personId).pipe(workFailure)).money) return false;
  return true;
});

const dealOf = (
  row: RecordRow,
  viewer: AvalonViewer,
  steps: ReadonlyArray<AvalonDealNext> | undefined,
  nextHidden: boolean,
  quote: AvalonDealQuote | undefined,
  campaigns: ReadonlyMap<string, AvalonRecordRef>,
  seen: DealValuesSeen,
): AvalonDealRow => {
  const fields = parseFields(row.fieldsJson);
  const value = dealValueSeen(seen, row) ? fields.value : undefined;
  const source = fieldText(fields, "source");
  const lostReason = fieldText(fields, "lostReason");
  const concerns = fieldList(fields, "concerns").map(concernOf);
  return {
    recordId: AvalonRecordId.make(row.recordId),
    key: row.key,
    title: row.title as AvalonDealRow["title"],
    state: dealState(row.state),
    stage: fieldText(fields, "stage"),
    ...(value !== undefined && isMoney(value) ? { value } : {}),
    expectedAt: row.dueAt === null ? null : iso(row.dueAt),
    expectedAllDay: row.dueAllDay === 1,
    party: {
      recordId: AvalonRecordId.make(row.partyId ?? ""),
      key: row.partyKey ?? "",
      title: (row.partyTitle ?? "") as AvalonDealRow["party"]["title"],
      ...(row.partyCategory === "prospect" ? { prospect: true as const } : {}),
    },
    owner: ownerOf(row),
    ...(source === null ? {} : { source: sourceShown(source, campaigns).source! }),
    ...(lostReason === null || row.state !== "dropped"
      ? {}
      : { lostReason: lostReason as AvalonDealRow["title"] }),
    sensitive: row.sensitive === 1 || row.inheritedSensitive === 1,
    next: steps?.[0] ?? null,
    ...(steps === undefined && nextHidden ? { nextHidden: true } : {}),
    ...(quote === undefined ? {} : { quote }),
    ...(concerns.length === 0 ? {} : { concerns }),
    can: canFor(viewer, row),
    rev: row.rev,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    closedAt: row.closedAt === null ? null : iso(row.closedAt),
  };
};

/** These rows as deals for this viewer, with their next steps and quotes. */
const dealsOut = Effect.fn("AvalonDeals.out")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  rows: ReadonlyArray<RecordRow>,
) {
  const now = yield* Clock.currentTimeMillis;
  const ids = rows.map((row) => row.recordId);
  const { steps, hidden } = yield* stepsFor(orgId, viewer, ids, now);
  const quotes = yield* quotesFor(orgId, viewer, ids);
  const campaigns = yield* campaignsNamed(
    orgId,
    rows.map((row) => fieldText(parseFields(row.fieldsJson), "source")),
    viewer,
  );
  const seen = yield* dealValuesSeen(orgId, viewer);
  return rows.map((row) =>
    dealOf(
      row,
      viewer,
      steps.get(row.recordId),
      hidden.has(row.recordId),
      quotes.get(row.recordId),
      campaigns,
      seen,
    ),
  );
});

/**
 * These rows' deals as their pages show this viewer, by key, each with its stage's name: what an
 * agent reads of a deal, by the screen's own function and reader.
 */
export const asShown = Effect.fn("AvalonDeals.asShown")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  rows: ReadonlyArray<RecordRow>,
) {
  const deals = rows.filter((row) => row.registerId === "deals");
  if (deals.length === 0) return new Map<string, AvalonDealRow & { readonly stageName: string }>();
  const { stages } = yield* stagesOf(orgId).pipe(workFailure);
  const shown = yield* dealsOut(orgId, viewer, deals).pipe(workFailure);
  return new Map(
    shown.map((deal) => [
      deal.key,
      {
        ...deal,
        stageName: stages.find((stage) => stage.id === deal.stage)?.name ?? deal.stage ?? "",
      },
    ]),
  );
});

const AVALON_DEAL_CONCERNS_CAP = 50;
const decodeConcerns = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.String)),
);
/**
 * The concerns raised on the deals `where` selects, by folded label: how many deals raised each
 * and how many of those are open, won and lost, most deals first. Every deal counts once a label.
 */
const concernCounts = Effect.fn("AvalonDeals.concerns")(function* (
  where: ReadonlyArray<Statement.Fragment>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ state: string; concerns: string }>`SELECT r.state,
      json_extract(r.fields_json, '$.concerns') AS concerns FROM avalon_records r
    WHERE ${sql.and([...where, sql`json_type(r.fields_json, '$.concerns') = 'array'`])}
    ORDER BY r.created_at, r.key`;
  const counts = new Map<
    string,
    { label: string; deals: number; open: number; won: number; lost: number }
  >();
  for (const row of rows) {
    const labels = new Map<string, string>();
    for (const item of Option.getOrElse(decodeConcerns(row.concerns), () => [])) {
      const { label } = concernOf(item);
      if (label !== "" && !labels.has(foldConcern(label))) labels.set(foldConcern(label), label);
    }
    for (const [folded, label] of labels) {
      const count = counts.get(folded) ?? { label, deals: 0, open: 0, won: 0, lost: 0 };
      count.deals += 1;
      if (row.state === "done") count.won += 1;
      else if (row.state === "dropped") count.lost += 1;
      else count.open += 1;
      counts.set(folded, count);
    }
  }
  const all = [...counts.values()].toSorted(
    (a, b) => b.deals - a.deals || a.label.localeCompare(b.label),
  ) satisfies ReadonlyArray<AvalonDealConcernCount>;
  return {
    concerns: all.slice(0, AVALON_DEAL_CONCERNS_CAP),
    more: all.length > AVALON_DEAL_CONCERNS_CAP,
  };
});

const encodeIdList = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const encodeIds = (ids: ReadonlyArray<string>) => encodeIdList(ids).pipe(Effect.orDie);
/** The deals `where` selects that raised this concern, by folded label as `concernCounts` counts. */
const raisedIn = Effect.fn("AvalonDeals.raisedIn")(function* (
  where: ReadonlyArray<Statement.Fragment>,
  label: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const folded = foldConcern(label);
  const rows = yield* sql<{ recordId: string; concerns: string }>`SELECT r.record_id AS "recordId",
      json_extract(r.fields_json, '$.concerns') AS concerns FROM avalon_records r
    WHERE ${sql.and([...where, sql`json_type(r.fields_json, '$.concerns') = 'array'`])}
    ORDER BY r.created_at, r.key`;
  return rows.flatMap((row) =>
    Option.getOrElse(decodeConcerns(row.concerns), () => []).some(
      (item) => foldConcern(concernOf(item).label) === folded,
    )
      ? [row.recordId]
      : [],
  );
});

/** What `viewer` sees of the company's deals, in one fragment list for the reads below. */
const pipelineWhere = (sql: SqlClient.SqlClient, orgId: AvalonOrgId, viewer: AvalonViewer) => [
  sql`r.org_id = ${orgId}`,
  sql`r.register_id = 'deals'`,
  crmSeenBy(sql, viewer),
];
type Summed = {
  readonly currency: string | null;
  readonly minor: number | null;
  readonly count: number;
};
/** Rows' counts added, and their values per currency, in currency order. */
const totalsOf = (rows: ReadonlyArray<Summed>) => {
  const values = new Map<string, number>();
  for (const row of rows)
    if (row.currency !== null && row.minor !== null)
      values.set(row.currency, (values.get(row.currency) ?? 0) + row.minor);
  return {
    count: rows.reduce((sum, row) => sum + row.count, 0),
    values: [...values]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([currency, minor]) => ({ minor, currency })),
  };
};

const openPipelineRows = Effect.fn("AvalonDeals.openPipelineRows")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  narrowed: ReadonlyArray<Statement.Fragment> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const where = [...pipelineWhere(sql, orgId, viewer), ...narrowed];
  const seen = yield* dealValuesSeen(orgId, viewer);
  return yield* sql<Summed & { stage: string | null }>`SELECT
      json_extract(r.fields_json, '$.stage') AS stage,
      ${valueSql(sql, seen, "currency")} AS currency,
      SUM(${valueSql(sql, seen, "minor")}) AS minor, COUNT(*) AS count
    FROM avalon_records r WHERE ${sql.and([...where, sql`r.state = 'open'`])}
    GROUP BY stage, ${valueSql(sql, seen, "currency")}
    ORDER BY stage, ${valueSql(sql, seen, "currency")}`;
});

export const openPipelineValue = Effect.fn("AvalonDeals.openPipelineValue")(function* (
  orgId: AvalonOrgId,
) {
  return totalsOf(yield* openPipelineRows(orgId, AVALON_OWNER_LEVEL)).values;
});

/**
 * The pipeline as `viewer` sees it, counted here: open deals by stage, in the company's order,
 * and won and lost, each per currency; a deal with no value counts only in its count.
 */
export const pipelineTotals = Effect.fn("AvalonDeals.pipelineTotals")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  narrowed: ReadonlyArray<Statement.Fragment> = [],
) {
  const sql = yield* SqlClient.SqlClient;
  const where = [...pipelineWhere(sql, orgId, viewer), ...narrowed];
  const open = yield* openPipelineRows(orgId, viewer, narrowed);
  const seen = yield* dealValuesSeen(orgId, viewer);
  const closed = yield* sql<Summed & { state: string }>`SELECT r.state,
      ${valueSql(sql, seen, "currency")} AS currency,
      SUM(${valueSql(sql, seen, "minor")}) AS minor, COUNT(*) AS count
    FROM avalon_records r WHERE ${sql.and([...where, sql`r.state IN ('done', 'dropped')`])}
    GROUP BY r.state, ${valueSql(sql, seen, "currency")}
    ORDER BY r.state, ${valueSql(sql, seen, "currency")}`;
  const { stages } = yield* stagesOf(orgId);
  const known = new Set(stages.map((stage) => stage.id));
  const byStage = [
    ...stages.map((stage) => ({ id: stage.id as string | null, name: stage.name as string })),
    // An open deal whose stage was removed without a move still counts, under its own id.
    ...[...new Set(open.map((row) => row.stage))]
      .filter((id) => id === null || !known.has(id))
      .map((id) => ({ id, name: id ?? "No stage" })),
  ].map((stage) => ({
    name: stage.name,
    ...totalsOf(open.filter((row) => row.stage === stage.id)),
  }));
  return {
    stages: byStage,
    open: totalsOf(open),
    won: totalsOf(closed.filter((row) => row.state === "done")),
    lost: totalsOf(closed.filter((row) => row.state === "dropped")),
  };
});

const PIPELINE_MINE_CAP = 50;
/** Open deals `person` looks after, as `viewer` sees them, soonest expected first, past the cap counted. */
export const pipelineMine = Effect.fn("AvalonDeals.pipelineMine")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  person: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const where = [
    ...pipelineWhere(sql, orgId, viewer),
    sql`r.state = 'open'`,
    sql`r.owner_kind = 'person' AND r.owner_id = ${person}`,
  ];
  const rows = yield* sql<RecordRow>`${selectRecords(sql)} WHERE ${sql.and(where)}
    ORDER BY r.due_at IS NULL, r.due_at, r.created_at, r.key LIMIT ${PIPELINE_MINE_CAP + 1}`;
  const shown = rows.slice(0, PIPELINE_MINE_CAP);
  const deals = yield* asShown(orgId, viewer, shown);
  return {
    deals: shown.flatMap((row) => {
      const deal = deals.get(row.key);
      return deal === undefined ? [] : [deal];
    }),
    more: rows.length > PIPELINE_MINE_CAP,
  };
});

/** `concernCounts` over every deal `viewer` sees, whatever its state: the 50 most heard, and whether there are more. */
export const pipelineConcerns = Effect.fn("AvalonDeals.pipelineConcerns")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* concernCounts(pipelineWhere(sql, orgId, viewer));
});

// Numbers: every figure counted here, in SQL, over the deals the viewer sees (`crmSeenBy`).

const WIN_RATE_DAYS = 90;
/** Each of the week's lists shows its latest; its count says how many more there are. */
const WEEK_ROWS_SHOWN = 50;

/** The calendar day `count` days after `day`. */
const dayAfter = (day: string, count: number) =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days: count }));

/** The company's today, its week from Monday and its month and the one before, as instants in `zone`. */
const dealCalendar = (now: number, zone: string) => {
  const today = dayIn(now, zone);
  const weekDay = DateTime.toParts(DateTime.makeZonedUnsafe(now, { timeZone: zone })).weekDay;
  const weekStart = dayAfter(today, -((weekDay + 6) % 7));
  const month = monthOf(today);
  const lastMonth = shiftMonth(month, -1);
  return {
    today,
    weekStart,
    month,
    lastMonth,
    todayAt: startOfDay(today, zone),
    weekAt: startOfDay(weekStart, zone),
    monthAt: startOfDay(`${month}-01`, zone),
    lastMonthAt: startOfDay(`${lastMonth}-01`, zone),
  };
};

const byOwner = (sql: SqlClient.SqlClient, owner: AvalonWorkPrincipal) =>
  sql`r.owner_kind = ${owner._tag} AND r.owner_id = ${owner._tag === "person" ? owner.personId : owner.agentId}`;
const closedIn = (sql: SqlClient.SqlClient, state: "done" | "dropped", from: number, to: number) =>
  sql`r.state = ${state} AND r.closed_at >= ${from} AND r.closed_at < ${to}`;

type OwnedSum = Summed & { readonly kind: string | null; readonly id: string | null };
/** Deals' values per currency and owner, for `where`. */
const sumsOf = Effect.fnUntraced(function* (
  where: ReadonlyArray<Statement.Fragment>,
  seen: DealValuesSeen,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<OwnedSum>`SELECT r.owner_kind AS kind, r.owner_id AS id,
      ${valueSql(sql, seen, "currency")} AS currency,
      SUM(${valueSql(sql, seen, "minor")}) AS minor, COUNT(*) AS count
    FROM avalon_records r WHERE ${sql.and([...where])}
    GROUP BY r.owner_kind, r.owner_id, ${valueSql(sql, seen, "currency")}
    ORDER BY r.owner_kind, r.owner_id, ${valueSql(sql, seen, "currency")}`;
});

/**
 * Open deals in `where` whose next step's day is behind `todayAt`: an open follow-up of ours linked
 * to the deal, that the viewer reads, due before today began. Each deal counts once.
 */
const lateOf = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  where: ReadonlyArray<Statement.Fragment>,
  viewer: AvalonViewer,
  todayAt: number,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    kind: string | null;
    id: string | null;
    count: number;
  }>`SELECT r.owner_kind AS kind,
      r.owner_id AS id, COUNT(*) AS count FROM avalon_records r
    WHERE ${sql.and([...where, sql`r.state = 'open'`])} AND r.record_id IN (
      SELECT l.target FROM avalon_record_links l
        JOIN avalon_records r ON r.org_id = l.org_id AND r.record_id = l.record_id
      WHERE l.org_id = ${orgId} AND l.kind = 'record'
        AND r.register_id = 'work' AND r.state NOT IN ('done', 'dropped') AND r.side = 'ours'
        AND r.due_at < ${todayAt} AND ${crmSeenBy(sql, viewer)})
    GROUP BY r.owner_kind, r.owner_id ORDER BY r.owner_kind, r.owner_id`;
});

/**
 * What changed among the deals `where` selects in [from, to): won, lost, new, and moved between
 * stages (a deal moved twice counts once, from its first stage to its last). Each list holds the
 * latest `WEEK_ROWS_SHOWN`, read no further; `counts` has them all.
 */
const week = Effect.fn("AvalonDeals.week")(function* (
  orgId: AvalonOrgId,
  where: ReadonlyArray<Statement.Fragment>,
  from: number,
  to: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const { stages } = yield* stagesOf(orgId);
  const rowsOf = (extra: Statement.Fragment, order: Statement.Fragment) =>
    sql<RecordRow>`${selectRecords(sql)} WHERE ${sql.and([...where, extra])} ORDER BY ${order}
      LIMIT ${WEEK_ROWS_SHOWN}`;
  const countOf = Effect.fnUntraced(function* (extra: Statement.Fragment) {
    const [{ n } = { n: 0 }] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n
      FROM avalon_records r WHERE ${sql.and([...where, extra])}`;
    return n;
  });
  const wonIn = closedIn(sql, "done", from, to);
  const lostIn = closedIn(sql, "dropped", from, to);
  const addedIn = sql`r.created_at >= ${from} AND r.created_at < ${to}`;
  const won = yield* rowsOf(wonIn, sql`r.closed_at DESC, r.key`);
  const lost = yield* rowsOf(lostIn, sql`r.closed_at DESC, r.key`);
  const added = yield* rowsOf(addedIn, sql`r.created_at DESC, r.key`);
  const changes = yield* sql<{ recordId: string; fieldsJson: string }>`SELECT
      ch.record_id AS "recordId", ch.fields_json AS "fieldsJson"
    FROM avalon_record_changes ch JOIN avalon_records r ON r.org_id = ch.org_id AND r.record_id = ch.record_id
    WHERE ${sql.and([...where])} AND ch.kind = 'updated' AND ch.at >= ${from} AND ch.at < ${to}
      AND EXISTS (SELECT 1 FROM json_each(ch.fields_json) f
        WHERE json_extract(f.value, '$.field') = 'stage'
          AND json_extract(f.value, '$.from') IS NOT NULL AND json_extract(f.value, '$.to') IS NOT NULL)
    ORDER BY ch.seq`;
  const moves = new Map<string, { from: string; to: string }>();
  for (const change of changes)
    for (const field of parseChanges(change.fieldsJson)) {
      if (field.field !== "stage" || field.from === null || field.to === null) continue;
      const line = stageLine(stages, field);
      const was = moves.get(change.recordId);
      moves.set(change.recordId, { from: was?.from ?? line.from ?? "", to: line.to ?? "" });
    }
  const movedIn = sql`r.record_id IN (SELECT value FROM json_each(${yield* encodeIds([...moves.keys()])}))`;
  const movedRows = moves.size === 0 ? [] : yield* rowsOf(movedIn, sql`r.updated_at DESC, r.key`);
  const row = (one: RecordRow): AvalonDealWeekRow => {
    const value = parseFields(one.fieldsJson).value;
    const move = moves.get(one.recordId);
    return {
      key: one.key as AvalonDealWeekRow["key"],
      title: one.title as AvalonDealWeekRow["title"],
      party: (one.partyTitle ?? "") as AvalonDealWeekRow["party"],
      owner: ownerOf(one),
      ...(value !== undefined && isMoney(value) ? { value } : {}),
      ...(move === undefined ? {} : move),
    };
  };
  return {
    won: won.map(row),
    lost: lost.map(row),
    new: added.map(row),
    moved: movedRows.map(row),
    counts: {
      won: yield* countOf(wonIn),
      lost: yield* countOf(lostIn),
      new: yield* countOf(addedIn),
      moved: moves.size === 0 ? 0 : yield* countOf(movedIn),
    },
  };
});

/** Each source by what it reads as, a campaign by its name: two that read the same are one row. */
const sourcesShown = (
  rows: ReadonlyArray<{ source: string | null; count: number }>,
  campaigns: ReadonlyMap<string, AvalonRecordRef>,
) => {
  const out: Array<{ source: string | null; count: number }> = [];
  for (const row of rows) {
    const source =
      row.source?.startsWith(AVALON_CAMPAIGN_SOURCE) === true
        ? (campaigns.get(row.source.slice(AVALON_CAMPAIGN_SOURCE.length))?.title ??
          "A campaign that was removed")
        : row.source;
    const same = out.find((one) => one.source === source);
    if (same === undefined) out.push({ source, count: row.count });
    else same.count += row.count;
  }
  return out.toSorted((a, b) => b.count - a.count);
};

const ownerKey = (kind: string, id: string) => `${kind}\0${id}`;

/**
 * The Deals tab's figures for `viewer`, or undefined when it sees no deal at all. The owner level
 * gets every figure; a single member their own row and week with the team's open and won this
 * month (all they see); several people together, only what each of them may: no one's own row.
 * With `narrowTo`, every figure counts only the deals they look after, and sources are left out.
 */
export const summary = Effect.fn("AvalonDeals.summary")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  narrowTo?: AvalonWorkPrincipal,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const zone = yield* ownerZone(orgId);
  const days = dealCalendar(now, zone);
  const narrowed = narrowTo === undefined ? [] : [byOwner(sql, narrowTo)];
  const where = [...pipelineWhere(sql, orgId, viewer), ...narrowed];
  const [{ any } = { any: 0 }] = yield* sql<{ any: number }>`SELECT COUNT(*) AS any FROM
    (SELECT 1 FROM avalon_records r WHERE ${sql.and(where)} LIMIT 1)`;
  if (any === 0) return undefined;
  const totals = yield* pipelineTotals(orgId, viewer, narrowed);
  const seen = yield* dealValuesSeen(orgId, viewer);
  const owner = viewer._tag === "ownerLevel";
  const one = viewer._tag === "people" && viewer.people.length === 1 ? viewer.people[0] : undefined;
  const nextMonthAt = startOfDay(`${shiftMonth(days.month, 1)}-01`, zone);
  const wonThisMonth = yield* sumsOf(
    [...where, closedIn(sql, "done", days.monthAt, nextMonthAt)],
    seen,
  );
  const openSums = yield* sumsOf([...where, sql`r.state = 'open'`], seen);
  const late = yield* lateOf(orgId, where, viewer, days.todayAt);
  const lostThisMonth = yield* sumsOf(
    [...where, closedIn(sql, "dropped", days.monthAt, nextMonthAt)],
    seen,
  );
  // A person whose only deal was lost this month keeps their row, at zero.
  const people = new Map<string, { kind: string; id: string }>();
  for (const row of [...openSums, ...wonThisMonth, ...lostThisMonth, ...late])
    if (row.kind !== null && row.id !== null)
      people.set(ownerKey(row.kind, row.id), { kind: row.kind, id: row.id });
  // A member's own row and week, unless the page is narrowed to someone else.
  const own =
    one !== undefined &&
    (narrowTo === undefined || (narrowTo._tag === "person" && narrowTo.personId === one));
  if (own && one !== undefined) people.set(ownerKey("person", one), { kind: "person", id: one });
  const personRows = [...people.values()]
    .filter((who) => owner || (who.kind === "person" && who.id === one))
    .toSorted((a, b) => ownerKey(a.kind, a.id).localeCompare(ownerKey(b.kind, b.id)))
    .map((who): AvalonDealPersonNumbers => {
      const mine = (rows: ReadonlyArray<OwnedSum>) =>
        totalsOf(rows.filter((row) => row.kind === who.kind && row.id === who.id));
      return {
        owner: principal(who.kind, who.id) ?? {
          _tag: "agent",
          agentId: AvalonAgentId.make(who.id),
        },
        open: mine(openSums),
        wonThisMonth: mine(wonThisMonth),
        late: late.find((row) => row.kind === who.kind && row.id === who.id)?.count ?? 0,
      };
    })
    .toSorted((a, b) => b.open.count - a.open.count);
  const base = {
    month: days.month,
    lastMonth: days.lastMonth,
    weekStart: days.weekStart as AvalonDealNumbers["weekStart"],
    open: totals.open,
    stages: totals.stages,
    wonThisMonth: totalsOf(wonThisMonth),
    people: personRows,
  };
  if (!owner)
    return {
      ...base,
      ...(!own || one === undefined
        ? {}
        : {
            week: yield* week(
              orgId,
              [...where, byOwner(sql, { _tag: "person", personId: one })],
              days.weekAt,
              now + 1,
            ),
          }),
    } satisfies AvalonDealNumbers;
  const decided = yield* sql<{ state: string; count: number }>`SELECT r.state, COUNT(*) AS count
    FROM avalon_records r WHERE ${sql.and([...where, sql`r.state IN ('done', 'dropped')`, sql`r.closed_at >= ${now - WIN_RATE_DAYS * DAY_MS}`])}
    GROUP BY r.state ORDER BY r.state`;
  const sources =
    narrowTo !== undefined
      ? []
      : yield* sql<{ source: string | null; count: number }>`SELECT
      json_extract(r.fields_json, '$.source') AS source, COUNT(*) AS count
    FROM avalon_records r WHERE r.org_id = ${orgId} AND r.register_id = 'clients'
      AND r.created_at >= ${days.monthAt} AND r.created_at < ${nextMonthAt}
      AND ${crmSeenBy(sql, viewer)} AND (r.category = 'prospect' OR EXISTS (SELECT 1 FROM avalon_records d
        WHERE d.org_id = r.org_id AND d.register_id = 'deals' AND d.party_id = r.record_id))
    GROUP BY json_extract(r.fields_json, '$.source')
    ORDER BY COUNT(*) DESC, source`;
  const count = (state: string) => decided.find((row) => row.state === state)?.count ?? 0;
  const campaigns = yield* campaignsNamed(
    orgId,
    sources.map((row) => row.source),
    viewer,
  );
  return {
    ...base,
    wonLastMonth: totalsOf(
      yield* sumsOf([...where, closedIn(sql, "done", days.lastMonthAt, days.monthAt)], seen),
    ),
    lostThisMonth: totalsOf(lostThisMonth),
    lostLastMonth: totalsOf(
      yield* sumsOf([...where, closedIn(sql, "dropped", days.lastMonthAt, days.monthAt)], seen),
    ),
    winRate: { won: count("done"), decided: count("done") + count("dropped") },
    ...(narrowTo === undefined ? { sources: sourcesShown(sources, campaigns) } : {}),
    late: late.reduce((sum, row) => sum + row.count, 0),
    week: yield* week(orgId, where, days.weekAt, now + 1),
  } satisfies AvalonDealNumbers;
});

/**
 * Monday's three pipeline lines' counts, at the owner level: open per currency with its count,
 * won and lost in [from, now) per currency, new deals then, and late deals by who looks after them.
 */
export const mondayCounts = Effect.fn("AvalonDeals.mondayCounts")(function* (
  orgId: AvalonOrgId,
  from: number,
  now: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const days = dealCalendar(now, yield* ownerZone(orgId));
  const where = pipelineWhere(sql, orgId, AVALON_OWNER_LEVEL);
  const perCurrency = (extra: Statement.Fragment) =>
    sql<Summed>`SELECT json_extract(r.fields_json, '$.value.currency') AS currency,
        SUM(json_extract(r.fields_json, '$.value.minor')) AS minor, COUNT(*) AS count
      FROM avalon_records r WHERE ${sql.and([...where, extra])}
      GROUP BY json_extract(r.fields_json, '$.value.currency') ORDER BY currency`;
  const [{ added } = { added: 0 }] = yield* sql<{ added: number }>`SELECT COUNT(*) AS added
    FROM avalon_records r WHERE ${sql.and([...where, sql`r.created_at >= ${from} AND r.created_at < ${now}`])}`;
  const late = yield* lateOf(orgId, where, AVALON_OWNER_LEVEL, days.todayAt);
  const names = yield* sql<{ kind: string; id: string; name: string }>`SELECT 'person' AS kind,
      person_id AS id, display_name AS name FROM avalon_people WHERE org_id = ${orgId}
    UNION ALL SELECT 'agent' AS kind, agent_id AS id, display_name AS name FROM avalon_agents
      WHERE org_id = ${orgId}
    ORDER BY kind, id`;
  return {
    open: yield* perCurrency(sql`r.state = 'open'`),
    won: yield* perCurrency(closedIn(sql, "done", from, now)),
    lost: yield* perCurrency(closedIn(sql, "dropped", from, now)),
    added,
    late: late
      .map((row) => ({
        name: names.find((one) => one.kind === row.kind && one.id === row.id)?.name ?? "someone",
        count: row.count,
      }))
      .toSorted((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };
});

/** A reader: the owner level, or a member with the Clients switch on. */
const dealReader = Effect.fn("AvalonDeals.reader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { actor, viewer } = yield* personActor(people, orgId);
  yield* switchedOn(orgId, actor.members).pipe(workFailure);
  return { actor, viewer };
});

const seqFor = Effect.fn("AvalonDeals.seq")(function* (orgId: AvalonOrgId, viewer: AvalonViewer) {
  const records = yield* AvalonRecords;
  const [team] = viewer._tag === "people" ? viewer.people : [];
  return team === undefined
    ? yield* records.seq(orgId)
    : yield* teamSeq(orgId, team).pipe(workFailure);
});

/** The pipeline as this person may see it: open by stage by default, or one client's deals. */
export const deals = Effect.fn("AvalonDeals.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealsInput,
  /** A coding agent's key reads it: nothing a key never carries (`keyedViewer`). */
  options: { readonly keyed?: boolean; readonly offset?: number } = {},
) {
  const reading = yield* dealReader(people, input.orgId);
  // Off, no list of deals is read anywhere; one deal still opens by its link (`page`).
  if (!(yield* sectionOn(input.orgId, "deals").pipe(workFailure))) return yield* refused(DEALS_OFF);
  const { actor } = reading;
  const viewer = options.keyed === true ? keyedViewer(reading.viewer) : reading.viewer;
  const sql = yield* SqlClient.SqlClient;
  const party =
    input.party === undefined ? undefined : yield* seenParty(actor, input.party).pipe(workFailure);
  // A campaign they can't see in Clients answers as one never there.
  if (
    input.campaign !== undefined &&
    !(yield* campaignsNamed(
      input.orgId,
      [`${AVALON_CAMPAIGN_SOURCE}${input.campaign}`],
      viewer,
    ).pipe(workFailure)).has(input.campaign)
  )
    return yield* new AvalonChatError({
      reason: "not_found",
      message: `No campaign ${input.campaign.slice(0, 40)}.`,
    });
  const state =
    input.state ?? (party === undefined && input.concern === undefined ? "open" : undefined);
  const stored =
    state === undefined
      ? undefined
      : state === "won"
        ? "done"
        : state === "lost"
          ? "dropped"
          : "open";
  const where: Array<Statement.Fragment> = [
    sql`r.org_id = ${input.orgId}`,
    sql`r.register_id = 'deals'`,
    crmSeenBy(sql, viewer),
    ...(party === undefined ? [] : [sql`r.party_id = ${party.recordId}`]),
    ...(input.campaign === undefined
      ? []
      : [dealsFromCampaign(sql, input.orgId, input.campaign, viewer)]),
    ...(input.owner === undefined
      ? []
      : [
          sql`r.owner_kind = ${input.owner._tag} AND r.owner_id = ${
            input.owner._tag === "person" ? input.owner.personId : input.owner.agentId
          }`,
        ]),
  ];
  if (input.concern !== undefined) {
    const raised = yield* raisedIn(where, input.concern).pipe(workFailure);
    where.push(sql`r.record_id IN (SELECT value FROM json_each(${yield* encodeIds(raised)}))`);
  }
  const filtered = stored === undefined ? where : [...where, sql`r.state = ${stored}`];
  const order =
    stored === "open"
      ? sql`r.due_at IS NULL, r.due_at, r.created_at, r.key`
      : sql`r.state = 'open' DESC, r.due_at IS NULL, r.due_at, r.closed_at DESC, r.key`;
  const offset = options.offset ?? input.offset ?? 0;
  // A page asked for by size is only its rows and counts: the figures and concerns stay with Deals.
  const figuresOnly = input.figuresOnly === true;
  const paged = input.limit !== undefined && !figuresOnly;
  const result = yield* Effect.gen(function* () {
    const rows = figuresOnly
      ? []
      : yield* sql<RecordRow>`${selectRecords(sql)} WHERE ${sql.and(filtered)}
      ORDER BY ${order} LIMIT ${input.limit ?? AVALON_DEALS_CAP} OFFSET ${offset}`;
    const [{ total } = { total: 0 }] = figuresOnly
      ? []
      : yield* sql<{
          total: number;
        }>`SELECT COUNT(*) AS total FROM avalon_records r WHERE ${sql.and(filtered)}`;
    const seen = yield* dealValuesSeen(input.orgId, viewer);
    const sums = yield* sql<{ currency: string | null; minor: number | null; count: number }>`
      SELECT ${valueSql(sql, seen, "currency")} AS currency,
        SUM(${valueSql(sql, seen, "minor")}) AS minor, COUNT(*) AS count
      FROM avalon_records r WHERE ${sql.and([...where, sql`r.state = 'open'`])}
      GROUP BY ${valueSql(sql, seen, "currency")} ORDER BY ${valueSql(sql, seen, "currency")}`;
    const { stages } = yield* stagesOf(input.orgId);
    const shown = rows;
    const numbers =
      party === undefined && !paged
        ? yield* summary(input.orgId, viewer, figuresOnly ? input.owner : undefined)
        : undefined;
    return {
      stages,
      deals: yield* dealsOut(input.orgId, viewer, shown),
      more: Math.max(0, total - offset - shown.length),
      open: {
        count: sums.reduce((sum, row) => sum + row.count, 0),
        values: sums.flatMap((row) =>
          row.currency === null || row.minor === null
            ? []
            : [{ minor: row.minor, currency: row.currency }],
        ),
      },
      canCreate: party === undefined ? true : party.category !== "vendor" && party.state === "open",
      ...(paged ? {} : { concerns: (yield* concernCounts(where)).concerns }),
      ...(numbers === undefined ? {} : { numbers }),
    };
  }).pipe(workFailure);
  const now = yield* Clock.currentTimeMillis;
  return {
    ...result,
    seq: yield* seqFor(input.orgId, viewer),
    asOf: iso(now),
  } satisfies AvalonDealsResult;
});

/** The history lines a member reads of a deal: what it says and who has it, never its labels. */
const MEMBER_FIELDS = new Set([
  "stage",
  "value",
  "source",
  "lostReason",
  "concerns",
  AVALON_DEAL_STEP_FIELD,
]);
export const dealSeesField = (field: string) =>
  (teamSeesField(field) && field !== "confirmed") || MEMBER_FIELDS.has(field);
/** A concerns change by its labels, one a line, where the change kept them. */
const concernLine = ({ names, ...change }: StoredChange["fields"][number]) =>
  names === undefined ? change : { ...change, from: names.from, to: names.to };
/** A step that went with the deal, by key and title; a member, who may not see it, reads its key. */
const stepLine = ({ names, ...field }: StoredChange["fields"][number], viewer: AvalonViewer) =>
  viewer._tag === "ownerLevel" && names !== undefined ? { ...field, to: names.to } : field;
/** A deal's own changes, its stages by the names they had then, as far as this viewer reads them. */
const dealChanges = (
  changes: ReadonlyArray<StoredChange>,
  stages: ReadonlyArray<AvalonDealStage>,
  viewer: AvalonViewer,
  valueSeen: boolean,
) =>
  changes.flatMap((change): ReadonlyArray<AvalonRecordChange> => {
    if (viewer._tag !== "ownerLevel" && change.kind === "linked") return [];
    const fields = change.fields
      .filter((field) => viewer._tag === "ownerLevel" || dealSeesField(field.field))
      .filter((field) => valueSeen || field.field !== "value")
      .map((field) =>
        field.field === "stage"
          ? stageLine(stages, field)
          : field.field === "concerns"
            ? concernLine(field)
            : field.field === AVALON_DEAL_STEP_FIELD
              ? stepLine(field, viewer)
              : field,
      );
    return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
  });

export const page = Effect.fn("AvalonDeals.page")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealPageInput,
) {
  const { actor, viewer } = yield* dealReader(people, input.orgId);
  const records = yield* AvalonRecords;
  const row = yield* dealIn(actor, input.key).pipe(workFailure);
  const now = yield* Clock.currentTimeMillis;
  const [deal] = yield* dealsOut(input.orgId, viewer, [row]).pipe(workFailure);
  const { steps } = yield* stepsFor(input.orgId, viewer, [row.recordId], now).pipe(workFailure);
  const { stages } = yield* stagesOf(input.orgId).pipe(workFailure);
  const detail = yield* records.detail(row, AVALON_RECORD_CHANGES_CAP);
  const quotes =
    deal!.can.edit && (yield* readsQuotes(input.orgId, actor))
      ? yield* quoteChoices(input.orgId, viewer, row).pipe(workFailure)
      : undefined;
  const readers = people.filter((one) => one.orgId === input.orgId).map((one) => one.personId);
  return {
    deal: deal!,
    stages,
    notes: row.notes as AvalonDealPage["notes"],
    changes: dealChanges(
      detail.changes,
      stages,
      viewer,
      dealValueSeen(yield* dealValuesSeen(input.orgId, viewer), row),
    ),
    steps: steps.get(row.recordId) ?? [],
    ...(quotes === undefined ? {} : { quotes }),
    promises: yield* promisesOf(input.orgId, viewer, row, now, readers).pipe(workFailure),
    seq: yield* seqFor(input.orgId, viewer),
  } satisfies AvalonDealPage;
});

/**
 * The promises on a deal this viewer reads in Clients, open or done, never dropped: ours, then
 * theirs, each by its day; each with where it was made, as `readers` may follow it.
 */
export const promisesOf = Effect.fn("AvalonDeals.promises")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  deal: RecordRow,
  now: number,
  readers: ReadonlyArray<string>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<RecordRow>`${selectRecords(sql)}
    WHERE r.org_id = ${orgId} AND r.register_id = 'work' AND r.category = 'obligation'
      AND r.state <> 'dropped' AND ${crmSeenBy(sql, viewer)}
      AND EXISTS (SELECT 1 FROM avalon_record_links dl WHERE dl.org_id = r.org_id
        AND dl.record_id = r.record_id AND dl.kind = 'record' AND dl.target = ${deal.recordId})
    ORDER BY r.side = 'theirs', r.state = 'done', r.due_at IS NULL, r.due_at, r.key`;
  const froms = yield* fromsOf(
    orgId,
    rows.map((one) => one.recordId),
    readers,
  );
  const clients = new Set(deal.partyId === null ? [] : [deal.partyId]);
  return rows.map((one) => {
    const record = toRecord(one, now);
    const shown = viewer._tag === "ownerLevel" ? record : teamRecordIn(record, new Set(), clients);
    const from = froms.get(one.recordId);
    return from === undefined ? shown : { ...shown, from };
  });
});

// Writes from a person's own app: decode, decide inside one transaction, answer as they read it.

const written = Effect.fn("AvalonDeals.written")(function* <
  A,
  E extends { readonly _tag: string },
  R,
>(orgId: AvalonOrgId, write: Effect.Effect<A, E, R>, moved?: (result: A) => ReadonlyArray<string>) {
  const sql = yield* SqlClient.SqlClient;
  const result = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        if (!(yield* sectionOn(orgId, "deals"))) return yield* refused(DEALS_OFF);
        return yield* write;
      }),
    )
    .pipe(workFailure);
  yield* (yield* AvalonRecords).announce(orgId, moved?.(result));
  return result;
});
const answer = Effect.fn("AvalonDeals.answer")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  row: RecordRow,
  becameClient: boolean,
) {
  const fresh = (yield* byId(orgId, row.recordId).pipe(workFailure)) ?? row;
  const [deal] = yield* dealsOut(orgId, viewer, [fresh]).pipe(workFailure);
  return { deal: deal!, ...(becameClient ? { becameClient: true as const } : {}) };
});
const originOf = (actor: DealActor) =>
  actor.members.length === 0 ? "owner:deal" : `member:${actor.person}:deal`;

/** A person's new deal, written in the caller's transaction; `told` and `answer` follow its commit. */
export const createIn = Effect.fn("AvalonDeals.createIn")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealCreateInput,
) {
  const { actor, viewer, person } = yield* personActor(people, input.orgId);
  const { clientRequestId, orgId: _orgId, ...asked } = input;
  const due = yield* expectedAt(input.orgId, input.expectedOn);
  const made = yield* createAs(actor, {
    partyKey: input.party,
    title: input.title,
    stage: input.stage,
    value: input.value,
    ...due,
    source: input.source,
    owner: input.owner,
    sensitive: input.sensitive,
    notes: input.notes,
    quoteKey: input.quote,
    next: input.next,
    originKey: `${originOf(actor)}:${clientRequestId}`,
    requestHash: requestHashOf({ clientRequestId, ...asked }),
  });
  return { ...made, viewer, person };
});

/** After `createIn` commits: its keeper hears of the step, and the deal as its writer reads it. */
export const createdOut = Effect.fn("AvalonDeals.createdOut")(function* (
  orgId: AvalonOrgId,
  made: Effect.Success<ReturnType<typeof createIn>>,
) {
  for (const notice of made.notices)
    yield* tellOnScreen(made.person, `${notice.row.recordId}:${notice.row.rev}`, [notice]);
  return yield* answer(orgId, made.viewer, made.row, false);
});

export const create = Effect.fn("AvalonDeals.rpc.create")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealCreateInput,
) {
  const made = yield* written(input.orgId, createIn(people, input), (done) => [done.row.recordId]);
  return yield* createdOut(input.orgId, made);
});

export const update = Effect.fn("AvalonDeals.rpc.update")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealUpdateInput,
) {
  const { actor, viewer, person } = yield* personActor(people, input.orgId);
  const { row, notices } = yield* written(
    input.orgId,
    Effect.gen(function* () {
      const due = yield* expectedAt(input.orgId, input.expectedOn);
      return yield* updateAs(
        actor,
        input.key,
        {
          title: input.title,
          notes: input.notes,
          value: input.value,
          ...due,
          source: input.source,
          owner: input.owner,
          sensitive: input.sensitive,
          quoteKey: input.quote,
          concerns:
            input.concerns === undefined || input.concerns === null
              ? input.concerns
              : input.concerns.map((concern) =>
                  concern.heard === undefined
                    ? concern.label
                    : `${concern.label}: ${concern.heard}`,
                ),
        },
        input.rev,
      );
    }),
    ({ row, movedTaskIds }) => [row.recordId, ...movedTaskIds],
  );
  yield* tellOnScreen(person, `${row.recordId}:${row.rev}`, notices);
  return yield* answer(input.orgId, viewer, row, false);
});

export const move = Effect.fn("AvalonDeals.rpc.move")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealMoveInput,
) {
  const { actor, viewer } = yield* personActor(people, input.orgId);
  const moved = yield* written(
    input.orgId,
    moveAs(actor, input.key, input.to, input.rev),
    ({ row, becameClient }) =>
      becameClient && row.partyId !== null ? [row.recordId, row.partyId] : [row.recordId],
  );
  return yield* answer(input.orgId, viewer, moved.row, moved.becameClient);
});

export const step = Effect.fn("AvalonDeals.rpc.step")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealAddStepInput,
) {
  const { actor, viewer } = yield* personActor(people, input.orgId);
  const row = yield* written(
    input.orgId,
    stepAs(actor, input.key, input.step, `${originOf(actor)}-step:${input.clientRequestId}`),
    (row) => [row.recordId],
  );
  return yield* answer(input.orgId, viewer, row, false);
});

// Stages.

const openByStage = Effect.fn("AvalonDeals.openByStage")(function* (orgId: AvalonOrgId) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ stage: string | null; count: number }>`SELECT
      json_extract(fields_json, '$.stage') AS stage, COUNT(*) AS count FROM avalon_records
    WHERE org_id = ${orgId} AND register_id = 'deals' AND state = 'open'
    GROUP BY json_extract(fields_json, '$.stage') ORDER BY stage`;
  return Object.fromEntries(
    rows.flatMap((row) => (row.stage === null ? [] : [[row.stage, row.count] as const])),
  );
});

const canEditStages = Effect.fn("AvalonDeals.canEditStages")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  return (
    (yield* teamRights(orgId, "prospects", personId)).edit &&
    (yield* hasLiveTeamSession(orgId, personId)) &&
    (yield* placesOf(orgId, personId)).clients &&
    (yield* sectionOn(orgId, "deals"))
  );
});

/** Stage editing does not convey access to deals, counts or company reminder settings. */
export const stages = Effect.fn("AvalonDeals.rpc.stages")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: { readonly orgId: AvalonOrgId },
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { stages: list, rev } = yield* stagesOf(input.orgId).pipe(workFailure);
  return {
    stages: list,
    rev,
    can: !viewer.teammate,
    ...(viewer.teammate &&
    (yield* canEditStages(input.orgId, viewer.person.personId).pipe(workFailure))
      ? { editStages: true as const }
      : {}),
    // Counts of other people's deals are the owner level's; a teammate needs none to read.
    open: viewer.teammate ? {} : yield* openByStage(input.orgId).pipe(workFailure),
    quietDays: (yield* playbookThreshold(input.orgId, "deal_quiet_days").pipe(workFailure)).value,
  } satisfies AvalonDealStagesResult;
});

const QUIET_LINE = /^(\s*)deal_quiet_days\s*:\s*\d+(?:\s+[a-z]+)?\s*$/;
const AVALON_FENCE = /^\s*(`{3,}|~{3,})\s*avalon\s*$/;
/** The playbook's text with `deal_quiet_days` set to `days`: its line changed, else one added. */
export const withQuietDays = (body: string, days: number) => {
  const lines = body.split("\n");
  const at = lines.findIndex((line) => QUIET_LINE.test(line));
  if (at !== -1) {
    lines[at] = lines[at]!.replace(QUIET_LINE, `$1deal_quiet_days: ${days}`);
    return lines.join("\n");
  }
  const fence = lines.findIndex((line) => AVALON_FENCE.test(line));
  if (fence !== -1) {
    lines.splice(fence + 1, 0, `deal_quiet_days: ${days}`);
    return lines.join("\n");
  }
  return `${body.trimEnd()}\n\n## Thresholds\n\`\`\`avalon\ndeal_quiet_days: ${days}\n\`\`\`\n`;
};

/**
 * Settings, Deals: "A deal goes quiet after N days", written into the playbook that sets it, else
 * into Winning customers, as a new version its history keeps. The owner level only.
 */
export const setQuietDays = Effect.fn("AvalonDeals.setQuietDays")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealQuietDaysSetInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  if (viewer.teammate) return yield* refused("Only an owner sets when a deal goes quiet.");
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const found = yield* playbookThreshold(input.orgId, "deal_quiet_days").pipe(workFailure);
  const [doc] =
    found.from._tag === "playbook"
      ? [{ key: found.from.key }]
      : // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- owner level only, checked above.
        yield* sql<{ key: string }>`SELECT key FROM avalon_records WHERE org_id = ${input.orgId}
          AND register_id = 'docs' AND origin_key = ${WINNING_CUSTOMERS_ORIGIN}
          AND state <> 'dropped' ORDER BY key LIMIT 1`.pipe(workFailure);
  if (doc === undefined)
    return yield* invalid(
      "No playbook sets this: bring Winning customers back in Files, or add deal_quiet_days to a company playbook.",
    );
  // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- owner level only, checked above.
  const [latest] = yield* sql<{ body: string }>`SELECT v.body FROM avalon_doc_versions v
    JOIN avalon_records r ON r.org_id = v.org_id AND r.record_id = v.record_id
    WHERE r.org_id = ${input.orgId} AND r.key = ${doc.key} AND v.body_kind = 'markdown'
    ORDER BY v.version DESC LIMIT 1`.pipe(workFailure);
  if (latest === undefined) return yield* invalid(`${doc.key} has no text to set it in.`);
  yield* Docs.replaceBody(
    input.orgId,
    { actor: { _tag: "person", personId: viewer.person.personId }, via: "owner" },
    {},
    { key: doc.key },
    {
      body: withQuietDays(latest.body, input.days),
      summary: `A deal goes quiet after ${input.days} ${input.days === 1 ? "day" : "days"}`,
      originKey: `${STORED_ID.dealQuietDays}${input.orgId}:${now}`,
    },
  );
  return yield* stages(people, { orgId: input.orgId });
});

const encodeStages = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(AvalonDealStageSchema)),
);
const slug = (name: string) =>
  titleKey(name)
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32) || "stage";

/**
 * Prospects editors can rename, reorder and add stages. Only owners can remove them. Open deals
 * move to the stage `moveTo` names, each with its own history line, in the same transaction.
 */
export const setStages = Effect.fn("AvalonDeals.setStages")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonDealStagesSetInput,
) {
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  yield* written(
    input.orgId,
    Effect.gen(function* () {
      const viewer = yield* viewerOf(people, input.orgId);
      if (viewer.teammate && !(yield* canEditStages(input.orgId, viewer.person.personId)))
        return yield* refused("Only owners and Prospects editors can change stages.");
      const now = yield* Clock.currentTimeMillis;
      const current = yield* stagesOf(input.orgId);
      if (input.rev !== current.rev)
        return yield* new AvalonChatError({
          reason: "conflict",
          message: "Someone changed the stages since you opened them. Look again.",
        });
      const names = new Set<string>();
      for (const stage of input.stages) {
        if (names.has(titleKey(stage.name)))
          return yield* invalid(`Two stages are called ${stage.name.trim()}.`);
        names.add(titleKey(stage.name));
      }
      const taken = new Set(current.stages.map((stage) => stage.id));
      const next: Array<AvalonDealStage> = [];
      for (const stage of input.stages) {
        if (stage.id !== undefined) {
          if (!taken.has(stage.id)) return yield* unknownStage(stage.id, current.stages);
          if (next.some((one) => one.id === stage.id))
            return yield* invalid(`Stage ${stage.id} is listed twice.`);
          next.push({ id: stage.id, name: stage.name.trim() as AvalonDealStage["name"] });
          continue;
        }
        const base = slug(stage.name);
        let id = base;
        for (let n = 2; taken.has(id) || next.some((one) => one.id === id); n += 1)
          id = `${base}-${n}`;
        taken.add(id);
        next.push({ id, name: stage.name.trim() as AvalonDealStage["name"] });
      }
      const kept = new Set(next.map((stage) => stage.id));
      const removed = current.stages.filter((stage) => !kept.has(stage.id));
      if (viewer.teammate && (removed.length || input.moveTo !== undefined))
        return yield* refused("Only owners can remove stages or move their deals.");
      const open = removed.length ? yield* openByStage(input.orgId) : {};
      for (const gone of removed) {
        const writer: Writer = { ...ownerWriter(viewer.person), deal: true };
        const count = open[gone.id] ?? 0;
        if (count === 0) continue;
        const to = input.moveTo?.[gone.id];
        if (to === undefined || !kept.has(to))
          return yield* invalid(
            `${gone.name} has ${count} open ${count === 1 ? "deal" : "deals"}: say which stage ${count === 1 ? "it moves" : "they move"} to.`,
          );
        // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- owner level only: every open deal in it moves.
        const keys = yield* sql<{ key: string }>`SELECT key FROM avalon_records
          WHERE org_id = ${input.orgId} AND register_id = 'deals' AND state = 'open'
            AND json_extract(fields_json, '$.stage') = ${gone.id}
          ORDER BY key`;
        const names = { from: gone.name, to: next.find((stage) => stage.id === to)?.name ?? to };
        for (const { key } of keys)
          yield* records.update(input.orgId, writer, key, {
            fields: { stage: to },
            names: { stage: names },
          });
      }
      yield* sql`INSERT INTO avalon_registers (org_id, register_id, name, key_prefix, built_in, created_at)
        VALUES (${input.orgId}, 'deals', 'Deals', 'DL', 1, ${now})
        ON CONFLICT DO NOTHING`;
      yield* sql`UPDATE avalon_registers SET definition_json = json_set(
          COALESCE(NULLIF(definition_json, ''), '{}'),
          '$.stages', json(${yield* encodeStages(next)}), '$.stagesRev', ${current.rev + 1})
        WHERE org_id = ${input.orgId} AND register_id = 'deals' AND built_in = 1`;
    }),
  );
  return yield* stages(people, { orgId: input.orgId });
});

export const LEAVER_OWNERS_ONLY = refused(
  "Only an owner gives away what someone who left looked after.",
);

/** What someone who left looked after, by kind, as one hand-over moves it. */
export type LeaverHeld = {
  readonly deals: number;
  readonly prospects: number;
  readonly clients: number;
  readonly followUps: number;
  readonly promises: number;
};

/**
 * Open deals, prospects and clients `personId` looks after, and their open follow-ups (tasks with
 * a client) and promises: clients first, so a deal moves only once its client has.
 */
const leaverRows = Effect.fn("AvalonDeals.leaverRows")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<{
    key: string;
    registerId: string;
    category: string | null;
    confirmed: number;
  }>`SELECT key,
      register_id AS "registerId", category, confirmed FROM avalon_records
    WHERE org_id = ${orgId} AND owner_kind = 'person' AND owner_id = ${personId}
      AND ((register_id = 'clients' AND category IN ('client', 'prospect') AND state = 'open')
        OR (register_id = 'deals' AND state = 'open')
        OR (register_id = 'work' AND state IN ('open', 'doing', 'waiting')
          AND (party_id IS NOT NULL OR category = 'obligation')))
    ORDER BY CASE register_id WHEN 'clients' THEN 0 WHEN 'deals' THEN 1 ELSE 2 END, key`;
});

const heldOf = (rows: ReadonlyArray<{ registerId: string; category: string | null }>) => ({
  deals: rows.filter((row) => row.registerId === "deals").length,
  prospects: rows.filter((row) => row.registerId === "clients" && row.category === "prospect")
    .length,
  clients: rows.filter((row) => row.registerId === "clients" && row.category === "client").length,
  followUps: rows.filter((row) => row.registerId === "work" && row.category !== "obligation")
    .length,
  promises: rows.filter((row) => row.registerId === "work" && row.category === "obligation").length,
});

export const leaverHeld = Effect.fn("AvalonDeals.leaverHeld")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  return heldOf(yield* leaverRows(orgId, personId).pipe(workFailure)) satisfies LeaverHeld;
});

/** Whether `personId` may take a leaver's clients and deals: on the team, owner level or Clients on. */
const leaverReceiver = Effect.fn("AvalonDeals.leaverReceiver")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string; removed: number; clients: number }>`SELECT
      display_name AS name, removed_at IS NOT NULL AS removed, sees_clients AS clients
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${personId}`.pipe(workFailure);
  if (row === undefined) return yield* refused("Avalon Flow can't find who should take them.");
  if (row.removed === 1)
    return yield* refused(`${row.name} is no longer on the team. Choose someone else.`);
  if (!(yield* ownerLevel(orgId, personId).pipe(workFailure)) && row.clients !== 1)
    return yield* refused(
      `${row.name} can't take them: Clients is off for ${row.name}. Give them to an owner or someone with Clients on.`,
    );
  return row.name;
});

/**
 * Gives every open deal, prospect, client, follow-up and promise `from` looked after to `to`, in
 * the caller's transaction: records log who gave them and that `from` left, and one refusal moves
 * none. The owner level only, for someone removed from the team.
 */
export const handOverLeaver = Effect.fn("AvalonDeals.handOverLeaver")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly by: AvalonPersonId;
  readonly from: AvalonPersonId;
  readonly to: AvalonPersonId;
}) {
  const { orgId } = input;
  if (!(yield* holds(orgId, input.by, "people").pipe(workFailure)))
    return yield* LEAVER_OWNERS_ONLY;
  const sql = yield* SqlClient.SqlClient;
  const [gone] = yield* sql<{ removed: number }>`SELECT removed_at IS NOT NULL AS removed
    FROM avalon_people WHERE org_id = ${orgId} AND person_id = ${input.from}`.pipe(workFailure);
  if (gone?.removed !== 1)
    return yield* invalid("They are on the team: change who looks after each one on its own page.");
  if (input.to === input.from) return yield* invalid("Choose someone else to give them to.");
  yield* leaverReceiver(orgId, input.to);
  const records = yield* AvalonRecords;
  const writer: Writer = {
    actor: { _tag: "person", personId: input.by },
    via: "owner",
    askedBy: input.by,
  };
  const to = me(input.to);
  const left = [{ field: AVALON_LEFT_FIELD, from: `person:${input.from}`, to: null }];
  const rows = yield* leaverRows(orgId, input.from).pipe(workFailure);
  for (const row of rows) {
    if (row.registerId !== "deals") {
      yield* records.update(orgId, writer, row.key, { owner: to }, undefined, left);
      continue;
    }
    const after = yield* records.update(
      orgId,
      { ...writer, deal: true },
      row.key,
      { owner: to },
      undefined,
      left,
    );
    yield* seesItAfter(orgId, after, to);
  }
  return {
    moved: heldOf(rows),
    given: heldOf(rows.filter((row) => row.registerId !== "work" || !isSuggestion(row))),
  };
});
