import {
  type AvalonContact,
  type AvalonContactCreateInput,
  type AvalonContactUpdateInput,
  type AvalonOrgId,
  type AvalonPartiesInput,
  type AvalonPartyCreateInput,
  type AvalonPartyPageInput,
  type AvalonPartyUpdateInput,
  type AvalonPartyWithDealCreateInput,
  type AvalonProjectCreateInput,
  type AvalonProjectPageInput,
  type AvalonProjectPeopleInput,
  type AvalonProjectsInput,
  type AvalonProjectUpdateInput,
  type AvalonTouchLogInput,
  type AvalonTouchRemoveInput,
  type AvalonWorkHistoryInput,
  type AvalonWorkHistoryItem,
  type AvalonWorkPrincipal,
  type AvalonPartyPage,
  type AvalonPartyRow,
  type AvalonPersonId,
  calendarTimeMillis,
  AvalonChatError,
  AvalonGstin,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError, type SqlError } from "effect/sql/SqlError";

import { ServerConfig } from "../../config.ts";
import { AvalonWorkspace } from "../gendocs/workspace.ts";
import type { PersonIdentity } from "../chat/AvalonIdentity.ts";
import { priceDraft, pricedByDocuments } from "../gendocs/amounts.ts";
import { readProfile } from "./companyProfile.ts";
import * as Crm from "./crm.ts";
import {
  get as shellOf,
  sectionName,
  sectionOn as shellHas,
  sectionOnFor as sectionOn,
} from "../shell/AvalonShell.ts";
import { DEALS_OFF } from "../shell/sections.ts";
import { createdOut, createIn as createDealIn, dealSeesField } from "./deals.ts";
import { AvalonRecords, requestHashOf, type Patch, type Writer } from "./AvalonRecords.ts";
import { CodingAgentCall } from "./keyCall.ts";
import * as Looks from "./looks.ts";
import { accountsForTax, fieldList, parseFields, type FieldValue, type ListName } from "./lists.ts";
import {
  asViewer,
  dueMillis,
  found,
  inList,
  ownerOnly,
  ownerWriter,
  tellMoved,
  type Viewer,
  viewerOf,
  writerOf,
} from "./ownerWork.ts";
import { hourlyEstimate, moneyOf, principalOfText, principalText } from "./projectSpine.ts";
import { keyNamedFor, projectNoteOf } from "./recordComments.ts";
import {
  iso,
  notFound,
  principal,
  type RecordRow,
  samePrincipal,
  unavailable,
  workFailure,
} from "./recordRows.ts";
import {
  AVALON_OWNER_LEVEL,
  keyedViewer,
  crmSeenBy,
  crmVisible,
  inProject,
  mayWriteProject,
  seesProjectTerms,
  allSeeClients,
  placesOf,
  teamClients,
  teamRecordIn,
  teamSeq,
  teamVisible,
  viewerOfPeople,
  type AvalonViewer,
} from "./teamView.ts";
import { lookaheadPage } from "./page.ts";
import * as Touches from "./touches.ts";
import { OWNER_STAYS_ON, PEOPLE_APART, PEOPLE_KEPT_APART } from "./projectMembers.ts";

/**
 * The light CRM's pages and edits. The owner level does everything; anyone else reads what
 * `personSees` shows. A member with the Clients switch on also adds prospects, changes the ones
 * they look after and logs contact (`memberParty`), checked inside the write's transaction; terms,
 * tax, labels, who looks after a client and closing it stay the owner level's.
 */

/** The read model's SQL failures reach a client as Work being unavailable, logged here. */
const read = <A, E, R>(effect: Effect.Effect<A, E | SqlError, R>) =>
  effect.pipe(
    Effect.catchIf(isSqlError, (cause) =>
      Effect.logWarning("Avalon Work read failed", { message: cause.message }).pipe(
        Effect.andThen(Effect.fail(unavailable)),
      ),
    ),
  );

const asOf = Effect.fn("AvalonWork.crm.asOf")(function* (orgId: AvalonOrgId, viewer: AvalonViewer) {
  const records = yield* AvalonRecords;
  const [team] = viewer._tag === "people" ? viewer.people : [];
  return {
    now: yield* Clock.currentTimeMillis,
    seq: team === undefined ? yield* records.seq(orgId) : yield* read(teamSeq(orgId, team)),
  };
});

const noClients = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can open Clients for you.",
});
const requireClients = Effect.fn("AvalonWork.crm.requireClients")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
) {
  const places = yield* read(placesOf(orgId, personId));
  if (!places.clients) return yield* noClients;
});

/** The caller; for anyone besides the owner, only with the Clients switch. */
export const reader = Effect.fn("AvalonWork.crm.reader")(function* (
  people: ReadonlyArray<PersonIdentity>,
  orgId: AvalonOrgId,
) {
  const viewer = yield* viewerOf(people, orgId);
  if (!viewer.teammate) return AVALON_OWNER_LEVEL;
  yield* requireClients(orgId, viewer.person.personId);
  return viewerOfPeople([viewer.person.personId]);
});
/** Whether this member reads Clients (`allSeeClients`: the company's section and their switch). */
export const switchedOn = Effect.fn("AvalonWork.crm.switchedOn")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
) {
  if (viewer._tag === "ownerLevel") return true;
  return yield* read(allSeeClients(orgId, viewer.people));
});
/** A contact as someone without Clients reads it: its name, role and client, nothing it carries. */
const contactNamed = <A extends AvalonContact>({
  tags: _tags,
  billing: _billing,
  ...one
}: A): Omit<A, "tags" | "billing"> & Partial<Pick<AvalonContact, "tags" | "billing">> => ({
  ...one,
  email: null,
  phone: null,
  emails: [],
  phones: [],
  notes: "",
  sensitiveFields: [],
});
/**
 * A client row as anyone without the Clients switch reads it: who they are, not what is owed or
 * how it is sold. The contact log isn't theirs, so the row carries no word on it at all.
 */
const nameOnly = (row: AvalonPartyRow): AvalonPartyRow => ({
  recordId: row.recordId,
  key: row.key,
  name: row.name,
  ...(row.nickname === undefined ? {} : { nickname: row.nickname }),
  ...(row.namesake ? { namesake: true } : {}),
  kind: row.kind,
  owner: row.owner,
  active: row.active,
  sensitive: row.sensitive,
  weOwe: 0,
  theyOwe: 0,
  late: 0,
  overdue: 0,
  next: null,
  ...(row.contact === undefined ? {} : { contact: row.contact }),
  rev: row.rev,
});
const unseen = Effect.fn("AvalonWork.crm.unseen")(function* (
  viewer: AvalonViewer,
  row: RecordRow,
  input: { readonly key: string } | { readonly recordId: string },
) {
  if (viewer._tag === "ownerLevel") return;
  for (const team of viewer.people) {
    const seen = yield* read(teamVisible(row.orgId as AvalonOrgId, team, [row.recordId]));
    if (!seen.has(row.recordId))
      return yield* notFound("key" in input ? input.key : "with that id");
  }
});

const opened = Effect.fn("AvalonWork.crm.opened")(function* (
  input: { readonly orgId: AvalonOrgId } & (
    | { readonly key: string }
    | { readonly recordId: string }
  ),
  list: ListName,
) {
  return yield* inList(input.orgId, (yield* found(input.orgId, input)).key, list);
});

/** Read for a coding agent's key: the viewer leaves out what a key never carries (`keyedViewer`). */
type ThroughKey = { readonly keyed?: boolean };
const scoped = (viewer: AvalonViewer, options: ThroughKey) =>
  options.keyed === true ? keyedViewer(viewer) : viewer;

export const parties = Effect.fn("AvalonWork.parties")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPartiesInput,
  options: ThroughKey = {},
) {
  const viewer = scoped(yield* reader(people, input.orgId), options);
  const works = yield* switchedOn(input.orgId, viewer);
  const { now, seq } = yield* asOf(input.orgId, viewer);
  // Kinds, who looks after a client, where it came from and tags are Clients' own; without it
  // they filter by none of them.
  const {
    kind: _kind,
    prospect: _prospect,
    withoutProspects: _withoutProspects,
    owner: _owner,
    source: _source,
    tag: _tag,
    ...plain
  } = input;
  const page = yield* read(Crm.parties(input.orgId, now, works ? input : plain, viewer));
  return {
    parties: works ? page.rows : page.rows.map(nameOnly),
    total: page.total,
    nextCursor: page.nextCursor,
    seq,
    asOf: iso(now),
  };
});

export const projects = Effect.fn("AvalonWork.projects")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonProjectsInput,
  options: ThroughKey = {},
) {
  const forTask = input.forTask === true && options.keyed !== true;
  const view = forTask
    ? yield* viewerOf(people, input.orgId).pipe(
        Effect.map((viewer) =>
          viewer.teammate ? viewerOfPeople([viewer.person.personId]) : AVALON_OWNER_LEVEL,
        ),
      )
    : yield* reader(people, input.orgId);
  const viewer = scoped(view, options);
  const { now, seq } = yield* asOf(input.orgId, viewer);
  const party =
    input.party === undefined
      ? undefined
      : yield* inList(input.orgId, input.party, "clients").pipe(
          Effect.tap((row) => unseen(viewer, row, { key: row.key })),
          // A client they can't see answers as one never there, whatever it is.
          Effect.mapError((error) =>
            viewer._tag === "ownerLevel" || input.party === undefined
              ? error
              : notFound(input.party),
          ),
        );
  const page = yield* read(
    Crm.projects(input.orgId, now, { ...input, forTask, partyId: party?.recordId }, viewer),
  );
  return {
    projects: page.rows,
    total: page.total,
    nextCursor: page.nextCursor,
    seq,
    asOf: iso(now),
  };
});

export const party = Effect.fn("AvalonWork.party")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPartyPageInput,
  options: ThroughKey & {
    readonly offsets?: { readonly contacts: number; readonly projects: number };
  } = {},
) {
  const viewer = scoped(yield* reader(people, input.orgId), options);
  const row = yield* opened(input, "clients");
  yield* unseen(viewer, row, input);
  const { now, seq } = yield* asOf(input.orgId, viewer);
  const readers = people.filter((one) => one.orgId === input.orgId).map((one) => one.personId);
  if (viewer._tag === "ownerLevel") {
    const page = yield* read(Crm.partyPage(row, now, seq, viewer, readers, null, options.offsets));
    return { ...page, can: { edit: true, log: true, owner: true } } satisfies AvalonPartyPage;
  }
  const [team] = viewer.people;
  if (team === undefined) return yield* noClients;
  const member = yield* switchedOn(input.orgId, viewer);
  const page = yield* read(
    Crm.partyPage(row, now, seq, viewer, readers, member ? null : team, options.offsets),
  );
  if (member) return yield* read(memberPage(page, team, row));
  // Built from what it may carry, so nothing added to the page later reaches a name-only reader.
  const shown = yield* read(
    teamVisible(input.orgId, team, [
      ...page.contacts.map((one) => one.recordId),
      ...page.projects.map((one) => one.recordId),
    ]),
  );
  const none = { records: [], total: 0 };
  return {
    party: {
      ...nameOnly(page.party),
      notes: "",
      terms: null,
      address: null,
      gstin: null,
      placeOfSupply: null,
      sensitiveFields: page.party.sensitiveFields,
      createdAt: page.party.createdAt,
      updatedAt: page.party.updatedAt,
      closedAt: page.party.closedAt,
      seq: page.party.seq,
    },
    // Being on a project alone gives its people's names, never how to reach them.
    contacts: page.contacts.filter((one) => shown.has(one.recordId)).map(contactNamed),
    ...(page.contactsTotal === undefined ? {} : { contactsTotal: page.contactsTotal }),
    projects: page.projects.filter((one) => shown.has(one.recordId)),
    ...(page.projectsTotal === undefined ? {} : { projectsTotal: page.projectsTotal }),
    weOwe: none,
    theyOwe: none,
    ...(page.touches === undefined ? {} : { touches: [] }),
    can: { edit: false, log: false, owner: false },
    seq: page.seq,
    asOf: page.asOf,
  } satisfies AvalonPartyPage;
});

/**
 * The client page for a member with the Clients switch on: everything but its terms and tax
 * details, its work and Avalon's own contact lines only as far as they see them.
 */
/** The contacts a teammate sees, and the log's count less any of those they don't. */
const touchesShown = (page: AvalonPartyPage, shown: ReadonlySet<string>) => {
  const all = page.touches ?? [];
  const touches = all.filter((one) => one.record === null || shown.has(one.record.recordId));
  const total = (page.touchesTotal ?? 0) - (all.length - touches.length);
  return {
    touches,
    ...(page.touchesTotal === undefined || total <= touches.length ? {} : { touchesTotal: total }),
  };
};

const memberPage = Effect.fn("AvalonWork.crm.memberPage")(function* (
  page: AvalonPartyPage,
  personId: AvalonPersonId,
  row: RecordRow,
) {
  const orgId = row.orgId as AvalonOrgId;
  const records = [...page.weOwe.records, ...page.theyOwe.records];
  const shown = yield* crmVisible(orgId, personId, [
    ...page.contacts.map((one) => one.recordId),
    ...page.projects.map((one) => one.recordId),
    ...records.flatMap((one) => (one.project === undefined ? [] : [one.project.recordId])),
    ...(page.touches ?? []).flatMap((one) => (one.record === null ? [] : [one.record.recordId])),
  ]);
  const clients = new Set([row.recordId]);
  const owed = (side: AvalonPartyPage["weOwe"]) => ({
    ...side,
    records: side.records.map((one) => teamRecordIn(one, shown, clients)),
  });
  return {
    ...page,
    party: { ...page.party, terms: null, gstin: null, placeOfSupply: null },
    contacts: page.contacts.filter((one) => shown.has(one.recordId)),
    projects: page.projects.filter((one) => shown.has(one.recordId)),
    weOwe: owed(page.weOwe),
    theyOwe: owed(page.theyOwe),
    ...(page.touches === undefined ? {} : touchesShown(page, shown)),
    can: {
      edit: looksAfter(row, personId),
      log: true,
      owner: false,
      contacts: yield* keepsContacts(row, personId),
    },
  } satisfies AvalonPartyPage;
});

export const projectOpens = Effect.fn("AvalonWork.crm.projectOpens")(function* (
  person: Viewer,
  viewer: AvalonViewer,
  row: RecordRow,
  input: { readonly key: string } | { readonly recordId: string },
) {
  // Anyone in it opens it, Clients place or not, and in it sees only what `personSees` shows them.
  // One they can't see answers as none at all before Clients is asked for.
  const orgId = person.person.orgId;
  if (person.teammate && !(yield* read(inProject(orgId, person.person.personId, row.recordId)))) {
    yield* unseen(viewer, row, input);
    yield* requireClients(orgId, person.person.personId);
  }
});

export const project = Effect.fn("AvalonWork.project")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonProjectPageInput,
  options: ThroughKey = {},
) {
  const person = yield* viewerOf(people, input.orgId);
  const viewer = scoped(
    person.teammate ? viewerOfPeople([person.person.personId]) : AVALON_OWNER_LEVEL,
    options,
  );
  const row = yield* opened(input, "projects");
  yield* projectOpens(person, viewer, row, input);
  const { now, seq } = yield* asOf(input.orgId, viewer);
  const personId = person.person.personId;
  const mark =
    options.keyed === true || (yield* CodingAgentCall) !== undefined
      ? undefined
      : yield* read(Looks.lookedAt(input.orgId, personId, row.recordId));
  const page = yield* read(
    Crm.projectPage(row, now, seq, viewer, mark == null ? undefined : { personId, mark }),
  );
  // Its record and who is on it are its people's to change, the lead among them (`teamGuard`).
  const edits = !person.teammate || (yield* read(mayWriteProject(input.orgId, personId, row)));
  const note = yield* read(
    projectNoteOf(input.orgId, row.recordId, { detailed: !person.teammate, reader: personId }),
  );
  // A campaign's results are Clients' own: counted for those who read Clients, as they see it.
  const results =
    row.category === "campaign" && (yield* switchedOn(input.orgId, viewer))
      ? yield* read(Crm.campaignResults(input.orgId, row, viewer))
      : undefined;
  return {
    ...page,
    ...(mark === undefined ? {} : { lookedAt: mark === null ? null : iso(mark) }),
    ...(note === undefined ? {} : { note: keyNamedFor(person, note) }),
    ...(results === undefined ? {} : { results }),
    can: {
      people: edits,
      ...(person.teammate && edits ? { edit: true } : {}),
      note: edits,
    },
  };
});

/** `s:<seq>`: the next page is everything older than the last line shown. */
const beforeOf = (cursor: string | undefined) => {
  if (cursor === undefined) return Effect.succeed(null);
  const found = /^s:(\d{1,15})$/.exec(cursor);
  return found === null
    ? Effect.fail(
        new AvalonChatError({ reason: "invalid_state", message: "That page cursor is stale." }),
      )
    : Effect.succeed(Number.parseInt(found[1]!, 10));
};

export const history = Effect.fn("AvalonWork.history")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonWorkHistoryInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  if (viewer.teammate) return yield* memberHistory(viewer.person, input);
  const row = yield* found(input.orgId, input);
  if (row.registerId !== "clients" && row.registerId !== "projects")
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `${row.key} is not a client or a project; its own changes are on the entry.`,
    });
  const before = yield* beforeOf(input.cursor);
  const limit = input.limit ?? 50;
  const { items } = yield* read(
    Crm.history(
      row,
      {
        ...(before === null ? {} : { beforeSeq: before }),
        limit: limit + 1,
      },
      AVALON_OWNER_LEVEL,
    ),
  );
  return {
    ...lookaheadPage(items, limit, (last) => (last === undefined ? null : `s:${last.seq}`)),
    seq: (yield* asOf(input.orgId, AVALON_OWNER_LEVEL)).seq,
  };
});

/**
 * A client's history for a member with the Clients switch on: what they see of it, without terms,
 * tax, labels or money. Projects' histories stay the owner level's.
 */
const memberHistory = Effect.fn("AvalonWork.crm.memberHistory")(function* (
  person: PersonIdentity,
  input: AvalonWorkHistoryInput,
) {
  const viewer = viewerOfPeople([person.personId]);
  if (!(yield* switchedOn(input.orgId, viewer))) return yield* ownerOnly;
  const row = yield* found(input.orgId, input).pipe(
    Effect.mapError(() => notFound("key" in input ? input.key : "with that id")),
  );
  const reached = yield* read(teamClients(input.orgId, person.personId, [row.recordId]));
  if (!reached.has(row.recordId))
    return yield* notFound("key" in input ? input.key : "with that id");
  const limit = input.limit ?? 50;
  // Lines are kept before a page is cut, so a page with a cursor is never empty.
  const kept: Array<AvalonWorkHistoryItem> = [];
  let before = yield* beforeOf(input.cursor);
  let more = true;
  while (more && kept.length <= limit) {
    const { items } = yield* read(
      Crm.history(
        row,
        { ...(before === null ? {} : { beforeSeq: before }), limit: limit + 1 },
        viewer,
        (sql, scope) => crmSeenBy(sql, scope, { includeSharedLists: true }),
      ),
    );
    for (const item of items) {
      if (item.kind === "linked") continue;
      const fields =
        item.record.listName === "deals"
          ? item.fields.filter((field) => dealSeesField(field.field))
          : item.fields;
      if (item.kind !== "updated" || fields.length > 0) kept.push({ ...item, fields });
    }
    more = items.length > limit;
    before = items.at(-1)?.seq ?? before;
  }
  return {
    ...lookaheadPage(kept, limit, (last) => (last === undefined ? null : `s:${last.seq}`)),
    seq: (yield* asOf(input.orgId, viewer)).seq,
  };
});

const me = (person: PersonIdentity): AvalonWorkPrincipal => ({
  _tag: "person",
  personId: person.personId,
});
const defined = <T extends Record<string, unknown>>(value: T) =>
  Object.fromEntries(Object.entries(value).filter((entry) => entry[1] !== undefined)) as {
    [K in keyof T]: Exclude<T[K], undefined>;
  };
const fieldsOf = (value: Readonly<Record<string, FieldValue | null | undefined>>) =>
  defined(value) as Readonly<Record<string, FieldValue | null>>;
type PartyTaxInput = Pick<
  AvalonPartyUpdateInput,
  "orgId" | "gstin" | "taxNumber" | "accountsForTax"
>;
const partyTaxNumber = (input: PartyTaxInput) =>
  input.taxNumber === undefined ? input.gstin : input.taxNumber;

/** The client fields an invoice reads, under the keys the documents read them by. */
const partyFields = (input: AvalonPartyCreateInput | AvalonPartyUpdateInput) => ({
  terms: input.terms,
  address: input.address,
  gstin: partyTaxNumber(input),
  accountsForTax: input.accountsForTax === undefined ? undefined : String(input.accountsForTax),
  placeOfSupply: input.placeOfSupply,
});
const isGstin = Schema.is(AvalonGstin);
const invalidTax = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

export const checkPartyTax = Effect.fn("AvalonWork.crm.checkPartyTax")(function* (
  input: PartyTaxInput,
  before = parseFields("{}"),
) {
  if (input.gstin !== undefined && input.taxNumber !== undefined)
    return yield* invalidTax("Give gstin or taxNumber, not both. Nothing changed.");
  if (
    typeof input.taxNumber === "string" &&
    !isGstin(input.taxNumber) &&
    (yield* readProfile(input.orgId)).country === "IN"
  )
    return yield* invalidTax(
      "taxNumber is not a GSTIN: give the 15 characters alone, like 29ABCDE1234F1Z5. Nothing changed.",
    );
  const number = partyTaxNumber(input);
  if (
    (input.accountsForTax ?? accountsForTax(before)) &&
    !(number === undefined ? before.gstin : number)
  )
    return yield* invalidTax(
      number === null && accountsForTax(before)
        ? "Invoices to this client leave the tax to the client and print this number. Turn off Accounts for the tax themselves first. Nothing changed."
        : "Add the client's tax number first: invoices that leave the tax to the client print it. Nothing changed.",
    );
});

const draftRepricingFor = Effect.fn("AvalonWork.crm.draftRepricingFor")(function* (
  orgId: AvalonOrgId,
  partyId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const records = yield* AvalonRecords;
  const rows = yield* sql<{ key: string }>`
    SELECT r.key FROM avalon_records r
    WHERE r.org_id = ${orgId} AND r.party_id = ${partyId}
      AND r.register_id IN ('invoices', 'quotes') AND r.state <> 'dropped'
      AND EXISTS (SELECT 1 FROM avalon_doc_jobs j WHERE j.org_id = r.org_id
        AND j.entry_record_id = r.record_id AND j.given_json IS NOT NULL
        AND j.recipe IS NOT NULL AND j.outcome_json IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM avalon_issued_numbers n
        WHERE n.org_id = r.org_id AND n.record_id = r.record_id)
    ORDER BY r.key`;
  if (rows.length === 0) return undefined;
  const workspace = yield* Effect.serviceOption(AvalonWorkspace);
  const files = yield* Effect.serviceOption(FileSystem.FileSystem);
  const config = yield* Effect.serviceOption(ServerConfig);
  if (Option.isNone(workspace) || Option.isNone(files) || Option.isNone(config))
    return yield* unavailable;
  const withDocuments = <A, E, R>(run: Effect.Effect<A, E, R>) =>
    run.pipe(
      Effect.provideService(AvalonWorkspace, workspace.value),
      Effect.provideService(FileSystem.FileSystem, files.value),
      Effect.provideService(ServerConfig, config.value),
    );
  const priced: string[] = [];
  for (const { key } of rows) {
    const row = yield* records.get(orgId, key);
    if (row !== undefined && (yield* withDocuments(pricedByDocuments(orgId, row))))
      priced.push(key);
  }
  return (writer: Writer) =>
    Effect.forEach(priced, (key) => withDocuments(priceDraft(orgId, writer, key, true)), {
      discard: true,
    });
});

const detailsOf = (input: AvalonContactCreateInput | AvalonContactUpdateInput) => ({
  role: input.role,
  email: input.email,
  phone: input.phone,
  emails: input.emails,
  phones: input.phones,
  tags: input.tags === undefined ? undefined : input.tags.length === 0 ? null : input.tags,
  billing: input.billing === undefined ? undefined : input.billing ? "true" : null,
});
const activeState = (active: boolean | undefined) =>
  active === undefined ? {} : { state: active ? ("open" as const) : ("dropped" as const) };

/**
 * Who a CRM write is by. A member's names clash only with the clients and contacts they see there
 * (`crmSees`): one hidden from them is never named, and the owner sorts out the two.
 */
const crmWriter = (person: PersonIdentity, member: boolean): Writer =>
  member ? { ...ownerWriter(person), namesSeenBy: person.personId } : ownerWriter(person);

const saved = Effect.fn("AvalonWork.crm.saved")(function* (
  person: PersonIdentity,
  orgId: AvalonOrgId,
  key: string,
  list: ListName,
  patch: Patch,
  rev: number,
  member = false,
) {
  yield* inList(orgId, key, list);
  const records = yield* AvalonRecords;
  return yield* records.update(orgId, crmWriter(person, member), key, patch, rev);
});
const createIn = Effect.fn("AvalonWork.crm.create")(function* (
  person: PersonIdentity,
  orgId: AvalonOrgId,
  list: ListName,
  request: { readonly clientRequestId: string },
  input: Omit<Parameters<AvalonRecords["Service"]["create"]>[2], "originKey" | "list">,
  member = false,
) {
  const records = yield* AvalonRecords;
  const { row } = yield* records.create(orgId, crmWriter(person, member), {
    ...input,
    list,
    originKey: `owner:${list}:${request.clientRequestId}`,
    requestHash: requestHashOf(request),
  });
  return row;
});
/**
 * A member's create answered: a retry finds what the first one stored, which they get back only as
 * they may see it now. One hidden from them since answers as one never there.
 */
const stillSeen = Effect.fn("AvalonWork.crm.stillSeen")(function* (
  person: PersonIdentity,
  row: RecordRow,
  name: string,
) {
  const seen = yield* read(crmVisible(row.orgId as AvalonOrgId, person.personId, [row.recordId]));
  if (!seen.has(row.recordId)) return yield* notFound(name);
  return row;
});
const partyOut = (row: RecordRow, viewer: AvalonViewer = AVALON_OWNER_LEVEL) =>
  read(Effect.flatMap(Clock.currentTimeMillis, (now) => Crm.partyDetail(row, now, viewer)));

/** A member's own view of a client they just wrote: never its terms or tax details. */
const memberOut = (row: RecordRow, person: PersonIdentity) =>
  partyOut(row, viewerOfPeople([person.personId])).pipe(
    Effect.map((detail) => ({ ...detail, terms: null, gstin: null, placeOfSupply: null })),
  );

const looksAfter = (row: RecordRow, personId: AvalonPersonId) =>
  samePrincipal(principal(row.ownerKind, row.ownerId), { _tag: "person", personId });
const MEMBER_FIELDS = new AvalonChatError({
  reason: "not_allowed",
  message:
    "Only an owner sets a client's terms, tax details, address, billing contact, Keep private or who looks after it, or closes it.",
});
const notTheirs = (key: string) =>
  new AvalonChatError({
    reason: "not_allowed",
    message: `Only the person who looks after ${key} or an owner can change it.`,
  });

/** Whether they look after an open deal at this client: its people are theirs to keep too. */
const dealsThere = Effect.fn("AvalonWork.crm.dealsThere")(function* (
  row: RecordRow,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [deal] = yield* sql<{ one: number }>`SELECT 1 AS one FROM avalon_records
    WHERE org_id = ${row.orgId} AND register_id = 'deals' AND party_id = ${row.recordId}
      AND state = 'open' AND owner_kind = 'person' AND owner_id = ${personId}
    ORDER BY key LIMIT 1`;
  return deal !== undefined;
});
/** Who keeps a client's contacts: whoever looks after it, or after an open deal there. */
const keepsContacts = Effect.fn("AvalonWork.crm.keepsContacts")(function* (
  row: RecordRow,
  personId: AvalonPersonId,
) {
  return (
    looksAfter(row, personId) ||
    (row.category !== "vendor" && (yield* read(dealsThere(row, personId))))
  );
});

/**
 * The member's Clients switch and the client they name, read inside the write's transaction: one
 * they see answers; one they don't is no client at all. `theirs` also needs them to look after it,
 * and `contacts` to keep its contacts (`keepsContacts`).
 */
const memberParty = Effect.fn("AvalonWork.crm.memberParty")(function* (
  personId: AvalonPersonId,
  orgId: AvalonOrgId,
  ref: { readonly key: string } | { readonly recordId: string },
  theirs: boolean | "contacts",
) {
  if (!(yield* switchedOn(orgId, viewerOfPeople([personId])))) return yield* ownerOnly;
  const name = "key" in ref ? ref.key : "with that id";
  const row = yield* found(orgId, ref).pipe(Effect.mapError(() => notFound(name)));
  const reached = yield* read(teamClients(orgId, personId, [row.recordId]));
  if (!reached.has(row.recordId)) return yield* notFound(name);
  const may =
    theirs === false ||
    (theirs === "contacts" ? yield* keepsContacts(row, personId) : looksAfter(row, personId));
  if (!may) return yield* notTheirs(row.key);
  return row;
});
const defines = (input: object, keys: ReadonlyArray<string>) =>
  keys.some((key) => (input as Record<string, unknown>)[key] !== undefined);
const projectOut = (row: RecordRow, viewer: AvalonViewer = AVALON_OWNER_LEVEL) =>
  read(Effect.flatMap(Clock.currentTimeMillis, (now) => Crm.projectDetail(row, now, viewer)));

/**
 * What a member adds in Clients, on their own screen or through their agent: a client, prospect or
 * vendor they look after, with its name, where it came from, tags and notes; its terms and tax
 * details stay the owner level's. Read inside the write's transaction.
 */
export const memberAdds = Effect.fn("AvalonWork.crm.memberAdds")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  input: {
    readonly prospect: boolean;
    readonly owner: AvalonWorkPrincipal | undefined;
    /** Terms, tax details, address, Keep private or closing it. */
    readonly ownersFields: boolean;
  },
) {
  if (!(yield* switchedOn(orgId, viewerOfPeople([personId])))) return yield* ownerOnly;
  if (
    input.ownersFields ||
    (input.owner !== undefined && !samePrincipal(input.owner, { _tag: "person", personId }))
  )
    return yield* MEMBER_FIELDS;
});
/**
 * A contact a member adds, on their own screen, with a prospect they add, or through their agent:
 * on a client they look after, held by them, never Keep private. The client it goes on.
 */
export const memberAddsContact = Effect.fn("AvalonWork.crm.memberAddsContact")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  input: {
    readonly party: { readonly key: string } | { readonly recordId: string };
    readonly owner: AvalonWorkPrincipal | undefined;
    /** Keep private, or made already gone. */
    readonly ownersFields: boolean;
  },
) {
  const party = yield* memberParty(personId, orgId, input.party, "contacts");
  if (
    input.ownersFields ||
    (input.owner !== undefined && !samePrincipal(input.owner, { _tag: "person", personId }))
  )
    return yield* MEMBER_FIELDS;
  return party;
});
/**
 * A contact a member changes, on their own screen or through their agent: one they see, on a
 * client they look after; never its label or its client.
 */
export const memberChangesContact = Effect.fn("AvalonWork.crm.memberChangesContact")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  key: string,
  input: { readonly ownersFields: boolean },
) {
  if (!(yield* switchedOn(orgId, viewerOfPeople([personId])))) return yield* ownerOnly;
  const contact = yield* inList(orgId, key, "contacts").pipe(Effect.mapError(() => notFound(key)));
  // A contact labelled itself or through its client is one they never saw.
  const seen = yield* read(crmVisible(orgId, personId, [contact.recordId]));
  if (contact.partyId === null || !seen.has(contact.recordId)) return yield* notFound(key);
  yield* memberParty(personId, orgId, { recordId: contact.partyId }, "contacts").pipe(
    Effect.mapError((error) => (error.reason === "not_found" ? notFound(key) : error)),
  );
  if (input.ownersFields) return yield* MEMBER_FIELDS;
});

/** Read in the write's own transaction, so a client is never written once Clients is off. */
const clientsOn = Effect.fn("AvalonWork.crm.clientsOn")(function* (orgId: AvalonOrgId) {
  const shell = yield* shellOf(orgId);
  if (!shellHas(shell, "clients"))
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: `${sectionName(shell, "clients")} is turned off for this company.`,
    });
});

/** With `contact`, the client and its first contact are saved in one transaction, or neither. */
export const createParty = Effect.fn("AvalonWork.createParty")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPartyCreateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const create = createIn(
    person,
    input.orgId,
    "clients",
    input,
    {
      title: input.name,
      distinctFrom: input.distinctFrom ?? null,
      owner: input.owner ?? me(person),
      category:
        input.prospect === true && input.kind !== "vendor" ? "prospect" : (input.kind ?? "client"),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.sensitive === undefined ? {} : { sensitive: input.sensitive }),
      fields: fieldsOf({ ...partyFields(input), ...tagged(input) }),
    },
    viewer.teammate,
  );
  const made = !viewer.teammate
    ? Effect.andThen(checkPartyTax(input), create)
    : Effect.gen(function* () {
        yield* memberAdds(input.orgId, person.personId, {
          prospect: input.prospect === true && input.kind !== "vendor",
          owner: input.owner,
          ownersFields: defines(input, [
            "terms",
            "address",
            "gstin",
            "taxNumber",
            "accountsForTax",
            "placeOfSupply",
            "sensitive",
          ]),
        });
        return yield* stillSeen(person, yield* create, input.name);
      });
  const { contact } = input;
  const write = Effect.gen(function* () {
    yield* clientsOn(input.orgId);
    const party = yield* made;
    if (contact !== undefined)
      yield* contactIn(viewer, {
        orgId: input.orgId,
        party: party.key,
        ...contact,
        clientRequestId: input.clientRequestId,
      });
    return party;
  });
  const row = yield* asViewer(viewer, write);
  return viewer.teammate ? yield* memberOut(row, person) : yield* partyOut(row);
});

/**
 * A new client and its first deal in one transaction, as the two forms would make them: a refusal
 * of either keeps neither. With Deals off, only the client is kept.
 */
export const createPartyWithDeal = Effect.fn("AvalonWork.createPartyWithDeal")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPartyWithDealCreateInput,
) {
  const { deal, acceptDealLeftOut: _acceptDealLeftOut, ...asked } = input;
  const { party, made } = yield* (yield* SqlClient.SqlClient)
    .withTransaction(
      Effect.gen(function* () {
        const party = yield* createParty(people, asked);
        if (!(yield* sectionOn(input.orgId, "deals"))) return { party, made: undefined };
        const made = yield* createDealIn(people, {
          ...deal,
          orgId: input.orgId,
          party: party.key,
          clientRequestId: input.clientRequestId,
        });
        return { party, made };
      }),
    )
    .pipe(workFailure);
  if (made === undefined) return { party, dealLeftOut: DEALS_OFF };
  yield* (yield* AvalonRecords).announce(input.orgId, [made.row.recordId]);
  const { deal: shown } = yield* createdOut(input.orgId, made);
  return { party, deal: shown };
});

export const updateParty = Effect.fn("AvalonWork.updateParty")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonPartyUpdateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const fields = { ...defined(partyFields(input)), ...defined(tagged(input)) };
  const write = Effect.gen(function* () {
    yield* clientsOn(input.orgId);
    if (viewer.teammate) {
      yield* memberParty(person.personId, input.orgId, { key: input.key }, true);
      if (
        defines(input, [
          "terms",
          "address",
          "gstin",
          "taxNumber",
          "accountsForTax",
          "placeOfSupply",
          "sensitive",
          "active",
          "owner",
        ])
      )
        return yield* MEMBER_FIELDS;
    }
    const before = yield* inList(input.orgId, input.key, "clients");
    const beforeFields = parseFields(before.fieldsJson);
    if (!viewer.teammate) yield* checkPartyTax(input, beforeFields);
    const reprice =
      input.accountsForTax !== undefined && input.accountsForTax !== accountsForTax(beforeFields)
        ? yield* draftRepricingFor(input.orgId, before.recordId)
        : undefined;
    const row = yield* saved(
      person,
      input.orgId,
      input.key,
      "clients",
      {
        ...defined({
          title: input.name,
          distinctFrom: input.distinctFrom ?? null,
          category: categoryOf(before, input),
          owner: input.owner,
          notes: input.notes,
          sensitive: input.sensitive,
        }),
        ...activeState(input.active),
        ...(Object.keys(fields).length === 0 ? {} : { fields: fieldsOf(fields) }),
      },
      input.rev,
      viewer.teammate,
    );
    if (reprice !== undefined) yield* reprice(ownerWriter(person));
    return row;
  });
  const row = yield* asViewer(viewer, write);
  return viewer.teammate ? yield* memberOut(row, person) : yield* partyOut(row);
});

/** The stored category a change asks for: `kind` first, and `prospect` within a client. */
const categoryOf = (
  row: RecordRow,
  input: Pick<AvalonPartyUpdateInput, "kind" | "prospect">,
): string | undefined => {
  const kind = input.kind ?? (row.category === "vendor" ? "vendor" : "client");
  if (kind === "vendor") return input.kind;
  if (input.prospect !== undefined) return input.prospect ? "prospect" : "client";
  // A client's kind given again leaves a prospect a prospect.
  return input.kind === undefined || row.category === "prospect" ? undefined : input.kind;
};
const tagged = (
  input:
    | Pick<AvalonPartyCreateInput, "source" | "tags" | "nickname">
    | Pick<AvalonPartyUpdateInput, "source" | "tags" | "nickname">,
) => ({
  nickname: input.nickname,
  source: input.source,
  tags:
    input.tags === undefined
      ? undefined
      : input.tags.length === 0
        ? null
        : [...new Set(input.tags)],
});

/** A contact made, for a member only on a client `memberAddsContact` allows, in the caller's transaction. */
const contactIn = Effect.fn("AvalonWork.crm.contactIn")(function* (
  viewer: Viewer,
  input: AvalonContactCreateInput,
) {
  const { person } = viewer;
  const write = Effect.gen(function* () {
    const party = yield* inList(input.orgId, input.party, "clients");
    return yield* createIn(
      person,
      input.orgId,
      "contacts",
      input,
      {
        title: input.name,
        owner: me(person),
        partyId: party.recordId,
        ...(input.notes === undefined ? {} : { notes: input.notes }),
        ...(input.sensitive === undefined ? {} : { sensitive: input.sensitive }),
        fields: fieldsOf(detailsOf(input)),
      },
      viewer.teammate,
    );
  });
  if (!viewer.teammate) return yield* write;
  yield* memberAddsContact(input.orgId, person.personId, {
    party: { key: input.party },
    owner: undefined,
    ownersFields: input.sensitive !== undefined || input.billing !== undefined,
  });
  return yield* stillSeen(person, yield* write, input.name);
});

export const createContact = Effect.fn("AvalonWork.createContact")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonContactCreateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  return Crm.toContact(yield* asViewer(viewer, contactIn(viewer, input)));
});

export const updateContact = Effect.fn("AvalonWork.updateContact")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonContactUpdateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const fields = fieldsOf(detailsOf(input));
  const write = Effect.gen(function* () {
    if (viewer.teammate)
      yield* memberChangesContact(input.orgId, person.personId, input.key, {
        ownersFields:
          input.sensitive !== undefined || input.party !== undefined || input.billing !== undefined,
      });

    const partyId =
      input.party === undefined
        ? undefined
        : (yield* inList(input.orgId, input.party, "clients")).recordId;
    return yield* saved(
      person,
      input.orgId,
      input.key,
      "contacts",
      {
        ...defined({ title: input.name, notes: input.notes, sensitive: input.sensitive, partyId }),
        ...activeState(input.active),
        ...(Object.keys(fields).length === 0 ? {} : { fields }),
      },
      input.rev,
      viewer.teammate,
    );
  });
  return Crm.toContact(yield* asViewer(viewer, write));
});

const targetOf = Effect.fn("AvalonWork.crm.target")(function* (
  orgId: AvalonOrgId,
  targetAt: string | null | undefined,
  allDay: boolean | undefined,
) {
  if (targetAt === undefined) return allDay === undefined ? {} : { dueAllDay: allDay };
  if (targetAt === null) return { dueAt: null, dueAllDay: false };
  return { dueAt: yield* dueMillis(orgId, targetAt, allDay), dueAllDay: allDay === true };
});

/** Billing, value, days and members, as the projects list stores them; `null` clears one. */
const spineFields = (input: AvalonProjectCreateInput | AvalonProjectUpdateInput) => ({
  billing: input.billing,
  value: input.value,
  billableHours: input.billableHours,
  hourlyRate: input.hourlyRate,
  hourlyCap: input.hourlyCap,
  agreedTotal: input.agreedTotal,
  startsOn: input.startsOn,
  renewsOn: input.renewsOn,
  noticeDays:
    input.noticeDays === undefined || input.noticeDays === null
      ? input.noticeDays
      : String(input.noticeDays),
  members: input.members?.map(principalText),
  audience: input.audience,
});
/** A campaign is a project's one category; `false` makes it an ordinary project again. */
const campaignOf = (campaign: boolean | undefined) =>
  campaign === undefined ? {} : { category: campaign ? "campaign" : null };

const changesHourly = (input: AvalonProjectCreateInput | AvalonProjectUpdateInput) =>
  input.billableHours !== undefined ||
  input.hourlyRate !== undefined ||
  input.hourlyCap !== undefined ||
  input.agreedTotal !== undefined;

const PEOPLE_REFUSED = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner or someone on the project changes who is on it.",
});

/**
 * Puts people and agents on a project or takes them off: the owner, a co-owner, or someone on the
 * project (`teamGuard` decides inside the write). Whoever is added is told once in their chat.
 */
export const projectPeople = Effect.fn("AvalonWork.projectPeople")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonProjectPeopleInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const records = yield* AvalonRecords;
  const add = input.add ?? [];
  const { before, after } = yield* asViewer(
    viewer,
    Effect.gen(function* () {
      const before = yield* inList(input.orgId, input.key, "projects");
      const gone = new Set((input.remove ?? []).map(principalText));
      const now = fieldList(parseFields(before.fieldsJson), "members");
      const next = [...now, ...add.map(principalText)].filter(
        (text, at, all) => !gone.has(text) && all.indexOf(text) === at,
      );
      if (next.length === now.length && next.every((text, at) => text === now[at]))
        return { before, after: before };
      const after = yield* records
        .update(input.orgId, writerOf(viewer), input.key, { fields: { members: next } }, before.rev)
        .pipe(
          Effect.mapError((error) =>
            viewer.teammate &&
            error.reason === "not_allowed" &&
            error !== PEOPLE_APART &&
            error !== PEOPLE_KEPT_APART &&
            error !== OWNER_STAYS_ON
              ? PEOPLE_REFUSED
              : error,
          ),
        );
      return { before, after };
    }),
  ).pipe(
    // A project they can't see answers as one that isn't there, in the same words.
    Effect.mapError((error) =>
      viewer.teammate && error.reason === "not_found" ? notFound(input.key) : error,
    ),
  );
  yield* tellMoved(viewer.person, before, after);
  return {
    key: after.key,
    rev: after.rev,
    members: fieldList(parseFields(after.fieldsJson), "members").flatMap((text) => {
      const who = principalOfText(text);
      return who === null ? [] : [who];
    }),
  };
});

/** What only the owner level sets on a new project: who it's for, its money and Keep private. */
const PROJECT_OWNERS_FIELDS = new AvalonChatError({
  reason: "not_allowed",
  message:
    "A project you start is yours to lead: its name, client, target day, repos, notes and who is on it. Its billing, value and renewal, Keep private and making it a campaign are the owner's or a co-owner's to set.",
});

/**
 * Starts a project. The owner level sets any of it; a teammate starts one they lead, which its
 * people and the owner level see (`personSees`), on a client they see.
 */
export const createProject = Effect.fn("AvalonWork.createProject")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonProjectCreateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const fields = {
    title: input.name,
    owner: input.owner ?? me(person),
    ...(input.notes === undefined ? {} : { notes: input.notes }),
    ...(input.sensitive === undefined ? {} : { sensitive: input.sensitive }),
    ...(input.campaign === true ? { category: "campaign" } : {}),
    fields: fieldsOf({ repos: input.repos, ...spineFields(input) }),
  };
  if (!viewer.teammate) {
    const partyId =
      input.party === undefined
        ? undefined
        : (yield* inList(input.orgId, input.party, "clients")).recordId;
    const row = yield* createIn(person, input.orgId, "projects", input, {
      ...fields,
      ...(partyId === undefined ? {} : { partyId }),
      ...(yield* targetOf(input.orgId, input.targetAt, input.targetAllDay)),
    });
    yield* tellMoved(person, undefined, row);
    return yield* projectOut(row);
  }
  // Projects sit behind a teammate's Clients switch, as their list does.
  yield* requireClients(input.orgId, person.personId);
  const row = yield* asViewer(
    viewer,
    Effect.gen(function* () {
      if (
        (yield* CodingAgentCall) !== undefined ||
        (input.owner !== undefined &&
          !samePrincipal(input.owner, { _tag: "person", personId: person.personId })) ||
        input.sensitive !== undefined ||
        input.campaign !== undefined ||
        input.audience !== undefined ||
        input.billing !== undefined ||
        input.value !== undefined ||
        changesHourly(input) ||
        input.renewsOn !== undefined ||
        input.noticeDays !== undefined
      )
        return yield* PROJECT_OWNERS_FIELDS;
      let partyId: string | undefined;
      if (input.party !== undefined) {
        const party = yield* inList(input.orgId, input.party, "clients").pipe(
          Effect.mapError(() => notFound(input.party!)),
        );
        if (
          !(yield* read(crmVisible(input.orgId, person.personId, [party.recordId]))).has(
            party.recordId,
          )
        )
          return yield* notFound(input.party);
        partyId = party.recordId;
      }
      return yield* createIn(
        person,
        input.orgId,
        "projects",
        input,
        {
          ...fields,
          ...(partyId === undefined ? {} : { partyId }),
          ...(yield* targetOf(input.orgId, input.targetAt, input.targetAllDay)),
        },
        true,
      );
    }),
  );
  yield* tellMoved(person, undefined, row);
  return yield* projectOut(row, viewerOfPeople([person.personId]));
});

export const updateProject = Effect.fn("AvalonWork.updateProject")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonProjectUpdateInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const { before, row } = yield* asViewer(
    viewer,
    Effect.gen(function* () {
      if (viewer.teammate && input.campaign !== undefined)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Only an owner can change whether this is a campaign.",
        });
      if (
        viewer.teammate &&
        ((yield* CodingAgentCall) !== undefined ||
          input.owner !== undefined ||
          input.members !== undefined ||
          input.sensitive !== undefined ||
          input.party !== undefined ||
          input.state !== undefined ||
          input.billing !== undefined ||
          input.value !== undefined ||
          changesHourly(input) ||
          input.confirmHourly !== undefined ||
          input.renewsOn !== undefined ||
          input.noticeDays !== undefined)
      )
        return yield* ownerOnly;
      const before = yield* inList(input.orgId, input.key, "projects");
      if (viewer.teammate && !(yield* mayWriteProject(input.orgId, person.personId, before))) {
        const visible = yield* inProject(input.orgId, person.personId, before.recordId);
        return yield* visible ? ownerOnly : notFound(input.key);
      }
      // Its notes carry its terms: written, as read, with Money (`projectDetail`).
      if (
        viewer.teammate &&
        input.notes !== undefined &&
        !(yield* seesProjectTerms(input.orgId, viewerOfPeople([person.personId])))
      )
        return yield* ownerOnly;
      if (input.confirmHourly !== undefined) {
        if ((yield* CodingAgentCall) !== undefined) return yield* ownerOnly;
        if (
          Object.keys(input).some((key) => !["orgId", "key", "rev", "confirmHourly"].includes(key))
        )
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "Save project edits before confirming the amount.",
          });
        // Issuing an invoice or accepting a quote doesn't move the project's own revision.
        const estimate = hourlyEstimate(
          before,
          yield* moneyOf(input.orgId, before.recordId, AVALON_OWNER_LEVEL),
        );
        if (
          estimate === undefined ||
          "problem" in estimate ||
          estimate.remaining.minor === 0 ||
          estimate.remaining.minor !== input.confirmHourly.minor ||
          estimate.remaining.currency !== input.confirmHourly.currency
        )
          return yield* new AvalonChatError({
            reason: "conflict",
            message: "Billing changed. Review the current amount before confirming.",
          });
        const row = yield* saved(
          person,
          input.orgId,
          input.key,
          "projects",
          { fields: { agreedTotal: estimate.total } },
          input.rev,
        );
        return { before, row };
      }
      const partyId =
        input.party === undefined
          ? undefined
          : input.party === null
            ? null
            : (yield* inList(input.orgId, input.party, "clients")).recordId;
      const row = yield* saved(
        person,
        input.orgId,
        input.key,
        "projects",
        {
          ...defined({
            title: input.name,
            owner: input.owner,
            notes: input.notes,
            sensitive: input.sensitive,
            state: input.state,
            partyId,
          }),
          ...(yield* targetOf(input.orgId, input.targetAt, input.targetAllDay)),
          ...campaignOf(input.campaign),
          fields: fieldsOf({ repos: input.repos, ...spineFields(input) }),
        },
        input.rev,
      );
      return { before, row };
    }),
  );
  yield* tellMoved(person, before, row);
  return yield* projectOut(
    row,
    viewer.teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL,
  );
});

/**
 * Someone logs contact by hand, and with `next` the follow-up it leaves, theirs to do, in the same
 * transaction: both land or neither. A member logs on any client they see. Open client pages read
 * again when it commits.
 */
export const logTouch = Effect.fn("AvalonWork.logTouch")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonTouchLogInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const { person } = viewer;
  const records = yield* AvalonRecords;
  const now = yield* Clock.currentTimeMillis;
  const at = input.at === undefined ? now : calendarTimeMillis(input.at);
  // A member's requests have their own keys, so a retry never finds someone else's.
  const origin = viewer.teammate ? `member:${person.personId}:touch` : "owner:touch";
  const { touch, partyId } = yield* asViewer(
    viewer,
    Effect.gen(function* () {
      const party = viewer.teammate
        ? yield* memberParty(person.personId, input.orgId, { key: input.party }, false)
        : yield* inList(input.orgId, input.party, "clients");
      const logged = yield* Touches.logTouch(
        input.orgId,
        {
          partyId: party.recordId,
          kind: input.kind,
          at,
          note: input.note ?? "",
          personId: person.personId,
          by: { kind: "person", id: person.personId },
          originKey: `${origin}:${input.clientRequestId}`,
          now,
        },
        viewer.teammate ? viewerOfPeople([person.personId]) : AVALON_OWNER_LEVEL,
      );
      const { next } = input;
      if (next !== undefined)
        yield* records.create(input.orgId, writerOf(viewer), {
          originKey: `${origin}-next:${input.clientRequestId}`,
          requestHash: requestHashOf({ clientRequestId: input.clientRequestId, ...next }),
          title: next.title,
          owner: me(person),
          category: "task",
          side: "ours",
          partyId: party.recordId,
          dueAt:
            next.dueAt === undefined
              ? null
              : yield* dueMillis(input.orgId, next.dueAt, next.dueAllDay),
          dueAllDay: next.dueAt !== undefined && next.dueAllDay === true,
        });
      return { touch: logged, partyId: party.recordId };
    }),
  );
  yield* records.announce(input.orgId, [partyId]);
  return touch;
});

/** Takes a logged contact back: the owner level any, a member one they logged on a client they see. */
export const removeTouch = Effect.fn("AvalonWork.removeTouch")(function* (
  people: ReadonlyArray<PersonIdentity>,
  input: AvalonTouchRemoveInput,
) {
  const viewer = yield* viewerOf(people, input.orgId);
  const now = yield* Clock.currentTimeMillis;
  const remove = read(Touches.removeTouch(input.orgId, input.touchId, now));
  // Read before it goes: which client's page shows it.
  const shown = yield* read(Touches.loggedBy(input.orgId, input.touchId));
  const removed = viewer.teammate
    ? yield* asViewer(
        viewer,
        Effect.gen(function* () {
          const { personId } = viewer.person;
          if (!(yield* switchedOn(input.orgId, viewerOfPeople([personId]))))
            return yield* ownerOnly;
          const logged = yield* read(Touches.loggedBy(input.orgId, input.touchId));
          if (logged === undefined) return false;
          // One on a client they don't see answers as one already gone.
          const reached = yield* read(teamClients(input.orgId, personId, [logged.partyId]));
          if (!reached.has(logged.partyId)) return false;
          if (logged.byKind !== "person" || logged.byId !== viewer.person.personId)
            return yield* new AvalonChatError({
              reason: "not_allowed",
              message: "Only the person who logged a contact or an owner can remove it.",
            });
          return yield* remove;
        }),
      )
    : yield* remove;
  if (removed && shown !== undefined)
    yield* (yield* AvalonRecords).announce(input.orgId, [shown.partyId]);
  return { removed };
});
