import {
  AVALON_RECORD_CHANGES_CAP,
  AvalonChatError,
  type AvalonHandoverThing,
  type AvalonOrgId,
  type AvalonRecord,
  type AvalonRecordCan,
  type AvalonRecordDetail,
  type AvalonPersonId,
  type AvalonWorkAssignInput,
  type AvalonWorkConfirmInput,
  type AvalonWorkCreateInput,
  type AvalonWorkGetInput,
  type AvalonWorkHandBackInput,
  type AvalonWorkHandOverInput,
  type AvalonWorkLinkAddInput,
  type AvalonWorkLinkRemoveInput,
  type AvalonWorkListInput,
  type AvalonWorkLookedInput,
  type AvalonWorkNudgeInput,
  type AvalonWorkPrincipal,
  type AvalonWorkShareInput,
  type AvalonWorkSummary,
  type AvalonWorkTickStepInput,
  type AvalonWorkUpdateInput,
  calendarTimeMillis,
  isCalendarDay,
  avalonCompactWorkList,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { holds } from "../people/handoverRows.ts";
import { TapHandover } from "./tapHandover.ts";
import { ownerLevel, ownerLevelSql, requireOwnerLevel } from "../people/AvalonAccess.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { readableFrom } from "../chat/sharing.ts";
import {
  type CodingAgentConnection,
  connectionEnded,
  connectionLive,
  connectionReaches,
} from "./codingAgent.ts";
import { summaryGroups } from "./crm.ts";
import {
  AvalonRecords,
  registerChecklist,
  requestHashOf,
  type Patch,
  type QueryInput,
  type Totals,
  type Writer,
} from "./AvalonRecords.ts";
import { CodingAgentCall } from "./keyCall.ts";
import {
  fieldList,
  fieldText,
  LISTS,
  type ListName,
  parseFields,
  TEAM_LIST_RESERVED,
} from "./lists.ts";
import * as Looks from "./looks.ts";
import { milestoneLinks, milestonesOf, principalText } from "./projectSpine.ts";
import { keyNamedFor, sheetExtras } from "./recordComments.ts";
import { personSeesRecord } from "./recordSight.ts";
import { taskDiscussionSummaries } from "./taskDiscuss.ts";
import { movePage, nudge as nudgeHolder } from "./workMoves.ts";
import { bankMatches } from "./bankMatches.ts";
import { dayIn, monthOf, shiftMonth } from "./money.ts";
import { findBankList } from "./statements/bankList.ts";
import { checkedFrom, dealFor, dealLink, fromsOf, theirsHolder } from "./promises.ts";
import { memberList } from "./listProjection.ts";
import { governedTransition } from "../spaces/workSources.ts";
import { registerOpen, registerPolicy } from "../spaces/registerPolicy.ts";
import { allowedNextStates } from "./listMoves.ts";
import {
  isBankRegister,
  isBuiltIn,
  listDef,
  listEntryFor,
  RegisterActionKey,
  unknownList,
} from "./registers.ts";
import { type AssignNotice, movedNotices, tellOnTasks, toldWhenBack } from "./assignNotices.ts";
import { teamAgent as theTeamAgent } from "../lead/LeadAccess.ts";
import {
  afterReadingFor,
  creditForInvoice,
  chatLinksFor,
  endOfDay,
  isClosed,
  isSuggestion,
  iso,
  notFound,
  ownerOnly,
  ownerZone,
  principal,
  principalId,
  type RecordRow,
  samePrincipal,
  startOfDay,
  toRecord,
  unavailable,
  workFailure,
  mistakenPromise,
} from "./recordRows.ts";
import {
  AVALON_OWNER_LEVEL,
  TEAM_REFUSED,
  viewerOfPeople,
  inProject,
  projectsOn,
  teamCan,
  taskClients,
  teamClients,
  teamGuard,
  teamDetail,
  teamRecord,
  teamRecordIn,
  linkedFromOf,
  personSees,
  stableBinding,
  recordFieldAccess,
  seesProjectTerms,
  placesOf,
  allSeeClients,
  teamLists,
  teamSeq,
  teamVisible,
} from "./teamView.ts";
import { MONEY_LISTS } from "./keyGuard.ts";
import { WEEK_MS } from "../durations.ts";
import { dealValueSeen, dealValuesSeen } from "./dealValues.ts";

/**
 * What people's clients read and do in Work. The owner reads and does everything; a teammate
 * reads the tasks `teamView.ts` gives them and changes their own, and nothing else here.
 */

export { ownerOnly } from "./recordRows.ts";

export const theOwner = Effect.fn("AvalonWork.owner")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
  handover?: AvalonHandoverThing,
) {
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  yield* ownerAtSave(person, (yield* AvalonIdentity).owner, handover);
  return person;
});

/** The caller in this org, and whether they are a teammate rather than owner-level. */
export const viewerOf = Effect.fn("AvalonWork.viewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const { owner } = yield* AvalonIdentity;
  const person = people.find((candidate) => candidate.orgId === orgId);
  if (person === undefined) return yield* ownerOnly;
  const tapped = yield* TapHandover;
  return {
    person,
    teammate:
      person.orgId !== owner.orgId ||
      !(
        (yield* ownerLevel(orgId, person.personId).pipe(Effect.mapError(() => ownerOnly))) ||
        (tapped !== undefined && (yield* holds(orgId, person.personId, tapped).pipe(workFailure)))
      ),
  };
});
export type Viewer = Effect.Success<ReturnType<typeof viewerOf>>;

/**
 * The places the host refuses the caller: none for the owner level, else each one `placesOf` says
 * they don't reach. Money's gate and `avalon.access.me` answer from this.
 */
export const placeRefusals = Effect.fn("AvalonWork.placeRefusals")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  // Files, and every doc in it, is everyone's: `docs` stays on the wire, never refused.
  if (!viewer.teammate) return { viewer, refused: { money: false, docs: false } };
  const { money } = yield* placesOf(orgId, viewer.person.personId).pipe(workFailure);
  return { viewer, refused: { money: !money, docs: false } };
});
export const writerOf = (viewer: Viewer): Writer =>
  viewer.teammate ? { ...ownerWriter(viewer.person), teammate: true } : ownerWriter(viewer.person);
export const ownerAtSave = Effect.fn("AvalonWork.ownerAtSave")(function* (
  person: PersonIdentity,
  owner: PersonIdentity,
  handover?: AvalonHandoverThing,
) {
  if (person.orgId !== owner.orgId) return yield* ownerOnly;
  const granted = handover ?? (yield* TapHandover);
  if (granted === undefined)
    return yield* requireOwnerLevel(person.orgId, person.personId, ownerOnly).pipe(workFailure);
  if (!(yield* holds(person.orgId, person.personId, granted).pipe(workFailure)))
    return yield* ownerOnly;
});

/** The caller in this org when they keep the books (`books`); an owner holds every handover. */
export const booksHolder = Effect.fn("AvalonWork.booksHolder")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (viewer.teammate && !(yield* holds(orgId, viewer.person.personId, "books").pipe(workFailure)))
    return yield* ownerOnly;
  return viewer.person;
});

/** As `asViewer`, with the books asked again inside the write: one taken back refuses it. */
export const asBooks = Effect.fn("AvalonWork.asBooks")(function* <A, R>(
  person: PersonIdentity,
  write: Effect.Effect<A, { readonly _tag: string }, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  const guard = Effect.gen(function* () {
    const { owner } = yield* AvalonIdentity;
    if (
      person.orgId !== owner.orgId ||
      !(yield* holds(person.orgId, person.personId, "books").pipe(workFailure))
    )
      return yield* ownerOnly;
  });
  return yield* guard.pipe(Effect.andThen(write), sql.withTransaction, workFailure);
});

/** The write and its answer run in one transaction; an owner-level caller is asked again inside it. */
export const asViewer = Effect.fn("AvalonWork.asViewer")(function* <A, R>(
  viewer: Viewer | PersonIdentity,
  write: Effect.Effect<A, { readonly _tag: string }, R>,
  handover?: AvalonHandoverThing,
) {
  const sql = yield* SqlClient.SqlClient;
  const person = "person" in viewer ? viewer.person : viewer;
  const guard =
    "teammate" in viewer && viewer.teammate
      ? Effect.void
      : Effect.flatMap(AvalonIdentity, ({ owner }) => ownerAtSave(person, owner, handover));
  return yield* guard.pipe(Effect.andThen(write), sql.withTransaction, workFailure);
});

/**
 * In the caller's transaction: the caller as their own screen reads them, and the coding agent's
 * key still theirs and live. Anything else is the key ended.
 */
export const connectionViewer = Effect.fn("AvalonWork.connectionViewer")(function* (
  people: ReadonlyArray<PersonIdentity>,
  connection: CodingAgentConnection,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (
    orgId !== connection.orgId ||
    viewer.person.personId !== connection.personId ||
    !(yield* connectionLive(connection).pipe(workFailure))
  )
    return yield* connectionEnded;
  return viewer;
});
/**
 * A write as the viewer's screen makes it; through a coding agent's connection, the key's checks
 * and the write in one transaction.
 */
export const keyedWrite = Effect.fn("AvalonWork.keyedWrite")(function* <A, R>(
  viewer: Viewer,
  connection: CodingAgentConnection | undefined,
  write: (viewer: Viewer) => Effect.Effect<A, AvalonChatError, R>,
) {
  if (connection === undefined) return yield* asViewer(viewer, write(viewer));
  const sql = yield* SqlClient.SqlClient;
  // The person as they are now, read in the write's own transaction: the write is theirs as such.
  return yield* connectionViewer([viewer.person], connection, connection.orgId).pipe(
    Effect.flatMap(write),
    sql.withTransaction,
    workFailure,
  );
});
/** A coding agent's call: its checks and its work in one transaction. */
const throughConnection = Effect.fn("AvalonWork.throughConnection")(function* <A, R>(
  people: ReadonlyArray<PersonIdentity>,
  connection: CodingAgentConnection,
  orgId: AvalonOrgId,
  run: (viewer: Viewer) => Effect.Effect<A, AvalonChatError, R>,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* connectionViewer(people, connection, orgId).pipe(
    Effect.flatMap(run),
    sql.withTransaction,
    workFailure,
  );
});

export const millis = (value: string, field: string) => {
  const ms = calendarTimeMillis(value);
  return Number.isFinite(ms)
    ? Effect.succeed(ms)
    : Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: `${field} is not a time.` }),
      );
};

/** `o:<offset>` or `o:<offset>:<ms>`: the time the first page judged `late` at, so pages hold. */
const parseCursor = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed({ offset: 0, at: undefined });
  const found = /^o:(\d{1,9})(?::(\d{1,15}))?$/.exec(cursor);
  return found === null
    ? Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: "That page cursor is stale." }),
      )
    : Effect.succeed({
        offset: Number.parseInt(found[1]!, 10),
        at: found[2] === undefined ? undefined : Number.parseInt(found[2], 10),
      });
};

export const missingWorkReference = (key: string, list: ListName) =>
  new AvalonChatError({
    reason: "not_found",
    message: `No ${LISTS[list].noun} ${key.slice(0, 40)} in Work.`,
  });

/** A key the owner named, in the list it must be in. */
export const inList = Effect.fn("AvalonWork.inList")(function* (
  orgId: AvalonOrgId,
  key: string,
  list: ListName,
) {
  const records = yield* AvalonRecords;
  const row = yield* records.get(orgId, key);
  // Work's edits also reach the lists defined in chat, whose own fields are typed there.
  const inIt =
    row !== undefined && (row.registerId === list || (list === "work" && workEdits(row)));
  if (row === undefined || !inIt) return yield* missingWorkReference(key, list);
  return row;
});
/** Work's own edits reach this entry: a task, a milestone, or a list defined in chat. */
const workEdits = (row: Pick<RecordRow, "registerId">) =>
  row.registerId === "work" || row.registerId === "milestones" || !isBuiltIn(row.registerId);

const NOTHING: AvalonRecordCan = {
  states: [],
  edit: false,
  party: false,
  project: false,
  clearProject: false,
  give: false,
  takeBack: false,
  mark: false,
  unmark: false,
  share: false,
  confirm: false,
  repeat: false,
  links: false,
};

type CanEntry = Pick<AvalonRecord, "recordId" | "key" | "state" | "owner" | "confirmed"> &
  Pick<RecordRow, "registerId">;

/**
 * What this viewer may do to each entry: for a teammate `teamCan` asks the rule their write runs;
 * owner-level, the same checks `update`, `assign` and `share` make. Nothing on an entry whose
 * list can't be read.
 */
const cansOf = Effect.fn("AvalonWork.cansOf")(function* (
  viewer: Viewer,
  orgId: AvalonOrgId,
  entries: ReadonlyArray<CanEntry>,
) {
  const defs = new Map<string, Effect.Success<ReturnType<typeof listDef>>>();
  const banks = new Set<string>();
  for (const registerId of new Set(entries.map((entry) => entry.registerId))) {
    defs.set(registerId, yield* listDef(orgId, registerId).pipe(workFailure));
    if (yield* isBankRegister(orgId, registerId).pipe(workFailure)) banks.add(registerId);
  }
  const known = entries.flatMap((entry) => {
    const def = defs.get(entry.registerId);
    return def === undefined ? [] : [{ ...entry, states: allowedNextStates(def, entry.state) }];
  });
  if (viewer.teammate) {
    const cans = yield* teamCan(orgId, viewer.person.personId, known).pipe(workFailure);
    return (recordId: string): AvalonRecordCan => {
      const can = cans.get(recordId);
      return can === undefined ? NOTHING : { ...can, links: can.links ?? can.edit };
    };
  }
  const cans = new Map<string, AvalonRecordCan>(
    known.map((entry) => {
      const edits = workEdits(entry);
      const open = !isClosed(entry.state);
      const can: AvalonRecordCan = {
        states: edits ? entry.states : [],
        edit: edits,
        party: edits,
        project: edits,
        clearProject: edits,
        give: edits && open,
        takeBack:
          edits &&
          open &&
          !samePrincipal(entry.owner, { _tag: "person", personId: viewer.person.personId }),
        mark: edits,
        unmark: edits,
        share: !UNSHARED.has(entry.registerId) && !banks.has(entry.registerId),
        confirm: edits && !entry.confirmed && entry.state !== "dropped",
        repeat: entry.registerId === "work",
        links: edits,
      };
      return [entry.recordId, can] as const;
    }),
  );
  return (recordId: string) => cans.get(recordId) ?? NOTHING;
});

/**
 * A client or project named in Work. To a teammate there is none, save a project they are on (to
 * file under or read), or a client their Clients switch reaches (`teamClients`; the write's
 * `teamGuard` decides again): any other key is answered as one never there.
 */
const refId = Effect.fn("AvalonWork.refId")(function* (
  viewer: Viewer,
  orgId: AvalonOrgId,
  key: string | null | undefined,
  list: "clients" | "projects",
) {
  if (key === undefined) return undefined;
  if (viewer.teammate) {
    if (key === null) return list === "clients" ? null : yield* ownerOnly;
    const row = yield* (yield* AvalonRecords).get(orgId, key);
    if (list === "clients") {
      const reached =
        row !== undefined &&
        (yield* teamClients(orgId, viewer.person.personId, [row.recordId]).pipe(workFailure)).has(
          row.recordId,
        );
      return reached ? row.recordId : yield* missingWorkReference(key, list);
    }
    if (row === undefined || row.registerId !== "projects")
      return yield* missingWorkReference(key, list);
    const on = yield* inProject(orgId, viewer.person.personId, row.recordId).pipe(workFailure);
    return on ? row.recordId : yield* missingWorkReference(key, list);
  }
  if (key === null) return null;
  return (yield* inList(orgId, key, list)).recordId;
});

/**
 * A client or project a list is filtered by. A teammate filters by any client they see and any
 * project they are on; anything else matches nothing, the answer for one never there.
 */
const filterRef = Effect.fn("AvalonWork.filterRef")(function* (
  viewer: Viewer,
  orgId: AvalonOrgId,
  key: string | null | undefined,
  list: "clients" | "projects",
) {
  if (!viewer.teammate || key === undefined || key === null)
    return { id: yield* refId({ ...viewer, teammate: false }, orgId, key, list), none: false };
  const row = yield* (yield* AvalonRecords).get(orgId, key);
  const { personId } = viewer.person;
  const on =
    row === undefined || row.registerId !== list
      ? false
      : list === "projects"
        ? yield* inProject(orgId, personId, row.recordId).pipe(workFailure)
        : (yield* teamVisible(orgId, personId, [row.recordId]).pipe(workFailure)).has(row.recordId);
  return on && row !== undefined
    ? { id: row.recordId, none: false }
    : { id: undefined, none: true };
});

/** The projects a teammate is on, read per request. */
const onIds = Effect.fn("AvalonWork.onIds")(function* (viewer: Viewer) {
  if (!viewer.teammate) return new Set<string>();
  const on = yield* projectsOn(viewer.person.orgId, viewer.person.personId).pipe(workFailure);
  return new Set<string>(on.map((project) => project.recordId));
});

/**
 * A row a teammate may see, as they read it: a task outside the projects they are on keeps only
 * what the task says (`teamRecord`); a client loses its terms; anything else reads whole.
 */
const plainTask = (row: Pick<RecordRow, "registerId" | "projectId">, on: Set<string>) =>
  row.registerId === "work" && (row.projectId === null || !on.has(row.projectId));

/**
 * An agent a teammate gives a task to: one whose owner lets them message it, and their direct
 * chat with it, where it reports. Any other looks like no agent at all.
 */
const teamAgent = Effect.fn("AvalonWork.teamAgent")(function* (
  person: PersonIdentity,
  to: AvalonWorkPrincipal,
) {
  if (to._tag !== "agent") return;
  // Without the chat service (a bare test layer) the wake still refuses an agent with no chat.
  const chats = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(chats)) return;
  yield* chats.value.createDirect(person, { orgId: person.orgId, agentId: to.agentId }).pipe(
    Effect.mapError((error) =>
      error._tag === "AvalonChatError" &&
      (error.reason === "not_found" || error.reason === "not_allowed")
        ? new AvalonChatError({
            reason: "not_found",
            message: `No agent ${to.agentId.slice(0, 60)} here to own it.`,
          })
        : unavailable,
    ),
  );
});

/**
 * With a coding agent's connection, open tasks the person holds or is on, soonest due first.
 */
export const list = Effect.fn("AvalonWork.list")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkListInput,
  connection?: CodingAgentConnection,
  options?: { readonly withoutSensitive: boolean },
) {
  if (connection === undefined) {
    const viewer = yield* viewerOf(people, input.orgId);
    // A client's terms are the owner level's: a teammate's invoice falls due by its own date only.
    return yield* listAs(viewer, input, {
      orAlsoOn: true,
      ...(input.list === "invoices" ? { invoiceDue: viewer.teammate ? "stored" : "terms" } : {}),
    });
  }
  const held: AvalonWorkListInput = {
    orgId: input.orgId,
    owner: { _tag: "person", personId: connection.personId },
    open: true,
    ...(input.limit === undefined ? {} : { limit: input.limit }),
    ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
    ...(input.project === undefined ? {} : { project: input.project }),
  };
  return yield* throughConnection(people, connection, input.orgId, (viewer) =>
    listAs(viewer, held, {
      order: "dueFirst",
      withoutSensitive: options?.withoutSensitive === true,
      orAlsoOn: true,
    }),
  );
});

/**
 * Through a coding agent's connection: the entries the person's own lists show them (Tasks unless
 * another list is named), by holder, client, project or state, without what no key carries,
 * soonest due first.
 */
export const listSeen = Effect.fn("AvalonWork.listSeen")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: Pick<
    AvalonWorkListInput,
    "orgId" | "list" | "owner" | "party" | "project" | "states" | "open" | "limit" | "cursor"
  >,
  connection: CodingAgentConnection,
) {
  return yield* throughConnection(people, connection, input.orgId, (viewer) =>
    listAs(viewer, input, {
      order: "dueFirst",
      withoutSensitive: input.list !== undefined && input.list !== "work",
    }),
  );
});

const listAs = Effect.fn("AvalonWork.listAs")(function* (
  viewer: Viewer,
  input: AvalonWorkListInput,
  internal: Pick<QueryInput, "order" | "withoutSensitive" | "orAlsoOn" | "invoiceDue"> = {},
) {
  // A task's amount is the owner's, so sums and money filters over tasks are too.
  if (
    viewer.teammate &&
    (input.list === undefined || input.list === "work") &&
    (input.totalsBy !== undefined ||
      input.listCategory !== undefined ||
      input.dateFrom !== undefined ||
      input.dateTo !== undefined ||
      input.paidFrom !== undefined ||
      input.paidTo !== undefined)
  )
    return yield* ownerOnly;
  const records = yield* AvalonRecords;
  const cursor = yield* parseCursor(input.cursor);
  const party = yield* filterRef(viewer, input.orgId, input.party, "clients");
  const project = yield* filterRef(viewer, input.orgId, input.project, "projects");
  const partyId = party.id;
  const projectId = project.id;
  // A client's money reaches a teammate only with the Money switch, whatever project they are on.
  const companyList = input.list !== undefined && !TEAM_LIST_RESERVED.includes(input.list);
  const moneyOff =
    viewer.teammate &&
    typeof partyId === "string" &&
    input.list !== undefined &&
    !isBuiltIn(input.list) &&
    !(yield* placesOf(input.orgId, viewer.person.personId).pipe(workFailure)).money;
  const listOpen =
    moneyOff &&
    typeof partyId === "string" &&
    companyList &&
    input.list !== undefined &&
    (yield* teamLists(input.orgId).pipe(workFailure)).has(input.list);
  const at = cursor.at ?? (yield* Clock.currentTimeMillis);
  const limit = input.limit ?? 50;
  if (input.list !== undefined) {
    const def = yield* listDef(input.orgId, input.list).pipe(workFailure);
    if (
      !def ||
      (viewer.teammate &&
        companyList &&
        !(yield* registerOpen(
          input.orgId,
          viewerOfPeople([viewer.person.personId]),
          registerPolicy(def.id, def),
        ).pipe(workFailure)))
    )
      return yield* unknownList(input.list);
  }
  const zone =
    input.dateFrom === undefined &&
    input.dateTo === undefined &&
    input.spentFrom === undefined &&
    input.spentTo === undefined
      ? "UTC"
      : yield* ownerZone(input.orgId).pipe(workFailure);
  const filter = {
    ...(input.list === undefined ? {} : { list: input.list }),
    ...(input.owner === undefined ? {} : { owner: input.owner }),
    ...(internal.orAlsoOn === true ? { orAlsoOn: true } : {}),
    ...(input.states === undefined ? {} : { states: input.states }),
    ...(input.mistakenOnly ? { mistakenOnly: true as const } : {}),
    ...(input.open === undefined ? {} : { open: input.open }),
    ...(input.late === undefined ? {} : { late: input.late }),
    ...(input.dueBy === undefined ? {} : { dueBy: yield* millis(input.dueBy, "dueBy") }),
    ...(input.dueAfter === undefined
      ? {}
      : { dueAfter: yield* millis(input.dueAfter, "dueAfter") }),
    ...(input.category === undefined ? {} : { category: input.category }),
    ...(input.list === undefined || input.listCategory === undefined
      ? {}
      : { category: input.listCategory }),
    ...(input.party === null ? { partyId: null } : {}),
    ...(input.dateFrom === undefined ? {} : { dateFrom: startOfDay(input.dateFrom, zone) }),
    ...(input.dateTo === undefined ? {} : { dateTo: endOfDay(input.dateTo, zone) + 1 }),
    ...(input.paidFrom === undefined ? {} : { paidFrom: input.paidFrom }),
    ...(input.paidTo === undefined ? {} : { paidTo: input.paidTo }),
    ...(input.spentFrom === undefined && input.spentTo === undefined
      ? {}
      : {
          spent: {
            from: input.spentFrom ?? "0000-01-01",
            to: input.spentTo ?? "9999-12-31",
            fromAt: input.spentFrom === undefined ? 0 : startOfDay(input.spentFrom, zone),
            toAt:
              input.spentTo === undefined
                ? Number.MAX_SAFE_INTEGER
                : endOfDay(input.spentTo, zone) + 1,
          },
        }),
    ...(input.kept === undefined ? {} : { kept: input.kept }),
    ...(input.side === undefined ? {} : { side: input.side }),
    ...(partyId === undefined || partyId === null ? {} : { partyId }),
    ...(projectId === undefined || projectId === null ? {} : { projectId }),
    ...(input.repo === undefined ? {} : { repo: input.repo }),
    ...(input.text === undefined ? {} : { text: input.text }),
    ...(viewer.teammate ? { team: viewer.person.personId } : {}),
    ...(internal.invoiceDue === undefined ? {} : { invoiceDue: internal.invoiceDue }),
    at,
  };
  const byMove = input.byMove === true && (input.list === undefined || input.list === "work");
  const nothing = party.none || project.none || (moneyOff && !listOpen);
  const page = nothing
    ? {
        rows: [],
        total: 0,
        seq: yield* teamSeq(input.orgId, viewer.person.personId).pipe(workFailure),
        moves: byMove ? [] : undefined,
        counts: byMove ? { needsYou: 0, waiting: 0, rest: 0, doneRecently: 0 } : undefined,
      }
    : byMove
      ? yield* movePage({
          orgId: input.orgId,
          personId: viewer.person.personId,
          ownerLevel: !viewer.teammate,
          filter,
          offset: cursor.offset,
          limit,
          at,
        })
      : yield* records.query(input.orgId, {
          ...filter,
          // "Due this week" and the like read by when, so tomorrow's comes before Tuesday's.
          ...(input.dueBy !== undefined
            ? { order: "dueFirst" as const }
            : input.newestFirst === true
              ? { order: "newest" as const }
              : {}),
          ...internal,
          offset: cursor.offset,
          limit,
        });
  // The sums are of every match and the same on each page, so only the first page pays for them.
  const totals =
    nothing || input.totalsBy === undefined || input.cursor !== undefined
      ? undefined
      : yield* records.totals(
          input.orgId,
          filter,
          input.totalsBy === "none" ? undefined : input.totalsBy,
          true,
        );
  const firstPage = !nothing && input.cursor === undefined && !byMove;
  const stateCounts =
    firstPage && input.stateCounts === true && input.list !== undefined
      ? yield* tabCounts(input.orgId, input.list, { ...filter, ...internal })
      : undefined;
  // Per client and bank matches name entries of other lists: the owner level's, as Money is.
  const parties =
    firstPage &&
    input.partyTotals === true &&
    input.list !== undefined &&
    !isBuiltIn(input.list) &&
    !viewer.teammate
      ? yield* partyTotalsOf(input.orgId, input.list, filter)
      : undefined;
  const shownRows = yield* shownRecords(viewer, input.orgId, page.rows, at);
  const days =
    input.invoiceDays === true && input.list === "invoices"
      ? invoiceDaysOf(page.rows, new Set(shownRows.map((one) => one.key)))
      : undefined;
  const matched =
    !nothing && input.matches === true && !viewer.teammate && page.rows.length > 0
      ? yield* matchesOf(input.orgId, input.list, page.rows)
      : undefined;
  const next = cursor.offset + page.rows.length;
  const answer = {
    records: shownRows,
    total: page.total,
    nextCursor: next < page.total ? `o:${next}:${at}` : null,
    seq: page.seq,
    asOf: iso(at),
    ...(totals === undefined || totals.withheld === true ? {} : { totals: listTotals(totals) }),
    ...("moves" in page && page.moves !== undefined ? { moves: page.moves } : {}),
    ...("counts" in page && page.counts !== undefined ? { counts: page.counts } : {}),
    ...(stateCounts === undefined ? {} : { stateCounts }),
    ...(parties === undefined
      ? {}
      : {
          parties: parties.parties,
          ...(parties.omitted > 0 ? { partiesOmitted: parties.omitted } : {}),
        }),
    ...(matched === undefined ? {} : { matched }),
    ...(days === undefined || days.length === 0 ? {} : { days }),
  };
  return input.acceptCompactRows === true ? avalonCompactWorkList(answer) : answer;
});

/** Each tab's count: the filter as it is but for its state and late, as the tab would ask. */
const tabCounts = Effect.fn("AvalonWork.tabCounts")(function* (
  orgId: AvalonOrgId,
  list: string,
  filter: QueryInput,
) {
  const records = yield* AvalonRecords;
  const def = yield* listDef(orgId, list).pipe(workFailure);
  const thisMonth = list === "expenses" ? yield* monthWindow(orgId, filter.at ?? 0) : undefined;
  const counts = yield* records.tabCounts(
    orgId,
    filter,
    thisMonth === undefined
      ? undefined
      : {
          from: thisMonth.from,
          to: thisMonth.to,
          fromAt: thisMonth.fromAt,
          toAt: thisMonth.toAt,
        },
  );
  return {
    all: counts.all,
    states: (def?.states ?? []).map((state) => ({
      state,
      count: counts.byState.get(state) ?? 0,
    })),
    late: counts.late,
    ...(thisMonth === undefined
      ? {}
      : {
          thisMonth: counts.thisMonth,
          month: thisMonth.month,
        }),
  };
});

/** This month in the owner's zone, as a spent window: what Expenses' month tab asks. */
const monthWindow = Effect.fn("AvalonWork.monthWindow")(function* (orgId: AvalonOrgId, at: number) {
  const zone = yield* ownerZone(orgId).pipe(workFailure);
  const month = monthOf(dayIn(at, zone));
  const first = `${month}-01`;
  // From the company's midnight, as Money's home counts the month: a day can run 23 or 25 hours.
  const fromAt = startOfDay(first, zone);
  const toAt = startOfDay(`${shiftMonth(month, 1)}-01`, zone);
  return { month, from: first, to: dayIn(toAt - 1, zone), fromAt, toAt };
});

/** Per client: how many entries, what is owed, and of that what is overdue as Money counts it. */
const partyTotalsOf = Effect.fn("AvalonWork.partyTotals")(function* (
  orgId: AvalonOrgId,
  list: string,
  filter: QueryInput,
) {
  const records = yield* AvalonRecords;
  // Every client's figures before one cap, so a client shown has all of its overdue.
  const owed = yield* records.totals(orgId, filter, "party", true, true);
  if (owed.withheld === true) return undefined;
  const late = yield* records.totals(
    orgId,
    { ...filter, late: true, ...(list === "invoices" ? { kept: true } : {}) },
    "party",
    false,
    true,
  );
  const overdue = new Map((late.groups ?? []).map((group) => [group.group, group.owed ?? []]));
  // The cap and its count are of named clients; entries with none are one bucket of their own.
  const named = (owed.groups ?? []).filter((group) => group.group !== null);
  const shown = [
    ...named.slice(0, PARTIES_SHOWN),
    ...(owed.groups ?? []).filter((group) => group.group === null),
  ];
  const omitted = named.length - Math.min(named.length, PARTIES_SHOWN);
  const ids = shown.flatMap((group) => (group.group === null ? [] : [group.group]));
  const sql = yield* SqlClient.SqlClient;
  const titled =
    ids.length === 0
      ? []
      : yield* sql<{ id: string; key: string; title: string }>`SELECT record_id AS id, key, title
          FROM avalon_records WHERE org_id = ${orgId} AND record_id IN ${sql.in(ids)}
          ORDER BY record_id`.pipe(workFailure);
  const refs = new Map(titled.map((one) => [one.id, { key: one.key, title: one.title }]));
  const parties = shown.flatMap((group) => {
    const party = group.group === null ? null : refs.get(group.group);
    if (party === undefined) return [];
    return [
      {
        party,
        count: group.count,
        owed: group.owed ?? [],
        overdue: overdue.get(group.group) ?? [],
      },
    ];
  });
  return { parties, omitted };
});

/** Clients a list's first page carries; `partiesOmitted` counts the rest. */
const PARTIES_SHOWN = 50;

/**
 * For the invoice rows shown: when an issued one with no due date of its own falls due by its
 * client's terms, and the day a paid one was paid.
 */
const invoiceDaysOf = (rows: ReadonlyArray<RecordRow>, shown: ReadonlySet<string>) =>
  rows.flatMap((row) => {
    if (row.registerId !== "invoices" || !shown.has(row.key)) return [];
    const dueAt =
      row.dueAt === null && row.invoiceDueAt !== undefined && row.invoiceDueAt !== null
        ? iso(row.invoiceDueAt)
        : undefined;
    const paidOn = row.paidOn ?? undefined;
    const credited =
      row.state === "done" &&
      paidOn === undefined &&
      row.paidOn !== undefined &&
      (row.credited ?? 0) > 0;
    if (dueAt === undefined && paidOn === undefined && !credited) return [];
    return [
      {
        key: row.key,
        ...(dueAt === undefined ? {} : { dueAt }),
        ...(paidOn === undefined ? {} : { paidOn }),
        ...(credited ? { credited: true as const } : {}),
      },
    ];
  });

/** For the bank list's rows only: the entries each explained one links. */
const matchesOf = Effect.fn("AvalonWork.matches")(function* (
  orgId: AvalonOrgId,
  list: string | undefined,
  rows: ReadonlyArray<RecordRow>,
) {
  const bank = yield* findBankList(orgId).pipe(workFailure);
  if (bank === undefined || list !== bank.id) return undefined;
  const found = yield* bankMatches(
    orgId,
    rows.filter((row) => row.state === "done").map((row) => row.recordId),
  ).pipe(workFailure);
  const keys = new Map(rows.map((row) => [row.recordId, row.key]));
  const grouped = new Map<string, Array<{ key: string; title: string }>>();
  for (const one of found) {
    const to = grouped.get(one.bank) ?? [];
    to.push({ key: one.key, title: one.title });
    grouped.set(one.bank, to);
  }
  return [...grouped].flatMap(([id, to]) => {
    const key = keys.get(id);
    return key === undefined ? [] : [{ key, to }];
  });
});

/**
 * Entries as `list` shows them to this viewer, `late` judged at `at`: what they may do to each,
 * and for a teammate only what `teamRecordIn` keeps. The live stream sends rows built here too.
 */
export const shownRecords = Effect.fn("AvalonWork.shownRecords")(function* (
  viewer: Viewer,
  orgId: AvalonOrgId,
  rows: ReadonlyArray<RecordRow>,
  at: number,
) {
  const onProjects = yield* onIds(viewer);
  const shown = rows.map((row) => ({ row, record: toRecord(row, at) }));
  const can = yield* cansOf(
    viewer,
    orgId,
    shown.map(({ row, record }) => ({ ...record, registerId: row.registerId })),
  );
  const projects = viewer.teammate
    ? yield* teamVisible(orgId, viewer.person.personId, [
        ...new Set(
          shown.flatMap(({ record }) => (record.project ? [record.project.recordId] : [])),
        ),
      ]).pipe(workFailure)
    : new Set<string>();
  const parties = [
    ...new Set(shown.flatMap(({ record }) => (record.party ? [record.party.recordId] : []))),
  ];
  const clients = viewer.teammate
    ? yield* teamClients(orgId, viewer.person.personId, parties).pipe(workFailure)
    : new Set<string>();
  const named = viewer.teammate
    ? yield* taskClients(orgId, viewer.person.personId, parties).pipe(workFailure)
    : new Set<string>();
  const clientsOff =
    shown.some(
      ({ row, record }) => row.registerId === "work" && (record.party || record.project),
    ) && !(yield* sectionOnFor(orgId, "clients").pipe(workFailure));
  const views = new Map<string, Effect.Success<ReturnType<typeof memberList>>>();
  const withSteps = new Set<string>();
  if (!viewer.teammate) {
    for (const id of new Set(
      rows
        .filter((row) => row.stepsJson !== null && !isBuiltIn(row.registerId))
        .map((row) => row.registerId),
    )) {
      if ((yield* listDef(orgId, id).pipe(workFailure))?.steps) withSteps.add(id);
    }
  }
  if (viewer.teammate) {
    for (const id of new Set(rows.map((row) => row.registerId))) {
      if (TEAM_LIST_RESERVED.includes(id)) continue;
      const def = yield* listDef(orgId, id).pipe(workFailure);
      if (def?.steps) withSteps.add(id);
      views.set(
        id,
        def
          ? yield* memberList(
              orgId,
              viewer.person.personId,
              def,
              rows.filter((r) => r.registerId === id).map((r) => parseFields(r.fieldsJson)),
            ).pipe(workFailure)
          : null,
      );
    }
  }
  const discussions = yield* taskDiscussionSummaries(orgId, viewer.person.personId, rows, {
    includeEmpty: false,
  }).pipe(workFailure);
  return shown
    .filter(({ row }) => views.get(row.registerId) !== null)
    .map(({ row, record: whole }): AvalonRecord => {
      // Only the task's own sheet sets a repeat or links, so its rows don't carry the answers.
      const { repeat: _repeat, links: _links, ...rowCan } = can(whole.recordId);
      const discussion = discussions.get(whole.recordId);
      const steps = withSteps.has(row.registerId) ? registerChecklist(row).steps : undefined;
      const record = {
        ...whole,
        ...(steps && { steps }),
        can: rowCan,
        ...(discussion === undefined ? {} : { discussion }),
      };
      if (clientsOff && row.registerId === "work") {
        const { party: _party, project: _project, ...task } = record;
        if (viewer.teammate && plainTask(row, onProjects))
          return teamRecordIn(task, projects, clients);
        return task;
      }
      if (viewer.teammate && plainTask(row, onProjects))
        return teamRecordIn(record, projects, clients);
      if (viewer.teammate && row.registerId === "work") return withClient(record, named);
      const own =
        viewer.teammate && !MONEY_LISTS.includes(row.registerId)
          ? withClient(record, named)
          : record;
      const fields = isBuiltIn(row.registerId) ? {} : parseFields(row.fieldsJson);
      const view = views.get(row.registerId);
      const entry = listEntryFor(
        Object.keys(fields).length === 0 ? own : { ...own, fields },
        row.registerId,
        view?.def,
        row.listMoneyVisible !== 0,
      );
      return view?.project ? view.project(entry) : entry;
    });
});

/** A client's terms and tax details: the owner level's, now and in its changes. */
const OWNERS_CLIENT_FIELDS: ReadonlySet<string> = new Set([
  "terms",
  "gstin",
  "placeOfSupply",
  "accountsForTax",
]);

/**
 * An entry read whole, naming its client only while this person may see it (`taskClients`). Money's
 * own lists always say whose they are.
 */
const withClient = <A extends { readonly party?: { readonly recordId: string } | undefined }>(
  record: A,
  named: ReadonlySet<string>,
) => {
  if (record.party === undefined || named.has(record.party.recordId)) return record;
  const { party: _party, ...rest } = record;
  return rest;
};

/** An entry's sheet read whole: its client, now and in its changes, only where `taskClients` names it. */
/** A teammate's history leaves out which milestone a task moved to: it may be one they can't open. */
const withoutMilestoneLinks = (detail: AvalonRecordDetail): AvalonRecordDetail => ({
  ...detail,
  changes: detail.changes.flatMap((change) => {
    const fields = change.fields.filter((one) => one.field !== "milestone");
    return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
  }),
});

const clientShown = Effect.fn("AvalonWork.clientShown")(function* (
  detail: AvalonRecordDetail,
  personId: AvalonPersonId,
) {
  const keys = detail.changes.flatMap((change) =>
    change.fields.flatMap((field) =>
      field.field === "party" ? [field.from, field.to].filter((one) => one !== null) : [],
    ),
  );
  const named = yield* taskClients(detail.orgId, personId, [
    ...(detail.party === undefined ? [] : [detail.party.recordId]),
    ...keys,
  ]).pipe(workFailure);
  const shown = (value: string | null) => value === null || named.has(value);
  return {
    ...withClient(detail, named),
    changes: detail.changes.flatMap((change) => {
      const fields = change.fields.filter(
        (field) => field.field !== "party" || (shown(field.from) && shown(field.to)),
      );
      return change.kind === "updated" && fields.length === 0 ? [] : [{ ...change, fields }];
    }),
  };
});

const listTotals = ({ counted: _counted, groups, ...sums }: Totals) => ({
  ...sums,
  groups: groups ?? [],
});

const found = Effect.fn("AvalonWork.found")(function* (
  orgId: AvalonOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
) {
  const records = yield* AvalonRecords;
  const row =
    "key" in ref ? yield* records.get(orgId, ref.key) : yield* records.getById(orgId, ref.recordId);
  if (row === undefined) return yield* notFound("key" in ref ? ref.key : "with that id");
  return row;
});

export { found };
/** With a coding agent's connection, also only an entry its key reaches; any other is unknown. */
/** The most of a task's history one sheet reads, past which older changes go uncounted. */
const AVALON_TASK_HISTORY_READ_MAX = 1_000;

/** The newest page of a sheet's changes, before `beforeSeq` when given, and how many precede it. */
const changesPageOf = <A extends Pick<AvalonRecordDetail, "changes">>(
  read: A,
  beforeSeq: number | undefined,
): A & Pick<AvalonRecordDetail, "olderChanges"> => {
  const before =
    beforeSeq === undefined ? read.changes : read.changes.filter((one) => one.seq < beforeSeq);
  const changes = before.slice(0, AVALON_RECORD_CHANGES_CAP);
  const older = before.length - changes.length;
  return { ...read, changes, ...(older === 0 ? {} : { olderChanges: older }) };
};

export const get = Effect.fn("AvalonWork.get")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkGetInput,
  connection?: CodingAgentConnection,
) {
  if (connection === undefined)
    return yield* getAs(
      yield* viewerOf(people, input.orgId),
      input,
      undefined,
      input.changesBeforeSeq,
    );
  return yield* throughConnection(people, connection, input.orgId, (viewer) =>
    getAs(viewer, input, connection, input.changesBeforeSeq),
  );
});

export const looked = Effect.fn("AvalonWork.looked")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkLookedInput,
) {
  if ((yield* CodingAgentCall) !== undefined) return yield* notFound("with that id");
  const sql = yield* SqlClient.SqlClient;
  const upTo = yield* millis(input.upTo, "upTo");
  yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const { person, teammate } = yield* viewerOf(people, input.orgId);
        yield* Looks.look(
          input.orgId,
          person.personId,
          input.recordId,
          upTo,
          teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL,
        );
      }),
    )
    .pipe(workFailure);
  return {};
});

const getAs = Effect.fn("AvalonWork.getAs")(function* (
  viewer: Viewer,
  input: AvalonWorkGetInput,
  connection?: CodingAgentConnection,
  /** Only its changes before this one, for the next page of its history. */
  changesBeforeSeq?: number,
) {
  const records = yield* AvalonRecords;
  const seq = viewer.teammate
    ? yield* teamSeq(input.orgId, viewer.person.personId).pipe(workFailure)
    : undefined;
  const row = yield* found(input.orgId, input);
  if (
    connection !== undefined &&
    !(yield* connectionReaches(connection, row.recordId).pipe(workFailure))
  )
    return yield* notFound("key" in input ? input.key : "with that id");
  const people = [viewer.person.personId];
  const projectHistory =
    row.registerId === "projects" &&
    viewer.teammate &&
    !(yield* seesProjectTerms(input.orgId, viewerOfPeople(people)).pipe(workFailure))
      ? "team"
      : undefined;
  // A task's sheet reads its whole history as this viewer may see it, then sends one page and how
  // many came before it: a count off the raw rows would differ from what a teammate is shown.
  const task = row.registerId === "work";
  const read = yield* shownTo(
    viewer,
    yield* records.detail(
      row,
      task ? AVALON_TASK_HISTORY_READ_MAX : AVALON_RECORD_CHANGES_CAP,
      projectHistory,
    ),
    row,
    input,
    seq,
  );
  const shown = task ? changesPageOf(read, changesBeforeSeq) : read;
  const audience = viewer.teammate ? viewerOfPeople(people) : AVALON_OWNER_LEVEL;
  const { milestone, tasks } = yield* milestoneLinks(row, audience).pipe(workFailure);
  const screen = connection === undefined && (yield* CodingAgentCall) === undefined;
  const links =
    screen &&
    row.projectId !== null &&
    shown.can?.edit === true &&
    (task || (row.registerId === "milestones" && row.state === "open"));
  const linked = [
    ...(milestone === undefined ? [] : [milestone.recordId]),
    ...(tasks ?? []).map((task) => task.recordId),
  ];
  const now = yield* Clock.currentTimeMillis;
  // A teammate reads a task's milestone where they read its project, and only tasks they see.
  const team = viewer.teammate && linked.length > 0;
  const onProjects = team || (links && viewer.teammate) ? yield* onIds(viewer) : new Set<string>();
  const seen = team
    ? yield* teamVisible(input.orgId, viewer.person.personId, linked).pipe(workFailure)
    : undefined;
  const sees = (recordId: string) => seen === undefined || seen.has(recordId);
  const linkedTasks = tasks?.filter((task) => sees(task.recordId));
  const progress =
    tasks?.length === 100
      ? (yield* milestonesOf(input.orgId, { recordId: row.recordId }, now, audience).pipe(
          workFailure,
        ))[0]
      : undefined;
  const fields = parseFields(row.fieldsJson);
  const canLink =
    links &&
    (!viewer.teammate || (row.projectId !== null && onProjects.has(row.projectId))) &&
    (!task ||
      fieldText(fields, "milestone") === null ||
      (milestone !== undefined && sees(milestone.recordId)));
  const mark = screen
    ? yield* Looks.lookedAt(input.orgId, viewer.person.personId, row.recordId).pipe(workFailure)
    : undefined;
  return {
    ...shown,
    ...(mark === undefined ? {} : { lookedAt: mark === null ? null : iso(mark) }),
    ...(milestone === undefined ||
    !sees(milestone.recordId) ||
    (viewer.teammate && plainTask(row, onProjects))
      ? {}
      : {
          milestone,
          ...(fields.automaticMilestone === "true" ? { automaticMilestone: true as const } : {}),
        }),
    ...(canLink && milestone !== undefined ? { milestoneChoices: [] } : {}),
    ...(linkedTasks === undefined
      ? {}
      : {
          milestoneProgress: {
            done: progress?.done ?? linkedTasks.filter((task) => task.state === "done").length,
            total: progress?.total ?? linkedTasks.filter((task) => task.state !== "dropped").length,
          },
          tasks: linkedTasks.map((task) =>
            viewer.teammate && plainTask(task, onProjects)
              ? teamRecord(toRecord(task, now))
              : toRecord(task, now),
          ),
        }),
  };
});

/**
 * An entry's sheet for this viewer; one a teammate may not see fails as an unknown one does. A
 * teammate's sheet carries their own change number, read no later than the sheet (`seq`) or now.
 */
const shownTo = Effect.fn("AvalonWork.shownTo")(function* (
  viewer: Viewer,
  read: Effect.Success<ReturnType<AvalonRecords["Service"]["detail"]>>,
  row: RecordRow,
  ref: { readonly key: string } | { readonly recordId: string },
  seq?: number,
  /** Their own write just made it private: they saw it until then, so the answer still reads. */
  justHidden = false,
) {
  const access = viewer.teammate
    ? yield* recordFieldAccess(
        read.orgId,
        viewerOfPeople([viewer.person.personId]),
        read.recordId,
      ).pipe(workFailure)
    : undefined;
  if (viewer.teammate && access === undefined && !justHidden)
    return yield* notFound("key" in ref ? ref.key : "with that id");
  const custom = viewer.teammate && !TEAM_LIST_RESERVED.includes(row.registerId);
  const def = custom ? yield* listDef(read.orgId, row.registerId).pipe(workFailure) : undefined;
  const view = def
    ? yield* memberList(read.orgId, viewer.person.personId, def, [read.fields ?? {}]).pipe(
        workFailure,
      )
    : undefined;
  if (custom && !view) return yield* notFound(row.key);
  const { credited: _credited, ...uncredited } = read;
  const entry =
    custom && access?.full !== 1 ? listEntryFor(uncredited, row.registerId, def, false) : read;
  const safe = view?.project ? view.project(entry) : entry;
  const detail = yield* chatLinksFor(read.orgId, viewer.person.personId, {
    ...safe,
    changes:
      row.registerId !== "work"
        ? (safe.changes ?? [])
        : (safe.changes ?? []).map((change) => ({
            ...change,
            // The typed source is projected separately by fromsOf, including its message visibility check.
            fields: change.fields.filter((field) => field.field !== "from"),
          })),
  }).pipe(
    Effect.flatMap((linked) =>
      afterReadingFor(read.orgId, !viewer.teammate, linked, viewer.person.personId),
    ),
    workFailure,
  );
  const offered = (yield* cansOf(viewer, detail.orgId, [
    { ...detail, registerId: row.registerId },
  ]))(detail.recordId);
  const can =
    row.category === "obligation" && !isClosed(row.state) && offered.states.includes("dropped")
      ? { ...offered, undoPromise: true as const }
      : offered;
  const back =
    row.registerId === "work"
      ? yield* toldWhenBack(detail.orgId, detail.recordId, detail.owner).pipe(workFailure)
      : undefined;
  const discussion =
    row.registerId === "work"
      ? (yield* taskDiscussionSummaries(detail.orgId, viewer.person.personId, [row], {
          includeEmpty: true,
        }).pipe(workFailure)).get(detail.recordId)
      : undefined;
  const from =
    detail.category === "obligation"
      ? (yield* fromsOf(detail.orgId, [detail.recordId], [viewer.person.personId]).pipe(
          workFailure,
        )).get(detail.recordId)
      : undefined;
  const extras = {
    ...(from === undefined ? {} : { from }),
    ...(discussion === undefined ? {} : { discussion }),
    ...(back === undefined ? {} : { toldWhenBack: back }),
    ...(yield* sheetExtras(detail.orgId, viewer, detail).pipe(workFailure)),
    ...(yield* linkedFromOf(
      detail.orgId,
      detail.recordId,
      viewer.teammate ? viewerOfPeople([viewer.person.personId]) : AVALON_OWNER_LEVEL,
    ).pipe(workFailure)),
  };
  if (!viewer.teammate) {
    const offer = yield* creditForInvoice(read.orgId, row).pipe(workFailure);
    return {
      ...detail,
      ...extras,
      can,
      ...(offer === undefined
        ? {}
        : {
            creditOffer: { receipt: offer.key, amount: offer.amount, receivedOn: offer.receivedOn },
          }),
    };
  }
  const { personId } = viewer.person;
  const number = seq ?? (yield* teamSeq(detail.orgId, personId).pipe(workFailure));
  const whole = !plainTask(row, yield* onIds(viewer));
  const party = whole && (row.registerId === "clients" || row.registerId === "contacts");
  const clientsOn = party && (yield* allSeeClients(detail.orgId, [personId]).pipe(workFailure));
  // Without Clients, a client or contact is its name, as their Clients page shows it
  // (`Clients.party`); with it, a client's terms and tax details stay the owner's.
  const { fields: _fields, ...unfielded } = detail;
  const shown = !party
    ? detail
    : !clientsOn
      ? { ...unfielded, notes: "", links: [], changes: [] }
      : row.registerId === "clients"
        ? {
            ...unfielded,
            changes: detail.changes.flatMap((change) => {
              const fields = change.fields.filter((one) => !OWNERS_CLIENT_FIELDS.has(one.field));
              return change.kind === "updated" && fields.length === 0
                ? []
                : [{ ...change, fields }];
            }),
          }
        : detail;
  const sheet = yield* teamDetail(
    whole && row.registerId === "work"
      ? withoutMilestoneLinks(yield* clientShown(shown, personId))
      : whole && !MONEY_LISTS.includes(row.registerId)
        ? yield* clientShown(shown, personId)
        : shown,
    personId,
    number,
    whole,
  ).pipe(workFailure);
  const valued =
    row.registerId !== "deals" ||
    dealValueSeen(yield* dealValuesSeen(detail.orgId, viewerOfPeople([personId])), row);
  const { value: _value, ...unvalued } = sheet.fields ?? {};
  return {
    ...sheet,
    ...(valued || sheet.fields === undefined ? {} : { fields: unvalued }),
    changes: sheet.changes.flatMap((change) => {
      if (valued) return [keyNamedFor(viewer, change)];
      const fields = change.fields.filter((one) => one.field !== "value");
      return change.kind === "updated" && fields.length === 0
        ? []
        : [keyNamedFor(viewer, { ...change, fields })];
    }),
    ...extras,
    can,
  };
});

type Counts = { open: number; doing: number; waiting: number; late: number; dueThisWeek: number };
export const summary = Effect.fn("AvalonWork.summary")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: { readonly orgId: AvalonOrgId },
) {
  return yield* summaryOf(yield* viewerOf(people, input.orgId), input);
});

/** `summary` for a viewer already read; an owner-level one counts the same for every such person. */
// oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- `viewer` is `viewerOf`'s, applied as `team`
export const summaryOf = Effect.fn("AvalonWork.summaryOf")(function* (
  viewer: Viewer,
  input: { readonly orgId: AvalonOrgId },
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  const now = yield* Clock.currentTimeMillis;
  // Read before the counts, so a change landing meanwhile reads as newer than them.
  const seq = viewer.teammate
    ? yield* teamSeq(input.orgId, viewer.person.personId).pipe(workFailure)
    : yield* records.seq(input.orgId);
  const team = viewer.teammate ? personSees(sql, viewer.person.personId) : sql`1 = 1`;
  const [closed] = yield* sql<{ closed: number }>`SELECT COUNT(*) AS closed FROM avalon_records r
    WHERE r.org_id = ${input.orgId} AND r.register_id = 'work' AND r.state IN ('done', 'dropped')
      AND NOT ${mistakenPromise(sql)} AND ${team}`.pipe(Effect.mapError(() => unavailable));
  const rows = yield* sql<{ ownerKind: string; ownerId: string } & Counts>`
    SELECT r.owner_kind AS "ownerKind", r.owner_id AS "ownerId", COUNT(*) AS open,
      SUM(r.state = 'doing') AS doing, SUM(r.state = 'waiting') AS waiting,
      SUM(r.due_at IS NOT NULL AND r.due_at < ${now}) AS late,
      SUM(r.due_at IS NOT NULL AND r.due_at >= ${now} AND r.due_at < ${now + WEEK_MS}) AS "dueThisWeek"
    FROM avalon_records r WHERE r.org_id = ${stableBinding(sql, input.orgId)} AND r.register_id = 'work'
      AND r.state NOT IN ('done', 'dropped') AND ${team}
    GROUP BY r.owner_kind, r.owner_id ORDER BY COUNT(*) DESC, r.owner_kind, r.owner_id`.pipe(
    Effect.mapError(() => unavailable),
  );
  const zero: Counts = { open: 0, doing: 0, waiting: 0, late: 0, dueThisWeek: 0 };
  const owners = rows.flatMap((row) => {
    const owner = principal(row.ownerKind, row.ownerId);
    return owner === null
      ? []
      : [
          {
            owner,
            open: row.open,
            doing: row.doing,
            waiting: row.waiting,
            late: row.late,
            dueThisWeek: row.dueThisWeek,
          },
        ];
  });
  const total = owners.reduce(
    (sum, row) => ({
      open: sum.open + row.open,
      doing: sum.doing + row.doing,
      waiting: sum.waiting + row.waiting,
      late: sum.late + row.late,
      dueThisWeek: sum.dueThisWeek + row.dueThisWeek,
    }),
    zero,
  );
  // Clients' and projects' counts are the owner's: they add up work a teammate can't see.
  const groups =
    viewer.teammate || !(yield* sectionOnFor(input.orgId, "clients").pipe(workFailure))
      ? { parties: [], projects: [] }
      : yield* summaryGroups(input.orgId, now).pipe(Effect.mapError(() => unavailable));
  return {
    ...total,
    closed: closed?.closed ?? 0,
    owners,
    parties: groups.parties,
    projects: groups.projects,
    seq,
    asOf: iso(now),
  } satisfies AvalonWorkSummary;
});

/** The owner's own words, so it is confirmed; given to a lead, it is an instruction to do it. */
export const create = Effect.fn("AvalonWork.create")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkCreateInput &
    Pick<AvalonWorkUpdateInput, "listCategory" | "amount" | "dateAt" | "dateAllDay" | "sensitive">,
  connection?: CodingAgentConnection,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const records = yield* AvalonRecords;
  const dueAt =
    input.dueAt === undefined ? null : yield* dueMillis(input.orgId, input.dueAt, input.dueAllDay);
  const named = yield* refId(viewer, input.orgId, input.party, "clients");
  const deal =
    input.deal === undefined
      ? undefined
      : yield* dealFor(
          input.orgId,
          input.deal,
          named,
          viewer.teammate ? [viewer.person.personId] : [],
        ).pipe(workFailure);
  const partyId = named ?? deal?.partyId ?? undefined;
  // What a client owes us is chased by whoever looks after them (`theirsHolder`).
  const holder =
    input.owner === undefined &&
    input.side === "theirs" &&
    input.category === "obligation" &&
    typeof partyId === "string"
      ? yield* theirsHolder(input.orgId, partyId, deal).pipe(workFailure)
      : undefined;
  const owner: AvalonWorkPrincipal = input.owner ??
    holder ?? { _tag: "person", personId: person.personId };
  const from =
    input.from === undefined
      ? undefined
      : yield* checkedFrom(input.orgId, partyId, input.from, person).pipe(workFailure);
  const projectId = yield* refId(viewer, input.orgId, input.project, "projects");
  const custom = input.list === "milestones" ? undefined : input.list;
  if (custom === undefined && input.fields !== undefined) return yield* TEAM_REFUSED;
  const milestone = input.list === "milestones";
  if (milestone && (projectId === undefined || projectId === null))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message:
        "A milestone belongs to a project, and only the owner level or someone on it adds one.",
    });
  // Before anything about the task is read, so its outcome turns on the agent alone.
  if (viewer.teammate) yield* teamAgent(person, owner);
  const write = Effect.fn("AvalonWork.createWrite")(function* (viewer: Viewer) {
    if (custom !== undefined && !(yield* teamLists(input.orgId).pipe(workFailure)).has(custom)) {
      if ((yield* listDef(input.orgId, custom).pipe(workFailure))?.team === true)
        return yield* TEAM_REFUSED;
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: 'Expected "milestones" | undefined\n  at ["list"]',
      });
    }
    if (custom !== undefined && input.fields !== undefined)
      yield* ownFiles(person, "{}", input.fields).pipe(workFailure);
    const writer = writerOf(viewer);
    const { row, created } = yield* records.create(
      input.orgId,
      connection === undefined ? writer : { ...writer, codingAgentKey: connection.sessionId },
      {
        // A teammate's requests have their own keys, so a retry never finds someone else's entry.
        originKey: viewer.teammate
          ? `member:${person.personId}:${input.clientRequestId}`
          : `owner:${input.clientRequestId}`,
        requestHash: requestHashOf(input),
        ...(input.list === undefined ? {} : { list: input.list }),
        title: input.title,
        owner,
        dueAt,
        dueAllDay: input.dueAllDay === true,
        ...(input.notes === undefined ? {} : { notes: input.notes }),
        ...(input.sensitive === true ? { sensitive: true } : {}),
        ...(input.category === undefined ? {} : { category: input.category }),
        ...(custom && input.listCategory != null ? { category: input.listCategory } : {}),
        ...(custom && input.amount != null ? { amount: input.amount } : {}),
        ...(custom && input.dateAt != null
          ? {
              dateAt: yield* dueMillis(input.orgId, input.dateAt, input.dateAllDay),
              dateAllDay: input.dateAllDay === true,
            }
          : {}),
        ...(partyId === undefined ? {} : { partyId }),
        ...(projectId === undefined ? {} : { projectId }),
        ...(input.side === undefined ? {} : { side: input.side }),
        ...(input.repo === undefined ? {} : { repo: input.repo }),
        ...(input.repeat === undefined || milestone ? {} : { repeat: input.repeat }),
        ...(input.steps === undefined
          ? {}
          : { steps: input.steps.map((title) => ({ title, done: false })) }),
        ...(input.urgent === undefined ? {} : { urgent: input.urgent }),
        ...(input.fields === undefined &&
        (from === undefined || milestone) &&
        input.alsoOn === undefined
          ? {}
          : {
              fields: {
                ...input.fields,
                ...(from === undefined || milestone ? {} : { from }),
                ...(input.alsoOn === undefined ? {} : { alsoOn: input.alsoOn.map(principalText) }),
              },
            }),
        ...(deal === undefined || milestone ? {} : { links: [dealLink(deal)] }),
      },
    );
    // New entries start in the default state, but their fields can already match an action.
    // Project the actual row (including computed conditions) before the create transaction commits.
    if (created && custom !== undefined && input.fields) {
      const def = yield* listDef(input.orgId, custom).pipe(workFailure);
      const audience = viewer.teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL;
      if (
        def &&
        (yield* governedTransition(input.orgId, audience, def, row.key, input).pipe(workFailure))
      )
        return yield* new AvalonChatError({
          reason: "invalid_state",
          message: "Use the list action for this change.",
        });
    }
    return {
      row,
      shown: yield* shownTo(
        viewer,
        yield* records.detail(row, AVALON_RECORD_CHANGES_CAP),
        row,
        row,
      ),
    };
  });
  const { row, shown } = yield* custom === undefined || connection !== undefined
    ? keyedWrite(viewer, connection, write)
    : (yield* SqlClient.SqlClient).withTransaction(write(viewer)).pipe(workFailure);
  yield* tellMoved(person, undefined, row);
  return shown;
});

/** A closed entry is refused: reopen it first. Taking it back (`to: null`) returns it to the owner. */
export const assign = Effect.fn("AvalonWork.assign")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkAssignInput,
  connection?: CodingAgentConnection,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const to: AvalonWorkPrincipal = input.to ?? { _tag: "person", personId: person.personId };
  if (!viewer.teammate) yield* inList(input.orgId, input.key, "work");
  const records = yield* AvalonRecords;
  // Read only to word the notices once the write is through; it decides nothing.
  const before = yield* records.get(input.orgId, input.key);
  const shown = yield* change(viewer, input.orgId, input.key, { owner: to }, input.rev, connection);
  yield* tellMoved(person, before, yield* records.get(input.orgId, input.key));
  return shown;
});

/**
 * Someone gives or takes a task on their own screen: its holders see it on Tasks and hear it in
 * one banner (`tellOnTasks`), in no chat. The write already committed, so a failure fails nothing.
 */
export const tellMoved = (
  person: PersonIdentity,
  before: RecordRow | undefined,
  after: RecordRow | undefined,
) =>
  after === undefined
    ? Effect.void
    : tellOnScreen(person, `${after.recordId}:${after.rev}`, movedNotices(before, after));
export const tellOnScreen = Effect.fn("AvalonWork.tellOnScreen")(
  function* (person: PersonIdentity, change: string, all: ReadonlyArray<AssignNotice>) {
    const notices = all.filter(
      (notice) => notice.personId !== person.personId || notice.kind === "tookOff",
    );
    if (notices.length === 0) return;
    yield* tellOnTasks(
      {
        orgId: person.orgId,
        personId: person.personId,
        agentId: yield* theTeamAgent(person.orgId),
        change: `screen:${change}`,
      },
      notices,
    );
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon couldn't tell people about their tasks", cause),
  ),
);

/** Asks a person holding a task where it stands, once a day per task (`workMoves.nudge`). */
export const nudge = Effect.fn("AvalonWork.nudge")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkNudgeInput,
) {
  return yield* nudgeHolder(yield* viewerOf(people, input.orgId), input);
});

/** The holder gives the task back to whoever gave it to them; it may then be out of their view. */
export const handBack = Effect.fn("AvalonWork.handBack")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkHandBackInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const records = yield* AvalonRecords;
  const holder: AvalonWorkPrincipal = { _tag: "person", personId: viewer.person.personId };
  const row = yield* asViewer(
    viewer,
    records.handBack(input.orgId, writerOf(viewer), input.key, holder, input.note ?? null),
  );
  const to = toRecord(row, yield* Clock.currentTimeMillis).owner;
  // An agent it goes back to is woken by the write; a person sees it on Tasks.
  if (to._tag === "person" && !isSuggestion(row))
    yield* tellOnScreen(viewer.person, `${row.recordId}:${row.rev}`, [
      { personId: to.personId, kind: "returned", row, why: input.note ?? null },
    ]);
  return { key: row.key, to };
});

const OPEN_STATES = ["open", "doing", "waiting"];

/**
 * Gives every open task `from` holds to `to`, each as one reassignment (`assign`), and tells each
 * person once for all of them. A task the write refuses this caller stays and is counted.
 */
export const handOver = Effect.fn("AvalonWork.handOver")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkHandOverInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const fromId = principalId(input.from);
  if (viewer.teammate && !(input.from._tag === "person" && fromId === person.personId))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only an owner gives someone else's tasks away.",
    });
  const sql = yield* SqlClient.SqlClient;
  // oxlint-disable-next-line t3code/avalon-viewer-scoped-reads -- the holder's own tasks, or an owner-level caller's
  const held = yield* sql<{ key: string }>`SELECT key FROM avalon_records r
    WHERE org_id = ${input.orgId} AND register_id = 'work' AND owner_kind = ${input.from._tag}
      AND owner_id = ${fromId} AND state IN ${sql.in(OPEN_STATES)}
      ${input.keys === undefined ? sql`` : sql`AND key IN ${sql.in(input.keys.length === 0 ? [""] : input.keys)}`}
    ORDER BY key`.pipe(workFailure);
  // The count comes before anyone is chosen, so it names no receiver to check.
  if (input.dryRun === true) return { keys: held.map((row) => row.key), kept: 0 };
  if (samePrincipal(input.to, input.from))
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "Choose someone else to give them to.",
    });
  const records = yield* AvalonRecords;
  const moved: Array<string> = [];
  const notices: Array<AssignNotice> = [];
  let kept = 0;
  for (const { key } of held) {
    const before = yield* records.get(input.orgId, key);
    const outcome = yield* Effect.result(
      change(viewer, input.orgId, key, { owner: input.to }, undefined),
    );
    if (outcome._tag === "Failure") {
      if (outcome.failure.reason !== "not_allowed" && outcome.failure.reason !== "invalid_state")
        return yield* outcome.failure;
      kept += 1;
      continue;
    }
    moved.push(key);
    const after = yield* records.get(input.orgId, key);
    if (after !== undefined) notices.push(...movedNotices(before, after));
  }
  if (moved.length > 0)
    yield* tellOnScreen(
      person,
      `handover:${input.from._tag}:${fromId}:${moved.join(",")}`,
      notices,
    );
  return { keys: moved, kept };
});

/**
 * With a coding agent's connection, only a task its key reaches, as the person's screen may change
 * it; the change is marked with the key.
 */
/** The change a person's Work screen asks for, as the repository takes it. */
const patchOf = Effect.fn("AvalonWork.patchOf")(function* (
  viewer: Viewer,
  input: Omit<AvalonWorkUpdateInput, "rev">,
) {
  const due: Patch =
    input.dueAt === undefined
      ? input.dueAllDay === undefined
        ? {}
        : { dueAllDay: input.dueAllDay }
      : input.dueAt === null
        ? { dueAt: null, dueAllDay: false }
        : {
            dueAt: yield* dueMillis(input.orgId, input.dueAt, input.dueAllDay),
            dueAllDay: input.dueAllDay === true,
          };
  const partyId = yield* refId(viewer, input.orgId, input.party, "clients");
  const projectId = yield* refId(viewer, input.orgId, input.project, "projects");
  const patch: Patch = {
    ...(input.listCategory === undefined ? {} : { category: input.listCategory }),
    ...(input.fields === undefined ? {} : { fields: input.fields }),
    ...(input.title === undefined ? {} : { title: input.title }),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
    ...(input.state === undefined ? {} : { state: input.state }),
    ...(input.mistaken ? { mistaken: true as const } : {}),
    ...(input.waitingOn === undefined ? {} : { waitingOn: input.waitingOn }),
    ...(input.category === undefined ? {} : { category: input.category }),
    ...(partyId === undefined ? {} : { partyId }),
    ...(projectId === undefined ? {} : { projectId }),
    ...(input.side === undefined ? {} : { side: input.side }),
    ...(input.repo === undefined ? {} : { repo: input.repo }),
    ...(input.sensitive === undefined ? {} : { sensitive: input.sensitive }),
    ...(input.amount === undefined ? {} : { amount: input.amount }),
    ...(input.amountConfirmed === false ? { askSlip: true } : {}),
    ...(input.repeat === undefined ? {} : { repeat: input.repeat }),
    ...(input.steps === undefined ? {} : { steps: input.steps }),
    ...(input.urgent === undefined ? {} : { urgent: input.urgent }),
    ...(input.alsoOn === undefined
      ? {}
      : { fields: { ...input.fields, alsoOn: input.alsoOn.map(principalText) } }),
    ...due,
    ...(input.dateAt === undefined
      ? input.dateAllDay === undefined
        ? {}
        : { dateAllDay: input.dateAllDay }
      : input.dateAt === null
        ? { dateAt: null, dateAllDay: false }
        : {
            dateAt: yield* dueMillis(input.orgId, input.dateAt, input.dateAllDay),
            dateAllDay: input.dateAllDay === true,
          }),
  };
  return patch;
});

export const update = Effect.fn("AvalonWork.update")(function* (
  people: ReadonlyArray<PersonIdentity>,
  // A coding agent changes a task without a revision, as its key always has.
  input: Omit<AvalonWorkUpdateInput, "rev"> & { readonly rev?: number },
  connection?: CodingAgentConnection,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  // The rest of a teammate's patch is `teamGuard`'s: someone on a project may set more inside it.
  if (viewer.teammate && input.listCategory !== undefined) return yield* TEAM_REFUSED;
  // A teammate's task is read only inside the write, so an earlier read decides nothing.
  const row = viewer.teammate ? undefined : yield* inList(input.orgId, input.key, "work");
  const defined = row !== undefined && !isBuiltIn(row.registerId);
  if (
    row !== undefined &&
    !defined &&
    (input.fields !== undefined || input.listCategory !== undefined)
  )
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `${row.key} is a Work entry; it has no list details or list category.`,
    });
  const sql = yield* SqlClient.SqlClient;
  const link = input.milestoneLink;
  if (
    link !== undefined &&
    (connection !== undefined ||
      (yield* CodingAgentCall) !== undefined ||
      input.rev === undefined ||
      Object.keys(input).some((key) => !["orgId", "key", "rev", "milestoneLink"].includes(key)))
  )
    return yield* TEAM_REFUSED;
  const save = change(
    viewer,
    input.orgId,
    input.key,
    link === undefined ? yield* patchOf(viewer, input) : { fields: { milestone: link.to } },
    input.rev,
    connection,
    link,
  );
  // The files are checked and kept in one transaction, so none slips in between the two.
  const withFiles =
    input.fields === undefined || row === undefined
      ? defined
        ? sql.withTransaction(save).pipe(workFailure)
        : save
      : sql
          .withTransaction(
            ownFiles(person, row.fieldsJson, input.fields).pipe(Effect.andThen(save)),
          )
          .pipe(workFailure);
  if (input.alsoOn === undefined) return yield* withFiles;
  const records = yield* AvalonRecords;
  const moved = yield* sql
    .withTransaction(
      Effect.gen(function* () {
        const before = yield* records.get(input.orgId, input.key);
        const shown = yield* withFiles;
        return { before, shown, after: yield* records.get(input.orgId, input.key) };
      }),
    )
    .pipe(workFailure);
  yield* tellMoved(person, moved.before, moved.after);
  return moved.shown;
});

/**
 * Through a coding agent's key: the change and the hand-over it asks for, together in one
 * transaction, so nothing is saved when any part is refused; who is told hears after it commits.
 */
export const updateAndGive = Effect.fn("AvalonWork.updateAndGive")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: Omit<AvalonWorkUpdateInput, "rev">,
  to: AvalonWorkPrincipal | undefined,
  connection: CodingAgentConnection,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const patch = yield* patchOf(viewer, input);
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  const moved = yield* Effect.gen(function* () {
    const before = yield* records.get(input.orgId, input.key);
    if (Object.keys(patch).length > 0)
      yield* change(viewer, input.orgId, input.key, patch, undefined, connection);
    if (to !== undefined)
      yield* change(viewer, input.orgId, input.key, { owner: to }, undefined, connection);
    return { before, after: yield* records.get(input.orgId, input.key) };
  }).pipe(sql.withTransaction, workFailure);
  yield* tellMoved(viewer.person, moved.before, moved.after);
});

/** Ticks one of a task's steps, by whoever may change the task, through the same write. */
export const tickStep = Effect.fn("AvalonWork.tickStep")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkTickStepInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  // A teammate's task is read only inside the write, so an earlier read decides nothing.
  if (!viewer.teammate) yield* inList(input.orgId, input.key, "work");
  const { index, title, done } = input;
  return yield* change(viewer, input.orgId, input.key, { tick: { index, title, done } }, undefined);
});

/** A web page's address as it is kept, or undefined for anything that isn't one. */
const webAddress = (text: string) => {
  try {
    const url = new URL(text.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Who a write is for and whose it is: each person it is done for passes the check their own screen
 * makes, and the change is recorded as the writer's. A person on their own screen is both.
 */
export type ActingBy = { readonly viewers: ReadonlyArray<Viewer>; readonly writer: Writer };
export const actingAs = Effect.fn("AvalonWork.actingAs")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  return { viewers: [viewer], writer: writerOf(viewer) } satisfies ActingBy;
});

/**
 * Changes an entry's `url` links in one transaction with the check that each viewer may edit it,
 * then answers with its sheet as the first sees it. One they can't see is unknown.
 */
const linkWrite = Effect.fn("AvalonWork.linkWrite")(function* (
  by: ActingBy,
  orgId: AvalonOrgId,
  key: string,
  write: (recordId: string) => Effect.Effect<boolean, AvalonChatError, AvalonRecords>,
) {
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  const [first] = by.viewers;
  if (first === undefined) return yield* ownerOnly;
  return yield* Effect.gen(function* () {
    const row = yield* found(orgId, { key });
    const now = yield* Clock.currentTimeMillis;
    for (const viewer of by.viewers) {
      if (!(yield* personSeesRecord(orgId, viewer.person.personId, row.recordId)))
        return yield* notFound(key);
      const can = (yield* cansOf(viewer, orgId, [
        { ...toRecord(row, now), registerId: row.registerId },
      ]))(row.recordId);
      if (can.links !== true)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Only someone who may edit this can change its links.",
        });
    }
    yield* write(row.recordId);
    const after = yield* found(orgId, { key });
    return yield* shownTo(
      first,
      yield* records.detail(after, AVALON_RECORD_CHANGES_CAP),
      after,
      after,
    );
  }).pipe(sql.withTransaction, workFailure);
});

/** "Add a link": a web page that relates to the entry, by whoever may edit it. */
export const addLinkBy = Effect.fn("AvalonWork.addLink")(function* (
  by: ActingBy,
  input: AvalonWorkLinkAddInput,
) {
  const target = webAddress(input.url);
  if (target === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "A link needs a web address that starts with https:// or http://.",
    });
  const name = input.name?.trim() ?? "";
  const records = yield* AvalonRecords;
  return yield* linkWrite(by, input.orgId, input.key, (recordId) =>
    records.link(input.orgId, by.writer, recordId, {
      kind: "url",
      relation: "relates",
      target,
      label: name === "" ? null : name,
    }),
  );
});
export const addLink = (people: ReadonlyArray<PersonIdentity>, input: AvalonWorkLinkAddInput) =>
  actingAs(people, input.orgId).pipe(Effect.flatMap((by) => addLinkBy(by, input)));

/** Takes a web page's link off an entry, by whoever may edit it; one already gone is fine. */
export const removeLinkBy = Effect.fn("AvalonWork.removeLink")(function* (
  by: ActingBy,
  input: AvalonWorkLinkRemoveInput,
) {
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  return yield* linkWrite(by, input.orgId, input.key, (recordId) =>
    Effect.gen(function* () {
      const [made] = yield* sql<{ shown: string; at: number }>`SELECT
          COALESCE(label, target) AS shown, created_at AS at FROM avalon_record_links
        WHERE org_id = ${input.orgId} AND record_id = ${recordId} AND kind = 'url'
          AND target IN (${input.url}, ${webAddress(input.url) ?? input.url})
        ORDER BY created_at LIMIT 1`.pipe(workFailure);
      if (made === undefined) return false;
      return yield* records.unlink(input.orgId, by.writer, recordId, {
        kind: "url",
        shown: made.shown,
        at: made.at,
      });
    }),
  );
});
export const removeLink = (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkLinkRemoveInput,
) => actingAs(people, input.orgId).pipe(Effect.flatMap((by) => removeLinkBy(by, input)));

/**
 * The files an owner's edit adds are ones the owner can read: each on a message, not deleted, in
 * a chat the owner is in, or a bill's file for the owner level. Anything else looks like no file.
 */
export const ownFiles = Effect.fn("AvalonWork.ownFiles")(function* (
  person: PersonIdentity,
  storedJson: string,
  fields: Readonly<Record<string, unknown>>,
) {
  const stored = parseFields(storedJson);
  const added = [
    ...new Set(
      Object.entries(fields).flatMap(([key, value]) =>
        Array.isArray(value)
          ? value.filter(
              (id): id is string => typeof id === "string" && !fieldList(stored, key).includes(id),
            )
          : [],
      ),
    ),
  ];
  if (added.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const mine = yield* sql`SELECT a.attachment_id FROM avalon_message_attachments a
    JOIN avalon_messages ON avalon_messages.org_id = a.org_id
      AND avalon_messages.message_id = a.message_id
    JOIN avalon_chat_members c ON c.org_id = a.org_id AND c.chat_id = a.chat_id
      AND c.principal_kind = 'person' AND c.person_id = ${person.personId} AND c.left_at IS NULL
    WHERE a.org_id = ${person.orgId} AND a.attachment_id IN ${sql.in(added)}
      AND avalon_messages.status <> 'deleted'
      AND ${readableFrom(sql, person.orgId, sql`COALESCE(c.joined_seq, 0)`)}
    UNION SELECT b.attachment_id FROM avalon_bill_reads b
    JOIN avalon_people p ON p.org_id = b.org_id AND p.person_id = ${person.personId}
    WHERE b.org_id = ${person.orgId} AND b.attachment_id IN ${sql.in(added)}
      AND ${sql.literal(ownerLevelSql("p.org_id", "p.person_id"))}`;
  if (mine.length !== added.length)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "No such file in your chats.",
    });
});

/** Keeps a lead's suggestion: it counts as the owner's from now on. */
export const confirm = Effect.fn("AvalonWork.confirm")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkConfirmInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const records = yield* AvalonRecords;
  // Read only to word the notices once the write is through; it decides nothing.
  const before = yield* records.get(input.orgId, input.key);
  const shown = yield* change(
    { person, teammate: false },
    input.orgId,
    input.key,
    { confirmed: true },
    input.rev,
  );
  yield* tellMoved(person, before, yield* records.get(input.orgId, input.key));
  return shown;
});

/** Declines a lead's suggestion by dropping it; an entry the owner already kept is refused. */
export const decline = Effect.fn("AvalonWork.decline")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkConfirmInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const row = yield* found(input.orgId, input);
  if (row.confirmed === 1)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `${row.key} is not a suggestion${isClosed(row.state) ? "" : "; drop it instead"}.`,
    });
  return yield* change(
    { person, teammate: false },
    input.orgId,
    input.key,
    { state: "dropped" },
    input.rev,
  );
});

const change = Effect.fn("AvalonWork.change")(function* (
  viewer: Viewer,
  orgId: AvalonOrgId,
  key: string,
  patch: Patch,
  rev: number | undefined,
  connection?: CodingAgentConnection,
  link?: AvalonWorkUpdateInput["milestoneLink"],
) {
  const records = yield* AvalonRecords;
  return yield* keyedWrite(viewer, connection, (viewer) =>
    Effect.gen(function* () {
      if (connection !== undefined) {
        const held = yield* records.get(orgId, key);
        if (
          held === undefined ||
          !(yield* connectionReaches(connection, held.recordId).pipe(workFailure))
        )
          return yield* notFound(key);
      }
      const before = yield* records.get(orgId, key);
      if (
        !viewer.teammate &&
        before !== undefined &&
        !isBuiltIn(before.registerId) &&
        (yield* RegisterActionKey) !== before.key
      ) {
        const def = yield* listDef(orgId, before.registerId).pipe(workFailure);
        if (
          def?.actions?.length &&
          (yield* governedTransition(orgId, AVALON_OWNER_LEVEL, def, before.key, patch).pipe(
            workFailure,
          ))
        )
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "Use the list action for this change.",
          });
      }
      if (
        link === undefined &&
        before?.registerId === "work" &&
        patch.fields?.milestone !== undefined
      )
        return yield* TEAM_REFUSED;
      if (link !== undefined) {
        if (
          before?.registerId !== "work" ||
          before.projectId === null ||
          (viewer.teammate && !(yield* onIds(viewer)).has(before.projectId))
        )
          return yield* TEAM_REFUSED;
        const ids = [before.recordId];
        for (const target of [link.from, link.to]) {
          if (target === null) continue;
          const milestone = yield* records.get(orgId, target);
          if (
            milestone?.registerId !== "milestones" ||
            milestone.projectId !== before.projectId ||
            (target === link.to && milestone.state !== "open")
          )
            return yield* TEAM_REFUSED;
          ids.push(milestone.recordId);
        }
        if (
          viewer.teammate &&
          (yield* teamVisible(orgId, viewer.person.personId, ids).pipe(workFailure)).size !==
            new Set(ids).size
        )
          return yield* TEAM_REFUSED;
        const current = fieldText(parseFields(before.fieldsJson), "milestone");
        if (current !== link.from && current !== link.to)
          return yield* new AvalonChatError({
            reason: "conflict",
            message: "This task’s milestone changed. Check it before moving the task.",
          });
      }
      if (viewer.teammate && patch.owner?._tag === "agent") {
        if (before === undefined) return yield* notFound(key);
        // Opening a chat is a write too. The repository rechecks the assignment before saving.
        yield* teamGuard(orgId, viewer.person.personId, {
          row: before,
          changes: true,
          input: patch,
        }).pipe(workFailure);
        yield* teamAgent(viewer.person, patch.owner);
      }
      const writer = writerOf(viewer);
      const row = yield* records.update(
        orgId,
        connection === undefined ? writer : { ...writer, codingAgentKey: connection.sessionId },
        key,
        patch,
        rev,
      );
      if (
        viewer.teammate &&
        before !== undefined &&
        patch.fields !== undefined &&
        !isBuiltIn(before.registerId)
      )
        yield* ownFiles(viewer.person, before.fieldsJson, patch.fields).pipe(workFailure);
      const detail = yield* records.detail(row, AVALON_RECORD_CHANGES_CAP);
      // A lead may make something of their project private (`teamGuard`), even out of their view,
      // and anyone on a task may take themselves off it.
      return yield* shownTo(
        viewer,
        detail,
        row,
        row,
        undefined,
        patch.sensitive === true || patch.fields?.alsoOn !== undefined,
      );
    }),
  );
});

/** Clients, contacts and projects are seen by place and by lead; a milestone by its project. */
const UNSHARED = new Set(["clients", "contacts", "projects", "milestones", "bank_transactions"]);

/**
 * The owner shares tasks with the team or takes them back; taken back, a task stays visible only
 * to the teammate who holds it, made it or gave it away. Labelling one sensitive hides it from all.
 */
export const share = Effect.fn("AvalonWork.share")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkShareInput,
) {
  const person = yield* theOwner(people, input.orgId);
  const records = yield* AvalonRecords;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql
    .withTransaction(
      Effect.forEach([...new Set(input.keys)], (key) =>
        found(input.orgId, { key }).pipe(
          Effect.flatMap((row) =>
            Effect.gen(function* () {
              // The bank's lines are the owner level's alone, however its list is named.
              if (yield* isBankRegister(input.orgId, row.registerId))
                return yield* new AvalonChatError({
                  reason: "invalid_state",
                  message: `${key.slice(0, 40)} is a bank line: only owners can see those.`,
                });
              if (UNSHARED.has(row.registerId))
                return yield* new AvalonChatError({
                  reason: "invalid_state",
                  message: `${key.slice(0, 40)} isn't shared on its own: tasks and list entries are.`,
                });
              return yield* records.update(input.orgId, ownerWriter(person), key, {
                team: input.shared,
              });
            }),
          ),
        ),
      ),
    )
    .pipe(workFailure);
  const now = yield* Clock.currentTimeMillis;
  return { records: rows.map((row) => toRecord(row, now)) };
});

export const dueMillis = Effect.fn("AvalonWork.dueMillis")(function* (
  orgId: AvalonOrgId,
  dueAt: string,
  allDay: boolean | undefined,
) {
  return allDay === true && isCalendarDay(dueAt)
    ? endOfDay(dueAt, yield* ownerZone(orgId))
    : yield* millis(dueAt, "dueAt");
});

export const ownerWriter = (person: PersonIdentity): Writer => ({
  actor: { _tag: "person", personId: person.personId },
  via: "owner",
  askedBy: person.personId,
});
