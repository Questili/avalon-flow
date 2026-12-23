// oxlint-disable effecttsgo/node-builtin-import -- synchronous hashing and random bytes, as invites.
// Where links are kept: what each is for, who made it and how much it was used. Never what opens it.
import * as NodeCrypto from "node:crypto";

import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export type LinkRow = {
  readonly id: string;
  readonly org: string;
  readonly space: string;
  readonly door: string;
  readonly record: string | null;
  readonly language: string | null;
  readonly madeBy: string;
  readonly madeAt: number;
  readonly endsAt: number | null;
  readonly openedAt: number | null;
  readonly sent: number;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** What one link may be used for before it has to wait: tries count whether they save or not. */
export const LINK_LIMITS = {
  form: { hour: 60, day: 300 },
  record: { hour: 30, day: 100 },
  readsAMinute: 60,
  bytesADay: 300 * 1024 * 1024,
} as const;
const TOKEN_BYTES = 32;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** 256 random bits: nothing about it says what it opens, or could be worked out from another. */
export const newToken = () => NodeCrypto.randomBytes(TOKEN_BYTES).toString("base64url");
export const hashOf = (token: string) =>
  NodeCrypto.createHash("sha256").update(token).digest("hex");
/** A name for something only this link's page uses, which says nothing anywhere else. */
export const nameFor = (token: string, what: string) =>
  NodeCrypto.createHmac("sha256", token).update(what).digest("base64url").slice(0, 22);

const columns = `link_id AS id, org_id AS org, space, door, record, language, made_by AS "madeBy",
  made_at AS "madeAt", ends_at AS "endsAt", opened_at AS "openedAt", sent`;

export const addLink = Effect.fn("SpaceOutside.addLink")(function* (
  row: Pick<LinkRow, "org" | "space" | "door" | "record" | "language" | "madeBy"> & {
    readonly days: number | undefined;
  },
  token: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const id = NodeCrypto.randomBytes(9).toString("base64url");
  const [made] = yield* sql<LinkRow>`INSERT INTO kin_engine_out_links
      (link_id, org_id, space, door, record, token_hash, language, made_by, made_at, ends_at)
    VALUES (${id}, ${row.org}, ${row.space}, ${row.door}, ${row.record}, ${hashOf(token)},
      ${row.language}, ${row.madeBy}, ${now}, ${row.days === undefined ? null : now + row.days * DAY})
    RETURNING ${sql.literal(columns)}`;
  return made!;
});

/** The link this opens, while nobody took it back, it hasn't run out and whoever made it is still here. */
export const linkOf = Effect.fn("SpaceOutside.linkOf")(function* (token: string) {
  if (!TOKEN.test(token)) return undefined;
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [found] = yield* sql<LinkRow>`SELECT ${sql.literal(columns)} FROM kin_engine_out_links
    WHERE token_hash = ${hashOf(token)} AND gone_at IS NULL AND (ends_at IS NULL OR ends_at > ${now})
      AND EXISTS (SELECT 1 FROM kin_people p WHERE p.org_id = kin_engine_out_links.org_id
        AND p.person_id = made_by AND p.removed_at IS NULL)`;
  return found;
});

/** Those that are out, newest first: of a Space, or for one record wherever they were made. */
export const linksOut = Effect.fn("SpaceOutside.linksOut")(function* (
  org: string,
  of: { readonly space: string } | { readonly record: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  return yield* sql<LinkRow>`SELECT ${sql.literal(columns)} FROM kin_engine_out_links
    WHERE org_id = ${org} AND gone_at IS NULL AND (ends_at IS NULL OR ends_at > ${now})
      AND ${"record" in of ? sql`record = ${of.record}` : sql`space = ${of.space}`}
    ORDER BY made_at DESC, link_id LIMIT 200`;
});
export const linkById = Effect.fn("SpaceOutside.linkById")(function* (org: string, id: string) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<LinkRow>`SELECT ${sql.literal(columns)} FROM kin_engine_out_links
    WHERE org_id = ${org} AND link_id = ${id} AND gone_at IS NULL`;
  return found;
});
export const dropLink = Effect.fn("SpaceOutside.dropLink")(function* (
  org: string,
  id: string,
  by: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE kin_engine_out_links SET gone_at = ${now}, gone_by = ${by}
    WHERE org_id = ${org} AND link_id = ${id} AND gone_at IS NULL`;
});

export const noteOpened = Effect.fn("SpaceOutside.noteOpened")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  // To the minute, so reading a page again and again isn't a write each time.
  yield* sql`UPDATE kin_engine_out_links SET opened_at = ${now}
    WHERE link_id = ${id} AND (opened_at IS NULL OR opened_at < ${now - 60_000})`;
});
export const noteSent = Effect.fn("SpaceOutside.noteSent")(function* (id: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`UPDATE kin_engine_out_links SET sent = sent + 1 WHERE link_id = ${id}`;
});

/** Counts one try and what it brought, before anything is made of it. False when it has to wait. */
export const mayTry = Effect.fn("SpaceOutside.mayTry")(function* (
  id: string,
  most: { readonly hour: number; readonly day: number },
  bytes: number,
) {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* Clock.currentTimeMillis;
  const [hour, day] = [Math.floor(now / HOUR), Math.floor(now / DAY)];
  const [after] = yield* sql<{ hour: number; day: number; bytes: number }>`
    UPDATE kin_engine_out_links SET
      hour_tries = CASE WHEN hour = ${hour} THEN hour_tries ELSE 0 END + 1, hour = ${hour},
      day_tries = CASE WHEN day = ${day} THEN day_tries ELSE 0 END + 1,
      day_bytes = CASE WHEN day = ${day} THEN day_bytes ELSE 0 END + ${bytes}, day = ${day}
    WHERE link_id = ${id}
    RETURNING hour_tries AS hour, day_tries AS day, day_bytes AS bytes`;
  return (
    after !== undefined &&
    after.hour <= most.hour &&
    after.day <= most.day &&
    after.bytes <= LINK_LIMITS.bytesADay
  );
});
