import { AvalonCompanyBank, regionOf, type AvalonOrgId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { MINUTE_MS } from "../../durations.ts";
import { readProfile, setProfile } from "../../work/companyProfile.ts";
import { fold } from "../../work/nameMatch.ts";
import { kindOfId } from "../engine.ts";
import type { CKind } from "../lang.ts";
import { onScreen } from "../store/readTurns.ts";
import type { Cmd, Raw, RawRow } from "../types.ts";
import type { SpaceAsker } from "./SpaceEngine.ts";
import { everyRow } from "./chatRefs.ts";

/**
 * Bank details are given once. A form for an account starts with the saved ones, and an account an
 * owner adds by hand fills them while they are empty. Invoices print them, so nothing but that hand
 * does: no mail, no import, no agent and no card. What is there is never written over.
 */

/** How long after it an account taken back is an Undo, and takes what it filled along. */
const UNDO_MS = 10 * MINUTE_MS;
type Key = "bankName" | "accountNumber" | "ifsc" | "code";
const isKept = Schema.is(AvalonCompanyBank);

const ensureFilled = Effect.fn("SpaceDetails.ensure")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS avalon_engine_details_filled (
    org_id TEXT NOT NULL,
    record_id TEXT NOT NULL,
    rev INTEGER NOT NULL,
    keys TEXT NOT NULL,
    at INTEGER NOT NULL,
    PRIMARY KEY (org_id, record_id)
  ) STRICT, WITHOUT ROWID`;
});

const isAccount = (kind: CKind, cells: Readonly<Record<string, unknown>>) => {
  const slots = kind.d.takes?.bank_details;
  return slots !== undefined && (slots.type === undefined || cells[slots.type] === slots.type_is);
};
const wordsIn = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const code = (value: unknown) =>
  wordsIn(value)
    .replace(/[\s.-]/gu, "")
    .toUpperCase();

/** What of an account belongs in the saved details, each only as it is kept there. */
const accountIn = (kind: CKind, cells: Readonly<Record<string, unknown>>, codeKey: Key) => {
  const slots = kind.d.takes?.bank_details ?? {};
  const said = (slot: string) => (slots[slot] === undefined ? undefined : cells[slots[slot]]);
  const all: ReadonlyArray<readonly [Key, string]> = [
    ["bankName", wordsIn(said("bank"))],
    ["accountNumber", code(said("number"))],
    [codeKey, code(said("code"))],
  ];
  return all.filter(([, value]) => value !== "");
};

const accountKind = Effect.fnUntraced(function* (asker: SpaceAsker, name: string) {
  const { c } = yield* asker.store.company(asker.org);
  return c.kinds[name]?.d.takes?.bank_details === undefined ? undefined : c.kinds[name];
});

/** After an owner's own save of one account: true when it filled the saved details too. */
export const fillDetails = Effect.fn("SpaceDetails.fill")(function* (
  asker: SpaceAsker,
  command: Cmd,
  recordId: string,
) {
  if (!asker.who.owner || (command.do !== "add" && command.do !== "edit")) return false;
  const { orgId } = asker;
  const kind = yield* accountKind(asker, command.do === "add" ? command.kind : kindOfId(recordId));
  if (kind === undefined) return false;
  // Whoever saved is waiting, so this never stands behind an export or an agent's reading.
  const row = yield* asker.store.record(asker.org, asker.who, recordId).pipe(onScreen());
  if (row === undefined || !isAccount(kind, row.cells)) return false;
  const { bank, country, rev } = yield* readProfile(orgId);
  const codeKey = regionOf(country)?.byState === undefined ? "code" : "ifsc";
  const account = accountIn(kind, row.cells, codeKey);
  // Another account's details stay whole: half of one and half of the other would pay nobody.
  const isOther = account.some(([key, value]) => bank[key] && fold(bank[key]) !== fold(value));
  const isSame = account.some(([key]) => bank[key]);
  if (isOther || (Object.values(bank).some((value) => value !== null) && !isSame)) return false;
  // What somebody else wrote on the record isn't this owner's word.
  const typed = new Set(
    accountIn(kind, command.with, codeKey).map(([key, value]) => `${key}:${value}`),
  );
  const filled = account.filter(
    ([key, value]) =>
      !bank[key] &&
      typed.has(`${key}:${value}`) &&
      isKept({ ...EMPTY, [key]: value } satisfies AvalonCompanyBank),
  );
  if (filled.length === 0) return false;
  const saved = yield* setProfile(
    orgId,
    { _tag: "person", personId: asker.person.personId },
    { bank: Object.fromEntries(filled) },
    rev,
  );
  yield* ensureFilled();
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT INTO avalon_engine_details_filled (org_id, record_id, rev, keys, at)
    VALUES (${orgId}, ${recordId}, ${saved.rev}, ${filled.map(([key]) => key).join(" ")},
      ${yield* Clock.currentTimeMillis})
    ON CONFLICT DO UPDATE SET rev = excluded.rev, keys = excluded.keys, at = excluded.at`;
  return true;
});
const EMPTY: AvalonCompanyBank = {
  accountName: null,
  accountNumber: null,
  ifsc: null,
  bankName: null,
  branch: null,
  upi: null,
};

/** After an owner's Undo of that account: takes back what it filled, unless they changed since. */
export const unfillDetails = Effect.fn("SpaceDetails.unfill")(function* (
  asker: SpaceAsker,
  recordId: string,
) {
  if (!asker.who.owner || (yield* accountKind(asker, kindOfId(recordId))) === undefined) return;
  const { orgId } = asker;
  const sql = yield* SqlClient.SqlClient;
  yield* ensureFilled();
  const [had] = yield* sql<{ rev: number; keys: string }>`DELETE FROM avalon_engine_details_filled
    WHERE org_id = ${orgId} AND record_id = ${recordId}
    RETURNING rev, CASE WHEN at >= ${(yield* Clock.currentTimeMillis) - UNDO_MS}
      THEN keys ELSE '' END AS keys`;
  if (had === undefined || had.keys === "") return;
  if ((yield* readProfile(orgId)).rev !== had.rev) return;
  yield* setProfile(
    orgId,
    { _tag: "person", personId: asker.person.personId },
    { bank: Object.fromEntries(had.keys.split(" ").map((key) => [key, null])) },
    had.rev,
  );
});

export type SavedStarts = (kind: string, field: string) => Raw;

/**
 * What a form for an account starts with: the saved one, by its last digits only. Nothing once it is
 * kept, and for owners alone, since the details are theirs.
 */
export const savedStarts = Effect.fn("SpaceDetails.starts")(function* (
  asker: SpaceAsker,
  space: string,
) {
  if (!asker.who.owner) return undefined;
  const { c } = yield* asker.store.company(asker.org);
  const kind = Object.values(c.kinds).find(
    (one) => one.space === space && one.d.takes?.bank_details !== undefined,
  );
  const slots = kind?.d.takes?.bank_details;
  if (kind === undefined || slots?.digits === undefined) return undefined;
  const { bank } = yield* readProfile(asker.orgId);
  const digits = /\d{3,4}$/u.exec(bank.accountNumber ?? "")?.[0];
  const called = bank.bankName ?? bank.accountName;
  if (digits === undefined || called === null) return undefined;
  const rows = yield* everyRow(asker.orgId as AvalonOrgId, asker.who, { kind: kind.name });
  const isHere = ({ cells }: RawRow) =>
    [slots.digits, slots.number].some(
      (name) => name !== undefined && code(cells[name]).endsWith(digits),
    );
  if (rows.some(isHere)) return undefined;
  const starts = new Map<string, Raw>([
    [slots.digits, digits],
    ...(slots.bank === undefined || bank.bankName === null
      ? []
      : ([[slots.bank, bank.bankName]] as const)),
    ...kind.title
      .filter((name) => kind.fields[name]?.ty.t === "text" && name !== slots.digits)
      .slice(0, 1)
      .map((name) => [name, called] as const),
  ]);
  return (of: string, field: string) => (of === kind.name ? (starts.get(field) ?? null) : null);
});
