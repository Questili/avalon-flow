import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { KinAgentId, type KinOrgId, KinPersonId } from "@t3tools/contracts";
import { typedSql } from "../chat/keySent.ts";
import { effectiveAudience, turnChat } from "../lead/Audience.ts";
import { outsideStamp } from "../lead/OutsideContent.ts";
import { ownerLevel, ownerLevelSql } from "../people/KinAccess.ts";
import { dayWord } from "../questions/rules.ts";
import { companyMoney } from "./companyProfile.ts";
import type { Lead } from "./leadWork.ts";
import { contactAll } from "./contactDetails.ts";
import { fieldText, parseFields } from "./lists.ts";
import { ownerZone, type RecordRow } from "./recordRows.ts";
import { regionOf } from "./region.ts";
import { FUNDED_BY } from "./reimbursement.ts";

/**
 * A client's printed details (`gendocs/facts.ts`) an agent writes that no person typed in the turn
 * wait for an owner-level tap on one card; documents print the old value until then. Proposals
 * live in `kin_profile_changes` under `uf_`, one row per card, beside the shell's and numbers'.
 */
const UNCONFIRMED_CHANGE = "uf_";

const PRINTED = ["title", "address", "gstin", "placeOfSupply", "terms"] as const;

export type PrintedField = (typeof PRINTED)[number];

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

/** How a contact's several emails or phones are one held value: none holds ", " (`kinEmailOk`). */
const LIST_JOIN = ", ";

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
  /** The outside text the turn had read, in Kin's own words, whatever the agent says. */
  read: Schema.optionalKey(Schema.String),
  at: Schema.Number,
});

const Proposal = Schema.Struct({ recordId: Schema.String, items: Schema.Array(Item) });

const ProposalJson = Schema.fromJsonString(Proposal);

const decodeProposal = Schema.decodeUnknownOption(ProposalJson);

type Proposal = typeof Proposal.Type;

type Turn = Pick<Lead, "orgId" | "agentId" | "wakeupId">;

/**
 * The proposals `reader` may read: one made after an outside read only in the chat its turn
 * answered, the rest as made. With no reader (Kin's own upkeep of the cards), all of them.
 */
const readableBy = Effect.fn("KinUnconfirmed.readableBy")(function* <
  A extends { readonly agentId: string; readonly wakeupId: string },
>(orgId: KinOrgId, reader: Turn | undefined, rows: ReadonlyArray<A>) {
  if (reader === undefined) return rows;
  const here = (yield* turnChat(reader))?.chatId;
  return yield* Effect.filter(rows, (row) =>
    Effect.gen(function* () {
      const made = { orgId, agentId: KinAgentId.make(row.agentId), wakeupId: row.wakeupId };
      if ((yield* outsideStamp(made)) === undefined) return true;
      return here !== undefined && (yield* turnChat(made))?.chatId === here;
    }),
  );
});

/**
 * What people of the company wrote themselves in the messages that woke this turn, folded; `owner`
 * when an owner-level person wrote it in their own direct chat.
 */
const ownWords = Effect.fn("KinUnconfirmed.ownWords")(function* (turn: Turn) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ body: string; owner: number }>`SELECT m.body,
      (c.kind = 'direct' AND ${sql.literal(ownerLevelSql("m.org_id", "m.author_person_id"))})
        AS owner
    FROM kin_events e
    JOIN kin_messages m ON m.org_id = e.org_id AND m.message_id = json_extract(e.json, '$.messageId')
      AND m.chat_id = json_extract(e.json, '$.chatId')
    JOIN kin_chats c ON c.org_id = m.org_id AND c.chat_id = m.chat_id
    WHERE e.org_id = ${turn.orgId} AND e.agent_id = ${turn.agentId}
      AND e.wakeup_id = ${turn.wakeupId} AND e.tag = 'chat.message'
      AND json_extract(e.json, '$.origin') IS NULL
      AND m.author_person_id IS NOT NULL AND ${sql.literal(typedSql("m"))}
    ORDER BY e.event_id`;
  return rows.map((row) => ({ words: words(row.body), owner: row.owner === 1 }));
});

/**
 * Values a person said no to on Kin's card (Not this) for these clients, newest first, for every
 * agent while the field doesn't hold them: who said no is kept on the row (`answerUnconfirmed`).
 * Only a card that proposed one value: a no to several may have been to any one of them. A no is
 * over once an owner-level person set that field by hand after it; only a new Not this counts.
 */
const declinedFor = Effect.fn("KinUnconfirmed.declined")(function* (
  orgId: KinOrgId,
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
    FROM kin_profile_changes c
    JOIN kin_records r ON r.org_id = c.org_id
      AND r.record_id = json_extract(c.patch_json, '$.recordId')
      AND r.register_id IN ('clients', 'contacts', 'expenses')
    LEFT JOIN kin_people p ON p.org_id = c.org_id
      AND p.person_id = json_extract(c.patch_json, '$.declinedBy')
    WHERE c.org_id = ${orgId} AND substr(c.change_id, 1, 3) = ${UNCONFIRMED_CHANGE}
      AND c.declined_at IS NOT NULL AND json_extract(c.patch_json, '$.declinedBy') IS NOT NULL
      AND r.record_id IN ${sql.in([...new Set(recordIds)])}
      AND NOT EXISTS (SELECT 1 FROM kin_record_changes ch, json_each(ch.fields_json) f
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

/** When a no was said, as Kin's other agent-read lines say a day, in the company's zone. */
const saidOn = Effect.fn("KinUnconfirmed.saidOn")(function* (orgId: KinOrgId) {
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
const labeller = Effect.fn("KinUnconfirmed.labels")(function* (orgId: KinOrgId) {
  const { country } = yield* companyMoney(orgId);
  const tax = regionOf(country)?.taxIdLabel ?? "Tax number";
  return (field: HeldField) => (field === "gstin" ? tax : LABELS[field]);
});

/**
 * Why a question to an owner-level person, in a turn only the owner level reads, about these
 * clients or their deals is not asked: it names a value a person said no to for one of them
 * (`declinedFor`) that no owner-level person typed in their own chat. A client's name, or words of
 * it, never count: every question about them may name them.
 */
export const declinedAsked = Effect.fn("KinUnconfirmed.declinedAsked")(function* (
  turn: Turn,
  to: KinPersonId,
  about: ReadonlyArray<string>,
  texts: ReadonlyArray<string | undefined>,
) {
  if (about.length === 0) return undefined;
  if (!(yield* ownerLevel(turn.orgId, to).pipe(Effect.orDie))) return undefined;
  if ((yield* effectiveAudience(turn)) !== "owner_only") return undefined;
  const sql = yield* SqlClient.SqlClient;
  const parties = yield* sql<{ id: string | null }>`SELECT CASE WHEN register_id = 'clients'
      THEN record_id ELSE party_id END AS id
    FROM kin_records WHERE org_id = ${turn.orgId} AND key IN ${sql.in([...new Set(about)])}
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
