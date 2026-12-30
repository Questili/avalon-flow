import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonDocKind } from "@t3tools/contracts/avalonDocs";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { oneLine } from "../text.ts";
import { stableBinding, type AvalonViewer } from "../work/teamView.ts";
import { docFilesKeptToOwners, docOwnMoneyDraft, docSeenBy, docSensitiveNow } from "./access.ts";
import { sectionsOf } from "./docBody.ts";

/**
 * Docs' own FTS5 search index (`avalon_doc_search` / `avalon_doc_search_rows`) and fallback scan over
 * `avalon_docs` + `avalon_doc_versions`. Records in a Space have their own search (`spaceEngine/search`).
 */

const isRecordKey = Schema.is(AvalonRecordKey);

const keysOfSearch = (text: string): ReadonlyArray<AvalonRecordKey> => {
  const parts = /^#?([a-z][a-z0-9]*)(?:(?:-| +)(\d+))?$/i.exec(text.trim());
  if (parts === null) return [];
  const prefix = parts[1]!.toUpperCase();
  const number = parts[2];
  if (number !== undefined) {
    const key = `${prefix}-${number}`;
    return isRecordKey(key) ? [key] : [];
  }
  // A company's prefix can itself end in digits. Without a separator, try each valid split.
  const tail = prefix.search(/\d+$/);
  if (tail === -1) return [];
  const keys: Array<AvalonRecordKey> = [];
  for (let split = tail; split < prefix.length; split++) {
    const key = `${prefix.slice(0, split)}-${prefix.slice(split)}`;
    if (isRecordKey(key)) keys.push(key);
  }
  return keys;
};

const SNIPPET_WORDS = 12;

const DOC_KIND_WORDS: Record<Exclude<AvalonDocKind, "other">, string> = {
  prd: "prd prds",
  proposal: "proposal proposals",
  quote: "quote quotes",
  spec: "spec specs",
  notes: "notes",
  report: "report reports",
  playbook: "playbook playbooks",
  policy: "policy policies",
};

const docKindWords = (sql: SqlClient.SqlClient) => {
  const cases = Object.entries(DOC_KIND_WORDS).map(
    ([kind, words]) => sql`WHEN ${kind} THEN ${words}`,
  );
  return sql`(CASE r.category ${sql.join(" ", false)(cases)} ELSE '' END)`;
};

const latestBody = (
  sql: SqlClient.SqlClient,
) => sql`COALESCE((SELECT v.body FROM avalon_doc_versions v
  WHERE v.org_id = r.org_id AND v.record_id = r.record_id ORDER BY v.version DESC LIMIT 1), '')`;

/** Whether SQLite had FTS5 when K320 ran; without it doc search scans `avalon_docs`. */
export const docSearchIndexed = Effect.fn("AvalonDocSearch.indexed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows =
    yield* sql`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'avalon_doc_search'`;
  return rows.length > 0;
});

/** Rewrites one doc's FTS5 row from what is stored now; call inside the write's transaction. */
export const indexDoc = (orgId: string, recordId: string) => indexDocs(orgId, [recordId]);

/** Refreshes the FTS5 index for a set of docs in the caller's write transaction. */
const indexDocs = Effect.fn("AvalonDocSearch.indexDocs")(function* (
  orgId: string,
  recordIds: ReadonlyArray<string>,
) {
  if (recordIds.length === 0 || !(yield* docSearchIndexed())) return;
  const sql = yield* SqlClient.SqlClient;
  const ids = sql.in(recordIds);
  yield* sql`DELETE FROM avalon_doc_search WHERE rowid IN (SELECT id FROM avalon_doc_search_rows
    WHERE org_id = ${orgId} AND record_id IN ${ids})`;
  yield* sql`INSERT INTO avalon_doc_search_rows (org_id, record_id)
    SELECT r.org_id, r.record_id FROM avalon_docs r
    WHERE r.org_id = ${orgId} AND r.record_id IN ${ids}
    ON CONFLICT DO NOTHING`;
  yield* sql`INSERT INTO avalon_doc_search (rowid, title, body, kind)
    SELECT m.id, r.title, ${latestBody(sql)}, ${docKindWords(sql)}
    FROM avalon_docs r
    JOIN avalon_doc_search_rows m ON m.org_id = r.org_id AND m.record_id = r.record_id
    WHERE r.org_id = ${orgId} AND r.record_id IN ${ids}`;
});

export type DocSearchHit = {
  readonly recordId: string;
  readonly key: string;
  readonly kind: "docs";
  readonly title: string;
  readonly snippet: string;
  readonly section?: { readonly id: string; readonly title: string };
  readonly sensitive: boolean;
  readonly closed: boolean;
  readonly updatedAt: number;
  readonly keyed: boolean;
};

type DocSearchRow = {
  readonly recordId: string;
  readonly key: string;
  readonly title: string;
  readonly state: string;
  readonly updatedAt: number;
  readonly sensitive: number;
  readonly snippet: string;
  readonly body: string | null;
};

export const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "")
    .slice(0, 12);

const withoutGrouping = (text: string) =>
  text.replace(/\b\d{1,3}(?:,\d{3})+\b|\b\d{1,2}(?:,\d{2})+,\d{3}\b/g, (amount) =>
    amount.replaceAll(",", ""),
  );
const ungroupedNumber = /\b\d{4,}\b/;
const searchTerms = (text: string) =>
  Array.from(text.matchAll(/"([^"]+)"|([^"]+)/g))
    .flatMap((match) => {
      const words = wordsOf(withoutGrouping(match[1] ?? match[2] ?? ""));
      return match[1] === undefined || words.length === 0 ? words : [words.join(" ")];
    })
    .slice(0, 12);

const groupedDigits = (digits: string, width: number): string =>
  digits.length <= 3
    ? digits
    : digits.slice(0, -3).replace(new RegExp(`(?<=\\d)(?=(?:\\d{${width}})+$)`, "g"), " ") +
      " " +
      digits.slice(-3);

const ftsQuery = (terms: ReadonlyArray<string>, any: boolean) =>
  terms
    .map((term, index) => {
      const suffix = index === terms.length - 1 ? "*" : "";
      const forms = new Set([term]);
      if (ungroupedNumber.test(term))
        for (const width of [3, 2])
          forms.add(term.replace(/\b\d{4,}\b/g, (digits) => groupedDigits(digits, width)));
      const match = [...forms].map((form) => `"${form}"${suffix}`);
      return match.length === 1 ? match[0] : `(${match.join(" OR ")})`;
    })
    .join(any ? " OR " : " AND ");

const around = (text: string, words: ReadonlyArray<string>) => {
  const lower = text.toLowerCase();
  const found = words.map((word) => lower.indexOf(word)).filter((i) => i >= 0);
  const at = found.length === 0 ? 0 : Math.min(...found);
  const start = Math.max(0, lower.lastIndexOf(" ", Math.max(0, at - 60)) + 1);
  const shown = oneLine(text.slice(start, start + 160));
  return `${start > 0 ? "…" : ""}${shown}${start + 160 < text.length ? "…" : ""}`;
};

const ownDraftOf = (sql: SqlClient.SqlClient, scope: AvalonViewer) =>
  scope._tag === "people" && scope.people.length === 1
    ? docOwnMoneyDraft(sql, scope.people[0]!)
    : sql`0`;

/** Searches `avalon_docs` via `avalon_doc_search` (or scan when FTS5 is absent) in the viewer's sight. */
export const searchDocs = Effect.fn("AvalonDocSearch.search")(function* (
  orgId: AvalonOrgId,
  input: {
    readonly text: string;
    readonly closed?: boolean | undefined;
    readonly limit: number;
    readonly viewer: "owner" | "team";
    readonly scope: AvalonViewer;
    readonly widen?: boolean | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const terms = searchTerms(input.text);
  const words = wordsOf(input.text);
  const indexed = yield* docSearchIndexed();
  if (words.length === 0)
    return { hits: [] as ReadonlyArray<DocSearchHit>, indexed, widened: false };
  const keys = keysOfSearch(input.text);
  const visible = [
    sql`r.org_id = ${stableBinding(sql, orgId)}`,
    ...(input.viewer === "team"
      ? [sql`(NOT ${docSensitiveNow(sql)} OR ${ownDraftOf(sql, input.scope)})`]
      : []),
    docSeenBy(sql, input.scope),
  ];
  const where = [...visible, ...(input.closed === true ? [] : [sql`r.state <> 'dropped'`])];
  const columns = sql`r.record_id AS "recordId", r.key, r.title, r.state,
    r.updated_at AS "updatedAt",
    (${docSensitiveNow(sql)} OR ${docFilesKeptToOwners(sql)}) AS sensitive`;
  const wordColumns = sql`${columns}, ${latestBody(sql)} AS body`;

  const find = Effect.fnUntraced(function* (any: boolean) {
    const limit = input.limit * 2;
    if (indexed) {
      return yield* sql<DocSearchRow>`SELECT ${wordColumns},
          snippet(avalon_doc_search, 1, '', '', '…', ${SNIPPET_WORDS}) AS snippet
        FROM avalon_doc_search s
        JOIN avalon_doc_search_rows m ON m.id = s.rowid
        JOIN avalon_docs r ON r.org_id = m.org_id AND r.record_id = m.record_id
        WHERE avalon_doc_search MATCH ${ftsQuery(terms, any)}
          AND m.org_id = ${stableBinding(sql, orgId)}
          AND ${sql.and(where)}
        ORDER BY ${input.viewer === "team" ? sql`` : sql`bm25(avalon_doc_search, 4.0, 1.0, 2.0),`}
          r.updated_at DESC, r.record_id
        LIMIT ${stableBinding(sql, limit)}`;
    }
    const shown = sql`r.title || ' ' || ${latestBody(sql)}`;
    const text = sql`lower(contents || ' ' || extra)`;
    const matches = terms.map((term) =>
      ungroupedNumber.test(term)
        ? sql`instr(replace(${text}, ',', ''), ${term}) > 0`
        : sql`instr(${text}, ${term}) > 0`,
    );
    const scanned = yield* sql<Omit<DocSearchRow, "snippet"> & { readonly text: string }>`
      WITH readable AS MATERIALIZED (
        SELECT r.org_id, r.record_id, r.updated_at, ${shown} AS contents,
          ${docKindWords(sql)} AS extra
        FROM avalon_docs r WHERE ${sql.and(where)}
      ), matched AS (
        SELECT org_id, record_id, contents FROM readable
        WHERE ${any ? sql.or(matches) : sql.and(matches)}
        ORDER BY updated_at DESC, record_id LIMIT ${stableBinding(sql, limit)}
      )
      SELECT ${wordColumns}, m.contents AS text FROM matched m
      JOIN avalon_docs r ON r.org_id = m.org_id AND r.record_id = m.record_id
      ORDER BY r.updated_at DESC, r.record_id`;
    return scanned.map(({ text: found, ...row }): DocSearchRow => ({
      ...row,
      snippet: around(found, terms),
    }));
  });

  const keyed =
    keys.length === 0
      ? []
      : yield* sql<DocSearchRow>`SELECT ${columns}, r.title AS snippet, NULL AS body
          FROM avalon_docs r
          WHERE ${sql.and([...visible, sql`r.key IN ${sql.in(keys)}`])}
          ORDER BY r.key`;
  const keyedIds = new Set(keyed.map((row) => row.recordId));
  const every = keyed.length >= input.limit ? [] : yield* find(false);
  const widened =
    keyed.length === 0 &&
    every.length === 0 &&
    terms.length > 1 &&
    input.widen === true &&
    input.limit > 0;
  const rows = [...keyed, ...(widened ? yield* find(true) : every)];
  const seen = new Set<string>();
  const best = rows.filter((row) => !seen.has(row.recordId) && seen.add(row.recordId));
  const shown = best.slice(0, input.limit);
  const hits = shown.map((row): DocSearchHit => {
    const section =
      row.body === null
        ? undefined
        : sectionsOf(row.body).find((part) =>
            words[widened ? "some" : "every"]((word) => part.text.toLowerCase().includes(word)),
          );
    const snippet = row.snippet.trim();
    return {
      recordId: row.recordId,
      key: row.key,
      kind: "docs",
      title: row.title,
      snippet: snippet === "" ? row.title : snippet,
      ...(section === undefined || section.id === "top"
        ? {}
        : { section: { id: section.id, title: section.title } }),
      sensitive: row.sensitive === 1,
      closed: row.state === "dropped",
      updatedAt: row.updatedAt,
      keyed: keyedIds.has(row.recordId),
    };
  });
  return { hits, indexed, widened: widened && hits.length > 0 };
});
