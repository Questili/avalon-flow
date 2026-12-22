import { cutText } from "../text.ts";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonWidgetId,
  type AvalonOrgId,
  AvalonPersonId,
  AvalonWakeupId,
  STORED_ID,
} from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { shortHash } from "../shortHash.ts";
import { typedSql } from "../chat/keySent.ts";
import { effectiveAudience, turnAsker, turnChat } from "../lead/Audience.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import {
  followsOutsideRead,
  OUTSIDE_ASK,
  outsideRead,
  outsideStamp,
  renderSource,
} from "../lead/OutsideContent.ts";
import { ownerLevel, ownerLevelSql } from "../people/AvalonAccess.ts";
import { holds } from "../people/handoverRows.ts";
import { signedIn } from "../people/signedIn.ts";
import { choiceCardState } from "../widgets/choiceCard.ts";
import { dayWord } from "../questions/rules.ts";
import { directChatWith } from "../triggers/deferralOrigin.ts";
import { companyMoney } from "./companyProfile.ts";
import { AvalonRecords } from "./AvalonRecords.ts";
import type { Lead } from "./leadWork.ts";
import { contactAll } from "./contactDetails.ts";
import { fieldText, parseFields } from "./lists.ts";
import { ownerZone, type FieldChange, type RecordRow } from "./recordRows.ts";
import { regionOf } from "./region.ts";
import { FUNDED_BY } from "./reimbursement.ts";
import { orgOwner } from "./toolNames.ts";

/**
 * A client's printed details (`gendocs/facts.ts`) an agent writes that no person typed in the turn
 * wait for an owner-level tap on one card; documents print the old value until then. Proposals
 * live in `avalon_profile_changes` under `uf_`, one row per card, beside the shell's and numbers'.
 */
const UNCONFIRMED_CHANGE = "uf_";

const PRINTED = ["title", "address", "gstin", "placeOfSupply", "terms"] as const;
export type PrintedField = (typeof PRINTED)[number];
export const PRINTED_FIELDS: ReadonlyArray<PrintedField> = PRINTED;
/**
 * A contact's details mail and invoices go to: every email or phone (main first, as one value),
 * and the mark that sends a client's invoices to it. Held only after outside text (`heldContact`).
 */
const CONTACT = ["email", "phone", "billing"] as const;
export type ContactField = (typeof CONTACT)[number];
/** An expense's payee (vendor or linked vendor party) or who funded it: held after outside text. */
const EXPENSE = ["vendor", FUNDED_BY, "partyId"] as const;
export type ExpenseField = (typeof EXPENSE)[number];
export type HeldField = PrintedField | ContactField | ExpenseField;
const isContact = (field: HeldField): field is ContactField =>
  (CONTACT as ReadonlyArray<string>).includes(field);
const isExpense = (field: HeldField): field is ExpenseField =>
  (EXPENSE as ReadonlyArray<string>).includes(field);
/** How a contact's several emails or phones are one held value: none holds ", " (`avalonEmailOk`). */
const LIST_JOIN = ", ";
const listOfValue = (value: string | null) =>
  value === null ? [] : value.split(LIST_JOIN).filter((one) => one.trim() !== "");

/** Outer whitespace ignored, nothing else: "1.5%" is not "15%". */
const same = (a: string | null, b: string | null) => (a?.trim() ?? null) === (b?.trim() ?? null);
/**
 * How a typed value is matched: case, spaces, hyphens and slashes ignored, so "29 abcde-1234f1z5"
 * is "29ABCDE1234F1Z5"; marks, signs and a point or comma between digits kept.
 */
const gentle = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<!\p{N})[.,]|[.,](?!\p{N})/gu, "")
    .replace(/[\s\p{Pd}/]/gu, "");
const EDGES =
  /^[\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'.,;:!?…।॥。、¡¿]+|[\p{Ps}\p{Pe}\p{Pi}\p{Pf}"'.,;:!?…।॥。、¡¿]+$/gu;
/** A text's words, folded, without the quotes, brackets and sentence marks around each. */
const words = (text: string) =>
  text
    .split(/\s+/u)
    .map((word) => gentle(word.replace(EDGES, "")))
    .filter((word) => word !== "");
/** Whether a run of whole words of one message folds to the value. */
const typedIn = (said: string, messages: ReadonlyArray<ReadonlyArray<string>>) =>
  messages.some((message) =>
    message.some((_, start) => {
      let run = "";
      for (const word of message.slice(start)) {
        run += word;
        if (run === said) return true;
        if (!said.startsWith(run)) return false;
      }
      return false;
    }),
  );
/** A value as typed values are matched (`gentle`), whole. */
const folded = (value: string) => words(value).join("");
/** What a client's printed field, or a contact's detail, holds now. */
const holding = (
  record: Pick<RecordRow, "title" | "fieldsJson"> & { readonly partyId?: string | null },
  field: HeldField,
) => {
  if (field === "title") return record.title;
  if (field === "partyId") return record.partyId ?? null;
  const fields = parseFields(record.fieldsJson);
  if (field === "email" || field === "phone")
    return contactAll(fields, field).join(LIST_JOIN) || null;
  return fieldText(fields, field);
};

const Item = Schema.Struct({
  field: Schema.Literals([...PRINTED, ...CONTACT, ...EXPENSE]),
  /** Null clears it. */
  value: Schema.NullOr(Schema.String),
  before: Schema.NullOr(Schema.String),
  from: Schema.NullOr(Schema.String),
  /** The outside text the turn had read, in Avalon's own words, whatever the agent says. */
  read: Schema.optionalKey(Schema.String),
  at: Schema.Number,
});
export type UnconfirmedItem = typeof Item.Type;
const Proposal = Schema.Struct({ recordId: Schema.String, items: Schema.Array(Item) });
const ProposalJson = Schema.fromJsonString(Proposal);
const decodeProposal = Schema.decodeUnknownOption(ProposalJson);
const encodeProposal = Schema.encodeEffect(ProposalJson);

type Proposal = typeof Proposal.Type;
const BatchJson = Schema.fromJsonString(Schema.Struct({ entries: Schema.Array(Proposal) }));
const decodeBatch = Schema.decodeUnknownOption(BatchJson);
const encodeBatch = Schema.encodeEffect(BatchJson);
// The widget's unique decision row keeps the whole batch. A single entry keeps the legacy shape.
const proposals = (patch: string): ReadonlyArray<Proposal> =>
  Option.match(decodeBatch(patch), {
    onNone: () => [Option.getOrThrow(decodeProposal(patch))],
    onSome: ({ entries }) => entries,
  });
const encodeProposals = (entries: ReadonlyArray<Proposal>) =>
  (entries.length === 1 ? encodeProposal(entries[0]!) : encodeBatch({ entries })).pipe(
    Effect.orDie,
  );

type Turn = Pick<Lead, "orgId" | "agentId" | "wakeupId">;

/**
 * The proposals `reader` may read: one made after an outside read only in the chat its turn
 * answered, the rest as made. With no reader (Avalon's own upkeep of the cards), all of them.
 */
const readableBy = Effect.fn("AvalonUnconfirmed.readableBy")(function* <
  A extends { readonly agentId: string; readonly wakeupId: string },
>(orgId: AvalonOrgId, reader: Turn | undefined, rows: ReadonlyArray<A>) {
  if (reader === undefined) return rows;
  const here = (yield* turnChat(reader))?.chatId;
  return yield* Effect.filter(rows, (row) =>
    Effect.gen(function* () {
      const made = { orgId, agentId: AvalonAgentId.make(row.agentId), wakeupId: row.wakeupId };
      if ((yield* outsideStamp(made)) === undefined) return true;
      return here !== undefined && (yield* turnChat(made))?.chatId === here;
    }),
  );
});

/**
 * What people of the company wrote themselves in the messages that woke this turn, folded; `owner`
 * when an owner-level person wrote it in their own direct chat.
 */
const ownWords = Effect.fn("AvalonUnconfirmed.ownWords")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string; owner: number }>`SELECT m.body,
      (c.kind = 'direct' AND ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))})
        AS owner
    FROM avalon_events e
    JOIN avalon_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    JOIN avalon_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND json_extract(e.json, '$.origin') IS NULL
      AND m.author_person_id IS NOT NULL AND ${sql.literal(typedSql("m"))}
    ORDER BY e.event_id`;
  return rows.map((row) => ({ words: words(row.body), owner: row.owner === 1 }));
});

/**
 * Of an agent's changes to printed fields, the ones that wait for a person: every value no person
 * of the company typed in a message that woke this turn, and one a person said no to that no
 * owner-level person typed in their own chat. A clear goes in when a person started the turn and
 * nothing from outside came into it. A value equal to the one kept is no change.
 */
export const heldBack = Effect.fn("AvalonUnconfirmed.heldBack")(function* (
  turn: Turn,
  asked: ReadonlyArray<{
    readonly field: PrintedField;
    readonly value: string | null;
    readonly before: string | null;
  }>,
  recordId?: string,
) {
  const changing = asked.filter((one) => !same(one.value, one.before));
  if (changing.length === 0) return [];
  const messages = yield* ownWords(turn);
  const said = messages.map((one) => one.words);
  const ownerSaid = messages.flatMap((one) => (one.owner ? [one.words] : []));
  const declined = recordId === undefined ? [] : yield* declinedFor(turn.orgId, [recordId], turn);
  const clears =
    said.length > 0 &&
    !(yield* outsideRead(turn)) &&
    !(yield* followsOutsideRead(turn.orgId, turn.wakeupId));
  return changing.filter((one) => {
    if (one.value === null) return !clears;
    const value = folded(one.value);
    const no = declined.some((item) => item.field === one.field && folded(item.value) === value);
    return value === "" || !typedIn(value, no ? ownerSaid : said);
  });
});

/**
 * Of an agent's changes to a contact's details after outside text, the ones that wait for a
 * person: an email or phone no person of the company typed in a message that woke this turn, and
 * any change to who gets the invoices. Before any outside read nothing waits.
 */
export const heldContact = Effect.fn("AvalonUnconfirmed.heldContact")(function* (
  turn: Turn,
  asked: ReadonlyArray<{
    readonly field: ContactField;
    readonly value: string | null;
    readonly before: string | null;
  }>,
) {
  const changing = asked.filter((one) => !same(one.value, one.before));
  if (changing.length === 0) return [];
  if (!(yield* outsideRead(turn)) && !(yield* followsOutsideRead(turn.orgId, turn.wakeupId)))
    return [];
  const said = (yield* ownWords(turn)).map((one) => one.words);
  return changing.filter((one) => {
    if (one.field === "billing" || one.value === null) return true;
    const had = new Set(listOfValue(one.before).map(folded));
    return listOfValue(one.value).some(
      (value) => !had.has(folded(value)) && !typedIn(folded(value), said),
    );
  });
});

/**
 * Of an agent's changes to an expense's vendor or funder after outside text, all of them wait for
 * an owner or books holder's tap. Before any outside read nothing waits here.
 */
export const heldExpense = Effect.fn("AvalonUnconfirmed.heldExpense")(function* (
  turn: Turn,
  asked: ReadonlyArray<{
    readonly field: ExpenseField;
    readonly value: string | null;
    readonly before: string | null;
  }>,
) {
  const changing = asked.filter((one) => !same(one.value, one.before));
  if (changing.length === 0) return [];
  if (!(yield* outsideRead(turn)) && !(yield* followsOutsideRead(turn.orgId, turn.wakeupId)))
    return [];
  return changing;
});

/**
 * Values a person said no to on Avalon's card (Not this) for these clients, newest first, for every
 * agent while the field doesn't hold them: who said no is kept on the row (`answerUnconfirmed`).
 * Only a card that proposed one value: a no to several may have been to any one of them. A no is
 * over once an owner-level person set that field by hand after it; only a new Not this counts.
 */
const declinedFor = Effect.fn("AvalonUnconfirmed.declined")(function* (
  orgId: AvalonOrgId,
  recordIds: ReadonlyArray<string>,
  reader: Turn | undefined,
) {
  if (recordIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    patch: string;
    at: number;
    name: string | null;
    title: string;
    partyId: string | null;
    fieldsJson: string;
    agentId: string;
    wakeupId: string;
  }>`SELECT c.patch_json AS patch, c.declined_at AS at, p.display_name AS name, r.title,
      r.party_id AS "partyId", r.fields_json AS "fieldsJson", c.agent_id AS "agentId",
      c.wakeup_id AS "wakeupId"
    FROM avalon_profile_changes c
    JOIN avalon_records r ON r.org_id = c.org_id
      AND r.record_id = json_extract(c.patch_json, '$.recordId')
      AND r.register_id IN ('clients', 'contacts', 'expenses')
    LEFT JOIN avalon_people p ON p.org_id = c.org_id
      AND p.person_id = json_extract(c.patch_json, '$.declinedBy')
    WHERE c.org_id = ${orgId} AND substr(c.change_id, 1, 3) = ${UNCONFIRMED_CHANGE}
      AND c.declined_at IS NOT NULL AND json_extract(c.patch_json, '$.declinedBy') IS NOT NULL
      AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND NOT EXISTS (SELECT 1 FROM avalon_record_changes ch, json_each(ch.fields_json) f
        WHERE ch.org_id = c.org_id AND ch.record_id = r.record_id AND ch.at > c.declined_at
          AND ch.actor_kind = 'person'
          AND ${sql.literal(ownerLevelSql("ch.org_id", "ch.actor_id"))}
          AND json_extract(f.value, '$.field') = json_extract(c.patch_json, '$.items[0].field'))
    ORDER BY c.declined_at DESC, c.rowid DESC`;
  return (yield* readableBy(orgId, reader, rows)).flatMap((row) =>
    Option.toArray(decodeProposal(row.patch)).flatMap((proposal) =>
      proposal.items.length !== 1
        ? []
        : proposal.items.flatMap((item) =>
            item.value === null || folded(holding(row, item.field) ?? "") === folded(item.value)
              ? []
              : [
                  {
                    client: row.title,
                    field: item.field,
                    value: item.value,
                    name: row.name ?? "the owner",
                    at: row.at,
                  },
                ],
          ),
    ),
  );
});

/** When a no was said, as Avalon's other agent-read lines say a day, in the company's zone. */
const saidOn = Effect.fn("AvalonUnconfirmed.saidOn")(function* (orgId: AvalonOrgId) {
  const zone = yield* ownerZone(orgId);
  const now = yield* Clock.currentTimeMillis;
  return (at: number) => dayWord(at, now, zone);
});

const LABELS: Readonly<Record<Exclude<HeldField, "gstin">, string>> = {
  title: "Name",
  address: "Billing address",
  placeOfSupply: "Place of supply",
  terms: "Terms",
  email: "Email",
  phone: "Phone",
  billing: "Gets the invoices",
  vendor: "Vendor",
  fundedBy: "Funded by",
  partyId: "Vendor",
};
/** What the company's country calls a tax number; any other field by its plain name. */
const labeller = Effect.fn("AvalonUnconfirmed.labels")(function* (orgId: AvalonOrgId) {
  const { country } = yield* companyMoney(orgId);
  const tax = regionOf(country)?.taxIdLabel ?? "Tax number";
  return (field: HeldField) => (field === "gstin" ? tax : LABELS[field]);
});
/** Resolves person ids (`fundedBy`) and vendor ids (`partyId`) into readable names for the card. */
const valuer = Effect.fn("AvalonUnconfirmed.valuer")(function* (
  orgId: AvalonOrgId,
  items: ReadonlyArray<Pick<UnconfirmedItem, "field" | "value" | "before">>,
) {
  const pick = (field: HeldField) => [
    ...new Set(
      items.flatMap((one) =>
        one.field === field ? [one.value, one.before].filter((v): v is string => v !== null) : [],
      ),
    ),
  ];
  const personIds = pick(FUNDED_BY).flatMap((v) => (v.startsWith("person:") ? [v.slice(7)] : []));
  const partyIds = pick("partyId");
  const sql = yield* SqlClient.SqlClient;
  const people = new Map(
    (personIds.length === 0
      ? []
      : yield* sql<{ id: string; name: string }>`SELECT person_id AS id, display_name AS name
          FROM avalon_people WHERE org_id = ${orgId} AND person_id IN ${sql.in(personIds)}`
    ).map((r) => [r.id, r.name]),
  );
  const parties = new Map(
    (partyIds.length === 0
      ? []
      : yield* sql<{ id: string; title: string }>`SELECT record_id AS id, title
          FROM avalon_records WHERE org_id = ${orgId} AND record_id IN ${sql.in(partyIds)}`
    ).map((r) => [r.id, r.title]),
  );
  return (field: HeldField, value: string | null) =>
    field === FUNDED_BY && value?.startsWith("person:")
      ? (people.get(value.slice(7)) ?? value)
      : field === "partyId" && value !== null
        ? (parties.get(value) ?? value)
        : valueText(field, value);
});
/** A held value as the card reads it: the invoices mark as yes or no, funder null as company. */
const valueText = (field: HeldField, value: string | null) =>
  field === "billing"
    ? value === null
      ? "no"
      : "yes"
    : field === FUNDED_BY && value === null
      ? "company"
      : value;
/** What uses the held values until the tap: a client's documents, a contact's mail, or an expense. */
const usedBy = (fields: ReadonlyArray<HeldField>) =>
  fields.some(isExpense)
    ? "money records use"
    : fields.some(isContact)
      ? "mail and invoices use"
      : "invoices and quotes print";

const SHOWN_MAX = 600;
const shown = (value: string | null) =>
  value === null
    ? "none"
    : cutText(value, SHOWN_MAX, { mark: (omitted) => `… (${omitted} more characters)` });

/** Who confirms: for an expense, the asker if they hold books else an owner; otherwise an owner-level holder or org owner. */
const confirmer = Effect.fn("AvalonUnconfirmed.confirmer")(function* (
  orgId: AvalonOrgId,
  record: Pick<RecordRow, "ownerKind" | "ownerId">,
  options?: { readonly lead?: Turn | undefined; readonly expense?: boolean | undefined },
) {
  let holder: string | null = null;
  if (options?.expense === true) {
    const asker = options.lead === undefined ? null : yield* turnAsker(options.lead);
    if (asker !== null && (yield* holds(orgId, asker, "books").pipe(Effect.orDie))) holder = asker;
    else if (
      record.ownerKind === "person" &&
      (yield* holds(orgId, AvalonPersonId.make(record.ownerId), "books").pipe(Effect.orDie))
    )
      holder = record.ownerId;
    else holder = yield* orgOwner(orgId);
  } else {
    holder =
      record.ownerKind === "person" &&
      (yield* ownerLevel(orgId, AvalonPersonId.make(record.ownerId)).pipe(Effect.orDie))
        ? record.ownerId
        : yield* orgOwner(orgId);
  }
  if (holder === null) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${orgId} AND person_id = ${holder}`;
  return { personId: AvalonPersonId.make(holder), name: person?.name ?? "the owner" };
});

const pendingRows = Effect.fn("AvalonUnconfirmed.pending")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  reader: Turn | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    changeId: string;
    widgetId: string | null;
    patch: string;
    entry: string;
    chatId: string | null;
    open: number;
    agentId: string;
    wakeupId: string;
  }>`
    SELECT c.change_id AS "changeId", c.widget_id AS "widgetId", c.patch_json AS patch, e.value AS entry,
      w.chat_id AS "chatId", (w.widget_id IS NOT NULL AND w.closed_at IS NULL) AS open,
      c.agent_id AS "agentId", c.wakeup_id AS "wakeupId"
    FROM avalon_profile_changes c LEFT JOIN avalon_widgets w
      ON w.org_id = c.org_id AND w.widget_id = c.widget_id,
      json_each(COALESCE(json_extract(c.patch_json, '$.entries'), json_array(json(c.patch_json)))) e
    WHERE c.org_id = ${orgId} AND substr(c.change_id, 1, 3) = ${UNCONFIRMED_CHANGE}
      AND c.applied_at IS NULL AND c.declined_at IS NULL
      AND json_extract(e.value, '$.recordId') = ${recordId}
    ORDER BY c.rowid`;
  return (yield* readableBy(orgId, reader, rows)).flatMap((row) =>
    Option.toArray(decodeProposal(row.entry)).map((proposal) => ({ ...row, proposal })),
  );
});

const sameItem = (a: UnconfirmedItem, b: Pick<UnconfirmedItem, "field" | "value">) =>
  a.field === b.field && same(a.value, b.value);
const itemsKey = (items: ReadonlyArray<UnconfirmedItem>) =>
  stableStringify(items.map(({ at: _at, ...one }) => one));
const hashed = (text: string) => `${UNCONFIRMED_CHANGE}${shortHash(text, 32)}`;

/** Whether a card is still open and waits on the person who confirms now. */
const awaits = Effect.fn("AvalonUnconfirmed.awaits")(function* (
  orgId: AvalonOrgId,
  widgetId: string | null,
  personId: AvalonPersonId | undefined,
) {
  if (widgetId === null || personId === undefined) return false;
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM avalon_widgets w
    WHERE w.org_id = ${orgId} AND w.widget_id = ${widgetId} AND w.closed_at IS NULL
      AND EXISTS (SELECT 1 FROM json_each(w.awaiting_json) WHERE value = ${personId})`;
  return rows.length > 0;
});

const cardSubjects = Effect.fn("AvalonUnconfirmed.cardSubjects")(function* (
  orgId: AvalonOrgId,
  entries: ReadonlyArray<Proposal>,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ recordId: string; key: string; title: string }>`SELECT
      record_id AS "recordId", key, title FROM avalon_records
    WHERE org_id = ${orgId} AND record_id IN ${sql.in(entries.map((one) => one.recordId))}`;
  const byId = new Map(rows.map((row) => [row.recordId, row]));
  return entries.map((proposal) => ({ ...byId.get(proposal.recordId)!, proposal }));
});

const bindBatch = Effect.fn("AvalonUnconfirmed.bindBatch")(function* (
  orgId: AvalonOrgId,
  changeId: string,
  widget: { readonly widgetId: string; readonly revision: number },
  entries: ReadonlyArray<Proposal>,
) {
  const sql = yield* SqlClient.SqlClient;
  const patch = yield* encodeProposals(entries);
  yield* sql`UPDATE avalon_profile_changes SET widget_id = ${widget.widgetId},
      base_rev = ${widget.revision}, patch_json = ${patch}
    WHERE org_id = ${orgId} AND change_id = ${changeId}`;
});

const factsCard = (
  changes: ReadonlyArray<{
    readonly key: string;
    readonly title: string;
    readonly proposal: { readonly items: ReadonlyArray<UnconfirmedItem> };
  }>,
  label: (field: HeldField) => string,
  format: (field: HeldField, value: string | null) => string | null = valueText,
) => ({
  question:
    changes.length === 1
      ? `${changes[0]!.proposal.items.length === 1 ? "Use this" : "Use these"} for ${changes[0]!.title}?`
      : "Use these client details?",
  detail: cardDetail(changes, label, format),
  options: [
    { label: "Use it", kind: "yes" },
    { label: "Not this", kind: "no" },
  ] as const,
});

const reviseBatch = Effect.fn("AvalonUnconfirmed.reviseBatch")(function* (
  orgId: AvalonOrgId,
  widgetId: string,
  changeId: string,
  remaining: ReadonlyArray<Proposal>,
  label: (field: HeldField) => string,
  settled?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const chat = Option.getOrThrow(yield* Effect.serviceOption(AvalonChatService));
  const [open] = yield* sql<{ revision: number }>`SELECT revision FROM avalon_widgets
    WHERE org_id = ${orgId} AND widget_id = ${widgetId} AND closed_at IS NULL`;
  if (open === undefined) return;
  const subjects = yield* cardSubjects(orgId, remaining);
  const format = yield* valuer(
    orgId,
    subjects.flatMap((one) => one.proposal.items),
  );
  const card = factsCard(subjects, label, format);
  const detail = settled === undefined ? card.detail : `${card.detail}\n\n${settled}`;
  yield* chat.reviseChoice({
    orgId,
    widgetId: AvalonWidgetId.make(widgetId),
    expectedRevision: open.revision,
    state: choiceCardState({ ...card, detail }),
    rebind: (widget) =>
      bindBatch(orgId, changeId, widget, remaining).pipe(
        Effect.provideService(SqlClient.SqlClient, sql),
      ),
  });
});

const fits = (item: Pick<UnconfirmedItem, "value">) =>
  item.value === null || item.value.length <= SHOWN_MAX;

/** A new row's id: a retry's own card-less row, else one this client's rows haven't used. */
const rowId = Effect.fn("AvalonUnconfirmed.rowId")(function* (
  orgId: AvalonOrgId,
  base: string,
  retry: string | undefined,
) {
  if (retry !== undefined) return retry;
  const sql = yield* SqlClient.SqlClient;
  const [made] = yield* sql<{ taken: number; last: number }>`SELECT
      COALESCE(MAX(change_id = ${base}), 0) AS taken, COALESCE(MAX(rowid), 0) AS last
    FROM avalon_profile_changes WHERE org_id = ${orgId}`;
  return !made?.taken ? base : hashed(`${base}|${made.last}`);
});

/**
 * Keeps held-back values on the record and asks who confirms on one card in their chat with the
 * agent; a newer card takes in the older one's other fields and replaces it once shown. A value
 * too long for the card waits with no card. Returns the line the agent's tool answer carries.
 */
export const propose = Effect.fn("AvalonUnconfirmed.propose")(function* (
  lead: Lead,
  record: Pick<RecordRow, "recordId" | "key" | "title" | "fieldsJson" | "ownerKind" | "ownerId"> & {
    readonly partyId?: string | null;
  },
  given: ReadonlyArray<{
    readonly field: HeldField;
    readonly value: string | null;
    readonly before: string | null;
  }>,
  heardFrom: string | undefined,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const orgId = lead.orgId;
      const now = yield* Clock.currentTimeMillis;
      const label = yield* labeller(orgId);
      const expense = given.some((one) => isExpense(one.field));
      const who = yield* confirmer(orgId, record, { lead, expense });
      const name = who?.name ?? "the owner";
      // A value a person said no to is told, with who and when, and never asked again (`heldBack`).
      const declined = yield* declinedFor(orgId, [record.recordId], lead);
      const noTo = ({ field, value }: (typeof given)[number]) =>
        value === null
          ? undefined
          : declined.find((item) => item.field === field && folded(item.value) === folded(value));
      const held = given.filter((one) => noTo(one) === undefined);
      const older = yield* pendingRows(orgId, record.recordId, lead);
      // An item whose field changed since it was proposed is no longer asked.
      const live = (item: UnconfirmedItem) => same(holding(record, item.field), item.before);
      const stamp = yield* outsideStamp(lead);
      const read = stamp === undefined ? undefined : renderSource(stamp, false, who?.personId);
      const from = heardFrom?.trim() || read || null;
      const fromRead = read === undefined ? {} : { read };
      const store = Effect.fn("AvalonUnconfirmed.store")(function* (
        changeId: string,
        items: ReadonlyArray<UnconfirmedItem>,
        by: { readonly agentId: string; readonly wakeupId: string } = lead,
      ) {
        const patch = yield* encodeProposal({ recordId: record.recordId, items }).pipe(
          Effect.orDie,
        );
        yield* sql`INSERT INTO avalon_profile_changes (org_id, change_id, agent_id, wakeup_id,
        patch_json, base_rev, proposed_at)
      VALUES (${orgId}, ${changeId}, ${by.agentId}, ${by.wakeupId}, ${patch}, 0, ${now})
      ON CONFLICT (org_id, change_id) DO NOTHING`;
      });
      const decline = (rows: ReadonlyArray<{ readonly changeId: string }>) =>
        rows.length === 0
          ? Effect.void
          : sql`UPDATE avalon_profile_changes SET declined_at = ${now}
          WHERE org_id = ${orgId} AND change_id IN ${sql.in(rows.map((row) => row.changeId))}`.pipe(
              Effect.asVoid,
            );
      const wake = `${orgId}|${lead.agentId}|${lead.wakeupId}|${record.recordId}`;
      const formatGiven = yield* valuer(orgId, given);
      const describe = (some: typeof held) =>
        some
          .map((one) =>
            one.value === null && one.field !== "billing" && one.field !== FUNDED_BY
              ? `removing its ${label(one.field)}`
              : `${label(one.field)} "${formatGiven(one.field, one.value)}"`,
          )
          .join(" and ");
      const uses = usedBy(given.map((one) => one.field));
      const heldField = (item: UnconfirmedItem) => held.some((one) => one.field === item.field);
      // A books holder who never opened their chat with the agent gets it opened for the card,
      // as a routed ask's is (`AvalonAsks.open`).
      const directOf = Effect.fn("AvalonUnconfirmed.directOf")(function* (
        personId: AvalonPersonId,
      ) {
        const found = yield* directChatWith(sql, orgId, personId, lead.agentId);
        const chat = yield* Effect.serviceOption(AvalonChatService);
        if (found !== undefined || !expense || Option.isNone(chat)) return found;
        const opened = chat.value.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: AvalonAgentId.make(lead.agentId) },
        );
        return (yield* Effect.option(opened)).pipe(
          Option.map((one) => one.chatId),
          Option.getOrUndefined,
        );
      });
      // Outside text is kept for no other chat's eyes: refused before anything of it is stored.
      if (stamp !== undefined && held.length > 0) {
        const here = (yield* turnChat({ ...lead, wakeupId: lead.wakeupId }))?.chatId;
        // An expense's payee or funder goes to its books holder's own chat when they asked, or
        // nobody did (a mail rule, a schedule); a teammate's ask still stays in their chat.
        const asker = yield* turnAsker(lead);
        const books =
          held.every((one) => isExpense(one.field)) &&
          (yield* privateTo(lead)) === null &&
          (asker === null || asker === who?.personId);
        const there =
          who === undefined
            ? undefined
            : books
              ? yield* directOf(who.personId)
              : yield* directChatWith(sql, orgId, who.personId, lead.agentId);
        if (there === undefined || (there !== here && !books))
          return `Not kept: ${record.key} (${describe(held)}). ${OUTSIDE_ASK} ${name} can set it on ${record.title}'s page.`;
      }

      // A value the card can't show whole waits on the record alone, one row each: no tap writes it.
      const long = held.filter((one) => !fits(one));
      const stored: Array<string> = [];
      for (const one of long) {
        const items = [{ ...one, from, ...fromRead, at: now }];
        const key = itemsKey(items);
        const retry = older.find((row) => itemsKey(row.proposal.items) === key)?.changeId;
        const changeId = yield* rowId(orgId, hashed(`${wake}|long|${key}`), retry);
        yield* store(changeId, items);
        stored.push(changeId);
      }
      yield* decline(
        older.filter(
          (row) =>
            !row.proposal.items.every(fits) &&
            !stored.includes(row.changeId) &&
            row.proposal.items.some(heldField),
        ),
      );
      const short = held.filter(fits);
      const tooLong =
        long.length === 0
          ? []
          : [
              `Not on a card: ${record.key} (${long.map((one) => label(one.field)).join(" and ")} too long to confirm on a card). ${name} can set it on ${record.title}'s page.`,
            ];
      const day = yield* saidOn(orgId);
      const saidNo = given.flatMap((one) => {
        const no = noTo(one);
        return no === undefined
          ? []
          : [saidNoLine(record.title, describe([one]), no.name, day(no.at))];
      });
      const say = (line?: string) => [line, ...tooLong, ...saidNo].filter(Boolean).join(" ");
      if (short.length === 0) return say();

      const onCard = () =>
        say(unconfirmedOnCard(record.key, record.title, describe(short), name, uses));
      const noCard = (why: string) =>
        say(
          `Not on a card: ${record.key} (${why}); these details are kept unconfirmed, and Avalon Flow asks for a card again when you next call record_update for them. ${capitalized(uses)} what they had; ${DONT} ${record.title}'s.`,
        );
      const carded = older.filter((row) => row.proposal.items.every(fits));
      const latest = carded.at(-1);
      const chatId = who === undefined ? undefined : yield* directOf(who.personId);
      const alreadyOpen =
        latest !== undefined &&
        latest.chatId === chatId &&
        (yield* awaits(orgId, latest.widgetId, who?.personId));
      const asked = (latest?.proposal.items ?? []).filter(live);
      if (alreadyOpen && short.every((one) => asked.some((item) => sameItem(item, one))))
        return onCard();

      const items: ReadonlyArray<UnconfirmedItem> = [
        ...(alreadyOpen ? asked.filter((item) => !heldField(item)) : []),
        ...short.map((one) => ({ ...one, from, ...fromRead, at: now })),
      ];
      // Items copied from a proposal made after an outside read keep its reach: the new row is that
      // proposal's turn's, so it is read only where that one was (`readableBy`).
      const by =
        stamp === undefined &&
        alreadyOpen &&
        latest !== undefined &&
        asked.some((item) => !heldField(item)) &&
        (yield* outsideStamp({ orgId, wakeupId: latest.wakeupId })) !== undefined
          ? latest
          : lead;
      const key = itemsKey(items);
      const changeId = yield* rowId(
        orgId,
        hashed(`${wake}|${key}`),
        carded.find((row) => row.widgetId === null && itemsKey(row.proposal.items) === key)
          ?.changeId,
      );
      const keepWithoutCard = (why: string) =>
        store(changeId, items, by).pipe(Effect.as(noCard(why)));
      if (who === undefined) return yield* keepWithoutCard("no owner is available to confirm");
      if (!(yield* signedIn(orgId, who.personId)))
        return yield* keepWithoutCard(`${name} hasn't signed in`);
      const gate = Option.getOrUndefined(yield* Effect.serviceOption(AvalonLevelGate));
      if (chatId === undefined || gate === undefined)
        return yield* keepWithoutCard("Avalon Flow cannot post in this chat");

      const [open] = yield* sql<{
        widgetId: string;
        changeId: string;
        revision: number;
        patch: string;
      }>`
    SELECT w.widget_id AS "widgetId", c.change_id AS "changeId", w.revision, c.patch_json AS patch
    FROM avalon_profile_changes c JOIN avalon_widgets w
      ON w.org_id = c.org_id AND w.widget_id = c.widget_id
    WHERE c.org_id = ${orgId} AND c.agent_id = ${lead.agentId} AND c.wakeup_id = ${lead.wakeupId}
      AND substr(c.change_id, 1, 3) = ${UNCONFIRMED_CHANGE}
      AND c.applied_at IS NULL AND c.declined_at IS NULL
      AND w.chat_id = ${chatId} AND w.closed_at IS NULL
      AND EXISTS (SELECT 1 FROM json_each(w.awaiting_json) WHERE value = ${who.personId})
    ORDER BY c.rowid LIMIT 1`;
      const batch = open === undefined ? [] : proposals(open.patch);
      const next = { recordId: record.recordId, items };
      const entries = batch.some((one) => one.recordId === record.recordId)
        ? batch.map((one) => (one.recordId === record.recordId ? next : one))
        : [...batch, next];
      const subjects = yield* cardSubjects(orgId, entries);
      const formatCard = yield* valuer(
        orgId,
        subjects.flatMap((one) => one.proposal.items),
      );
      const card = factsCard(subjects, label, formatCard);
      const posted = yield* gate
        .askTo(
          { ...lead, wakeupId: AvalonWakeupId.make(lead.wakeupId) },
          who.personId,
          {
            ...card,
            chatId,
            clientMessageId: `${STORED_ID.unconfirmed}${changeId}`,
            untilAnswered: true,
            ...(open === undefined
              ? {}
              : {
                  revise: {
                    widgetId: AvalonWidgetId.make(open.widgetId),
                    expectedRevision: open.revision,
                  },
                }),
          },
          (widget) =>
            widget === null
              ? Effect.void
              : (open === undefined ? store(changeId, items, by) : Effect.void).pipe(
                  Effect.andThen(bindBatch(orgId, open?.changeId ?? changeId, widget, entries)),
                  Effect.provideService(SqlClient.SqlClient, sql),
                ),
        )
        .pipe(Effect.result);
      if (posted._tag === "Failure")
        return yield* keepWithoutCard(
          posted.failure.reason === "limit"
            ? "the ask limit for this turn"
            : posted.failure.message,
        );
      // Keep other clients on an older batch when this client's new card supersedes its part.
      for (const row of carded) {
        if (row.changeId === (open?.changeId ?? changeId)) continue;
        if (row.widgetId !== null && row.open === 1) {
          const remaining = proposals(row.patch).filter((one) => one.recordId !== record.recordId);
          if (remaining.length > 0) {
            yield* reviseBatch(orgId, row.widgetId, row.changeId, remaining, label);
            continue;
          }
          yield* gate.closeReplaced(lead, [row.widgetId], posted.success.widgetId);
        }
        yield* decline([row]);
      }
      return onCard();
    }),
  );
});

/** A value's own line breaks, shown on one line so they can't draw lines that look like Avalon's. */
const oneLine = (text: string) => text.replace(/\r\n|[\n\r\v\f\u0085\u2028\u2029]/g, " ⏎ ");

const cardDetail = (
  changes: Parameters<typeof factsCard>[0],
  label: (field: HeldField) => string,
  format: (field: HeldField, value: string | null) => string | null = valueText,
) =>
  [
    ...changes.map((one) =>
      [
        ...(changes.length === 1 ? [] : [`${one.key} · ${oneLine(one.title)}`]),
        ...one.proposal.items.map((item) =>
          [
            `${label(item.field)}: ${item.value === null && item.field !== "billing" && item.field !== FUNDED_BY ? "remove it" : oneLine(format(item.field, item.value)!)}`,
            `Now: ${oneLine(shown(format(item.field, item.before)))}`,
            ...(item.from === null && item.read === undefined
              ? ["The agent did not say where it came from."]
              : item.from === null || item.from === item.read
                ? []
                : [`The agent says it came from: ${oneLine(item.from)}`]),
            ...(item.read === undefined ? [] : [`Asked after reading: ${oneLine(item.read)}`]),
          ].join("\n"),
        ),
      ].join(changes.length === 1 ? "\n\n" : "\n"),
    ),
    `${capitalized(
      usedBy(changes.flatMap((one) => one.proposal.items.map((item) => item.field))),
    )} it only after you tap Use it.`,
  ].join("\n\n");

type FactSettlement = {
  readonly field: HeldField;
  readonly value: string | null;
  readonly reason: "already_saved" | "changed_by_hand";
};

const settlementText = (fact: FactSettlement, label: (field: HeldField) => string) => {
  const value = oneLine(shown(fact.value));
  return fact.reason === "already_saved"
    ? `Already saved: ${label(fact.field)} is ${value}.`
    : `Changed by hand since: ${label(fact.field)} is now ${value}.`;
};

/** From the record write's transaction. A settled proposal is not a person's Not this. */
export const closeSavedFacts = Effect.fn("AvalonUnconfirmed.closeSavedFacts")(function* (
  orgId: AvalonOrgId,
  recordId: string,
  fields: ReadonlyArray<FieldChange>,
) {
  const written = new Set(
    fields
      .filter((one) => one.from !== one.to)
      .map((one) =>
        one.field === "emails" ? "email" : one.field === "phones" ? "phone" : one.field,
      ),
  );
  if (![...PRINTED, ...CONTACT, ...EXPENSE].some((field) => written.has(field))) return;
  const pending = (yield* pendingRows(orgId, recordId, undefined)).filter((row) => row.open === 1);
  if (pending.length === 0) return;
  const sql = yield* SqlClient.SqlClient;
  const chat = yield* AvalonChatService;
  const [record] = yield* sql<{
    title: string;
    partyId: string | null;
    fieldsJson: string;
  }>`SELECT title, party_id AS "partyId", fields_json AS "fieldsJson" FROM avalon_records
    WHERE org_id = ${orgId} AND record_id = ${recordId}`;
  if (record === undefined) return;
  const label = yield* labeller(orgId);
  const now = yield* Clock.currentTimeMillis;
  for (const row of pending) {
    if (row.widgetId === null) continue;
    const settled = new Map<HeldField, FactSettlement>();
    for (const item of row.proposal.items) {
      const value = holding(record, item.field);
      if (same(value, item.value))
        settled.set(item.field, { field: item.field, value, reason: "already_saved" });
      else if (written.has(item.field))
        settled.set(item.field, { field: item.field, value, reason: "changed_by_hand" });
    }
    if (settled.size === 0) continue;
    const items = row.proposal.items.filter((one) => !settled.has(one.field));
    const remaining = proposals(row.patch).flatMap((one) =>
      one.recordId !== recordId ? [one] : items.length === 0 ? [] : [{ ...one, items }],
    );
    const text = [...settled.values()].map((one) => settlementText(one, label)).join(" ");
    if (remaining.length > 0) {
      yield* reviseBatch(orgId, row.widgetId, row.changeId, remaining, label, text);
      continue;
    }
    const changed = [...settled.values()].some((one) => one.reason === "changed_by_hand");
    yield* sql`UPDATE avalon_profile_changes
      SET ${sql.literal(changed ? "declined_at" : "applied_at")} = ${now}
      WHERE org_id = ${orgId} AND change_id = ${row.changeId}`;
    yield* chat.closeReplaced({
      orgId,
      widgetId: AvalonWidgetId.make(row.widgetId),
      outcome: {
        title: changed ? "Changed by hand" : "Already saved",
        text: cutText(text, 600, { trimEnd: true }),
        alone: true,
      },
    });
  }
});

/** Each answer line opens with what is true of the record and ends with what to say. */
const DONT = "never say it is added or on the record, or give it as";

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

export const unconfirmedOnCard = (
  key: string,
  title: string,
  what: string,
  name: string,
  uses = usedBy([]),
) =>
  `On the card Avalon Flow showed ${name}: ${key}. Not saved: ${what}. Until ${name} taps Use it, ${uses} what they had; ${DONT} ${title}'s.`;

/** How a value a person said no to may come back. */
const UNLESS_TYPED = "unless the owner or a co-owner types it to you in their own chat";

const saidNoLine = (client: string, what: string, name: string, day: string) =>
  `Not saved, and nothing on ${client} changed: ${name} said no to ${what} on Avalon Flow's card ${day}, so it doesn't ask again ${UNLESS_TYPED}. Invoices and quotes print what they had. Say in one line that ${name} said no to it; ${DONT} ${client}'s.`;

/**
 * Why a question to an owner-level person, in a turn only the owner level reads, about these
 * clients or their deals is not asked: it names a value a person said no to for one of them
 * (`declinedFor`) that no owner-level person typed in their own chat. A client's name, or words of
 * it, never count: every question about them may name them.
 */
export const declinedAsked = Effect.fn("AvalonUnconfirmed.declinedAsked")(function* (
  turn: Turn,
  to: AvalonPersonId,
  about: ReadonlyArray<string>,
  texts: ReadonlyArray<string | undefined>,
) {
  if (about.length === 0) return undefined;
  if (!(yield* ownerLevel(turn.orgId, to).pipe(Effect.orDie))) return undefined;
  if ((yield* effectiveAudience(turn)) !== "owner_only") return undefined;
  const sql = yield* SqlClient.SqlClient;
  const parties = yield* sql<{ id: string | null }>`SELECT CASE WHEN register_id = 'clients'
      THEN record_id ELSE party_id END AS id
    FROM avalon_records WHERE org_id = ${turn.orgId} AND key IN ${sql.in([...new Set(about)])}
      AND register_id IN ('clients', 'deals')
    ORDER BY key`;
  const declined = (yield* declinedFor(
    turn.orgId,
    parties.flatMap((one) => (one.id === null ? [] : [one.id])),
    turn,
  )).filter((one) => one.field !== "title" && !typedIn(folded(one.value), [words(one.client)]));
  if (declined.length === 0) return undefined;
  const asked = texts.flatMap((text) => (text === undefined ? [] : [words(text)]));
  const ownerSaid = (yield* ownWords(turn)).flatMap((one) => (one.owner ? [one.words] : []));
  const named = declined.find(
    (one) => typedIn(folded(one.value), asked) && !typedIn(folded(one.value), ownerSaid),
  );
  if (named === undefined) return undefined;
  const label = yield* labeller(turn.orgId);
  const day = yield* saidOn(turn.orgId);
  return `${named.name} said no to ${label(named.field)} "${named.value}" for ${named.client} on Avalon Flow's card ${day(named.at)}, so it doesn't put it on a card again. If ${named.client} asked for it again, tell ${named.name} so in plain words, with no card: it goes on the record only when the owner or a co-owner types it to you in their own chat. A question that doesn't name "${named.value}" is fine to ask.`;
});

/**
 * What waits unconfirmed on a client, as its read answer says it: never as the client's own. A
 * field changed since it was proposed no longer waits on it.
 */
export const unconfirmedLines = Effect.fn("AvalonUnconfirmed.lines")(function* (
  turn: Turn,
  record: Pick<RecordRow, "recordId" | "ownerKind" | "ownerId" | "title" | "fieldsJson">,
) {
  const { orgId } = turn;
  const newest = new Map<HeldField, UnconfirmedItem & { readonly open: boolean }>();
  for (const row of yield* pendingRows(orgId, record.recordId, turn))
    for (const item of row.proposal.items)
      newest.set(item.field, { ...item, open: row.open === 1 });
  const waiting = [...newest.values()].filter((item) =>
    same(holding(record, item.field), item.before),
  );
  const day = yield* saidOn(orgId);
  const declined = (yield* declinedFor(orgId, [record.recordId], turn)).filter(
    (one, at, all) =>
      all.findIndex(
        (other) => other.field === one.field && folded(other.value) === folded(one.value),
      ) === at,
  );
  if (waiting.length === 0 && declined.length === 0) return [];
  const label = yield* labeller(orgId);
  const name = (yield* confirmer(orgId, record))?.name ?? "the owner";
  return [
    ...waiting.map(
      (item) =>
        `Unconfirmed ${label(item.field)}: ${item.value === null && item.field !== "billing" ? "remove it" : `"${shown(valueText(item.field, item.value))}"`}, from ${item.from ?? "a source not said"}. ${item.open ? `It waits for ${name}'s tap` : "It has no card"} and ${isContact(item.field) ? "mail and invoices don't use it" : "is not on invoices or quotes"}; never state it as fact.`,
    ),
    ...declined.map(
      (one) =>
        `Declined ${label(one.field)}: "${shown(one.value)}": ${one.name} said no to it on Avalon Flow's card ${day(one.at)}. Don't propose it or ask about it again ${UNLESS_TYPED}.`,
    ),
  ];
});

/**
 * The answer on an unconfirmed-details card: an owner-level Use it writes exactly its values,
 * once, while each field still holds what the card showed (one that already holds its value is
 * left as it is); Not this drops them. Undefined for any other card.
 */
export const answerUnconfirmed = Effect.fn("AvalonUnconfirmed.answer")(function* (input: {
  readonly orgId: AvalonOrgId;
  readonly widgetId: string;
  readonly personId: AvalonPersonId;
  readonly confirmed: boolean;
  readonly via: "tap" | "reaction";
  readonly now: number;
}) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const [row] = yield* sql<{ changeId: string; patch: string; done: number }>`
        SELECT change_id AS "changeId", patch_json AS patch,
          (applied_at IS NOT NULL OR declined_at IS NOT NULL) AS done
        FROM avalon_profile_changes WHERE org_id = ${input.orgId} AND widget_id = ${input.widgetId}
          AND substr(change_id, 1, 3) = ${UNCONFIRMED_CHANGE}`;
      if (row === undefined) return undefined;
      const entries = proposals(row.patch);
      const expenseOnly = entries.every((one) => one.items.every((item) => isExpense(item.field)));
      const allowed = expenseOnly
        ? yield* holds(input.orgId, input.personId, "books").pipe(Effect.orDie)
        : yield* ownerLevel(input.orgId, input.personId).pipe(Effect.orDie);
      if (!allowed)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: expenseOnly
            ? "Only an owner or books holder confirms an expense's payee or funder."
            : "Only an owner confirms a client's or contact's details.",
        });
      if (input.via === "reaction")
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Tap Use it or Not this on the card to answer.",
        });
      if (row.done === 1)
        return yield* new AvalonChatError({
          reason: "widget_changed",
          message: "This card was already answered or replaced by a newer one.",
        });
      if (!input.confirmed) {
        const one = entries.length === 1 && entries[0]!.items.length === 1;
        yield* sql`UPDATE avalon_profile_changes SET declined_at = ${input.now}
        ${one ? sql`, patch_json = json_set(patch_json, '$.declinedBy', ${input.personId})` : sql``}
      WHERE org_id = ${input.orgId} AND change_id = ${row.changeId}`;
        return {
          title: "Not used",
          text: expenseOnly
            ? "You said no, so the expense stays as it was."
            : entries.length === 1
              ? "You said no, so the client's details stay as they were."
              : "You said no, so these clients' details stay as they were.",
          alone: true,
        } as const;
      }
      const records = yield* AvalonRecords;
      yield* sql`UPDATE avalon_profile_changes SET applied_at = ${input.now}
    WHERE org_id = ${input.orgId} AND change_id = ${row.changeId}`;
      for (const proposal of entries) {
        const record = yield* records.getById(input.orgId, proposal.recordId);
        const left =
          record === undefined
            ? []
            : proposal.items.filter((item) => !same(holding(record, item.field), item.value));
        if (
          record === undefined ||
          record.state === "dropped" ||
          left.some((item) => !same(holding(record, item.field), item.before))
        )
          return yield* new AvalonChatError({
            reason: "conflict",
            message: expenseOnly
              ? "This expense changed since this card was made, so nothing was changed. Ask for it again."
              : "This client's details changed since this card was made, so nothing was changed. Ask for it again.",
          });
        if (left.length === 0) continue;
        const title = left.find((item) => item.field === "title")?.value;
        const party = left.find((item) => item.field === "partyId");
        // A contact's emails or phones are written as the list, so the main one follows it.
        const changed = Object.fromEntries(
          left.flatMap((item): ReadonlyArray<readonly [string, string | Array<string> | null]> =>
            item.field === "title" || item.field === "partyId"
              ? []
              : item.field === "email" || item.field === "phone"
                ? [[`${item.field}s`, item.value === null ? null : listOfValue(item.value)]]
                : [[item.field, item.value]],
          ),
        );
        yield* records.update(
          input.orgId,
          {
            actor: { _tag: "person", personId: input.personId },
            via: "owner",
            askedBy: input.personId,
          },
          record.key,
          {
            ...(typeof title === "string" ? { title } : {}),
            ...(party === undefined ? {} : { partyId: party.value }),
            ...(Object.keys(changed).length === 0 ? {} : { fields: changed }),
          },
        );
      }
      const contact = entries.some((one) => one.items.some((item) => isContact(item.field)));
      return {
        title: "Saved",
        text: expenseOnly
          ? "Saved. Money records use it from now on."
          : contact
            ? "Saved. Mail and invoices use it from now on."
            : "Saved. Invoices and quotes made from now on print it.",
        alone: true,
      } as const;
    }),
  );
});
