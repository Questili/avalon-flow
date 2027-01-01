import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/** How an out-of-date PDF's refusal ends, for the agent: unless the mail comes back by itself. */
export const MAKE_AGAIN = "Make the mail again to send it as it is now.";
export const isPrintRefusal = (reason: string) => reason.endsWith(MAKE_AGAIN);

/**
 * Which record's page a PDF is, known by its bytes, so a copy of it or one under another name is
 * known as well. Kept for every page printed, before it is filed or sent anywhere.
 */
const PrintFacts = Schema.Struct({
  /** The amount that stands out on the page. */
  amount: Schema.NullOr(Schema.Struct({ label: Schema.String, value: Schema.String })),
  /** The records with money listed on it, such as payments, by kind. */
  listed: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  /** A bill with nothing left to pay by then. */
  isPaid: Schema.Boolean,
  /** A hash of each part of it that changes for its own reason, so a mail can say which did. */
  parts: Schema.Struct({
    /** What the record put there. */
    record: Schema.String,
    /** The company's own details. */
    company: Schema.String,
    /** How the company's pages look. */
    look: Schema.String,
  }),
});
export type PrintFacts = typeof PrintFacts.Type;
const PrintFactsJson = Schema.fromJsonString(PrintFacts);
const encodeFacts = Schema.encodeSync(PrintFactsJson);
const decodeFacts = Schema.decodeUnknownOption(PrintFactsJson);

export type PrintedPage = {
  readonly record: string;
  readonly page: string;
  /** The hash of all it said, without the day it was printed. */
  readonly says: string;
  readonly plain: boolean;
  /** Whose page it is, when it was made as someone below the owner level reads the record. */
  readonly person: string | undefined;
  /** Missing on pages from before this was kept. */
  readonly facts: PrintFacts | undefined;
};

export const keepPrinted = Effect.fn("AvalonPrintedPages.keep")(function* (
  orgId: AvalonOrgId,
  sha256: string,
  one: PrintedPage,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`INSERT OR REPLACE INTO avalon_printed_pages
      (org_id, sha256, record_id, page, says, plain, person_id, facts_json, made_at)
    VALUES (${orgId}, ${sha256}, ${one.record}, ${one.page}, ${one.says}, ${one.plain ? 1 : 0},
      ${one.person ?? null}, ${one.facts === undefined ? null : encodeFacts(one.facts)},
      ${yield* Clock.currentTimeMillis})`;
});

/** The pages these bytes are: one, unless two records print the very same. */
export const printedAs = Effect.fn("AvalonPrintedPages.printedAs")(function* (
  orgId: AvalonOrgId,
  sha256: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{
    record: string;
    page: string;
    says: string;
    plain: number;
    person: string | null;
    facts: string | null;
  }>`SELECT record_id AS record, page, says, plain, person_id AS person, facts_json AS facts
    FROM avalon_printed_pages WHERE org_id = ${orgId} AND sha256 = ${sha256}
    ORDER BY made_at DESC, record_id`;
  return rows.map((row): PrintedPage => ({
    record: row.record,
    page: row.page,
    says: row.says,
    plain: row.plain === 1,
    person: row.person ?? undefined,
    facts: Option.getOrUndefined(decodeFacts(row.facts)),
  }));
});

/** A record's own print in Files: `print:<record>:<field>` (`FROM_PRINT` in the Spaces' store). */
const KEPT = /^print:([^:]+:\d+):(.+)$/s;
/**
 * How a file in Files came to hold the bytes it has. `picked`: a person put them there, by an upload
 * or by bringing an earlier version back, so an old page is what they want. `kept`: it is the PDF a
 * record keeps of itself, since when.
 */
export const bytesCameFrom = Effect.fn("AvalonPrintedPages.cameFrom")(function* (
  orgId: AvalonOrgId,
  fileId: string,
  sha256: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{
    op: string;
    actor: string;
    broughtBack: number | null;
    sourceKey: string | null;
    isPrint: number;
    at: number;
  }>`SELECT h.op, h.actor_kind AS actor, h.brought_back AS "broughtBack",
      h.source_key AS "sourceKey", h.at, EXISTS (SELECT 1 FROM avalon_files p
        WHERE p.org_id = h.org_id AND p.file_id = h.to_parent AND p.role = 'space_prints') AS "isPrint"
    FROM avalon_file_changes h
    WHERE h.org_id = ${orgId} AND h.file_id = ${fileId} AND h.after_sha = ${sha256}
      AND h.op IN ('make', 'write', 'copy')
    ORDER BY h.seq DESC LIMIT 1`;
  if (last === undefined) return { picked: false };
  const kept = KEPT.exec(last.sourceKey ?? "");
  const picked =
    last.actor === "person" &&
    (last.broughtBack === 1 || (last.op !== "copy" && kept === null && last.isPrint === 0));
  return {
    picked,
    ...(kept === null ? {} : { kept: { record: kept[1]!, field: kept[2]!, at: last.at } }),
  };
});
