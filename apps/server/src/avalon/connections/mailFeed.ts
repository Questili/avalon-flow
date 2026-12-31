import type { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import * as SqlClient from "effect/sql/SqlClient";
import { DAY_MS, WEEK_MS } from "../durations.ts";
import { type ConnectionRow, ownUntil } from "./ConnectionRows.ts";
import type { MailArrival, Mailbox, MailChange } from "./MailProvider.ts";
import type { AvalonGatewayError } from "./McpGateway.ts";
import { mailProviderOf } from "./mailProviders.ts";
/**
 * A message in a person's own mailbox that its reader couldn't hand on yet: `since` is the floor it
 * was new against, `first` when. Cursors kept by the hourly digest of builds before 2027 hold these.
 */
const MailOwed = Schema.Struct({
  messageId: Schema.String,
  since: Schema.Number,
  first: Schema.Number,
});
export type MailOwed = typeof MailOwed.Type;
/** Where a mailbox's change feed stands: the vendor's position, and when it was last read. */
const MailCursor = Schema.Struct({
  position: Schema.String,
  at: Schema.Number,
  owed: Schema.optionalKey(Schema.Array(MailOwed)),
});
export type MailCursor = typeof MailCursor.Type;
const MailCursorJson = Schema.fromJsonString(MailCursor);
const readMailCursor = Schema.decodeOption(MailCursorJson);
const mailCursorText = Schema.encodeSync(MailCursorJson);
/**
 * Neither vendor bounds a position's life (Gmail: "at least a week, but … only a few hours";
 * Graph: "the upper limit isn't fixed"), so Avalon does: older than this is a gap. Mail received
 * more than a day before the last read is existing mail, never an arrival (EEVEE's window).
 */
export const MAIL_FEED_WINDOW = { positionMaxAgeMs: WEEK_MS, marginMs: DAY_MS } as const;
/** The Inbox's changes since a mailbox's feed was last kept, as ids; server use only. */
export type AvalonMailChanges =
  | { readonly _tag: "off" }
  | {
      readonly _tag: "read";
      /** Every address the account receives and sends as. */
      readonly addresses: ReadonlyArray<string>;
      /** A message the vendor received before this is existing mail. */
      readonly floor: number;
      /** A message received at or before this came while it was someone's own (`ownUntil`). */
      readonly ownUntil: number | null;
      readonly changes: ReadonlyArray<MailChange>;
      /** What `changesSeen` keeps once these are handled. */
      readonly cursor: MailCursor;
      /** What the stored cursor still owes (`MailOwed`); the new `cursor` carries none. */
      readonly owed?: ReadonlyArray<MailOwed>;
      readonly more: boolean;
      /** A stretch the feed couldn't see: its position was too old or the vendor forgot it. */
      readonly gap: { readonly from: number; readonly to: number } | null;
    };
export type AvalonMailArrivalRead =
  | { readonly _tag: "read"; readonly messageId: string; readonly arrival: MailArrival }
  | { readonly _tag: "gone"; readonly messageId: string }
  | { readonly _tag: "unreadable"; readonly messageId: string };

/** What a mailbox's feed reads with, from `AvalonConnections`. */
interface MailFeedDeps<LiveError, ToolsError, TokenError> {
  readonly sql: SqlClient.SqlClient;
  readonly http: HttpClient.HttpClient;
  readonly liveOrOwn: (
    orgId: AvalonOrgId,
    connectionId: string,
    own: string | undefined,
  ) => Effect.Effect<ConnectionRow, LiveError>;
  readonly readableTools: (
    orgId: AvalonOrgId,
    connectionId: string,
  ) => Effect.Effect<ReadonlySet<string>, ToolsError>;
  readonly mailReadOn: (read: ReadonlySet<string>) => boolean;
  readonly withSignIn: <A, E>(
    orgId: AvalonOrgId,
    row: ConnectionRow,
    use: (force: boolean) => Effect.Effect<A, E>,
  ) => Effect.Effect<A, E>;
  readonly tokenOf: (
    orgId: AvalonOrgId,
    row: ConnectionRow,
    force: boolean,
  ) => Effect.Effect<string, TokenError>;
  readonly mailboxOf: (row: ConnectionRow) => Mailbox;
  readonly settle: <A, E, R>(
    effect: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, AvalonChatError, R>;
  readonly notFound: AvalonChatError;
  readonly isGatewayError: (error: unknown) => error is AvalonGatewayError;
}

/** A mailbox's change feed: its cursor, the changes since, and each message's read. */
export const makeMailFeed = <LiveError, ToolsError, TokenError>({
  sql,
  http,
  liveOrOwn,
  readableTools,
  mailReadOn,
  withSignIn,
  tokenOf,
  mailboxOf,
  settle,
  notFound,
  isGatewayError,
}: MailFeedDeps<LiveError, ToolsError, TokenError>) => {
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);
  const changes = Effect.fn("AvalonConnections.changes")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
    own?: string,
    from?: MailCursor | null,
  ) {
    const row = yield* liveOrOwn(orgId, connectionId, own);
    const provider = mailProviderOf(row);
    if (row.pausedAt !== null || row.state !== "active") return { _tag: "off" } as const;
    if (provider === undefined || !mailReadOn(yield* readableTools(orgId, row.connectionId))) {
      // Turned back on later, the feed starts from then: what came while off isn't news.
      yield* sql`UPDATE avalon_connection_cursors SET mail_cursor = NULL
        WHERE org_id = ${orgId} AND connection_id = ${connectionId} AND mail_cursor IS NOT NULL`;
      return { _tag: "off" } as const;
    }
    const [stored] = yield* sql<{ mailCursor: string | null }>`SELECT mail_cursor AS "mailCursor"
        FROM avalon_connection_cursors WHERE org_id = ${orgId} AND connection_id = ${connectionId}
        ORDER BY connection_id`;
    const kept =
      stored?.mailCursor == null
        ? undefined
        : Option.getOrUndefined(readMailCursor(stored.mailCursor));
    const cursor =
      from === null
        ? undefined
        : (from ?? (kept === undefined ? undefined : { position: kept.position, at: kept.at }));
    const now = yield* Clock.currentTimeMillis;
    const mailbox = mailboxOf(row);
    const read = {
      _tag: "read",
      addresses: [...(row.accountLabel === null ? [] : [row.accountLabel]), ...mailbox.addresses],
      ownUntil: yield* ownUntil(orgId, row.accountLabel).pipe(provideSql),
      owed: kept?.owed ?? [],
    } as const;
    const afresh = (gap: { readonly from: number; readonly to: number } | null) =>
      withSignIn(orgId, row, (force) =>
        tokenOf(orgId, row, force).pipe(
          Effect.flatMap((token) => provider.mailStart(http, token, now)),
        ),
      ).pipe(
        Effect.map((position) => ({
          ...read,
          floor: now - MAIL_FEED_WINDOW.marginMs,
          changes: [],
          cursor: { position, at: now },
          more: false,
          gap,
        })),
      );
    if (cursor === undefined) return yield* afresh(null);
    const gap = { from: cursor.at, to: now };
    if (now - cursor.at > MAIL_FEED_WINDOW.positionMaxAgeMs) return yield* afresh(gap);
    const page = yield* withSignIn(orgId, row, (force) =>
      tokenOf(orgId, row, force).pipe(
        Effect.flatMap((token) => provider.changes(http, token, cursor.position)),
      ),
    );
    if (page._tag === "expired") return yield* afresh(gap);
    return {
      ...read,
      floor: cursor.at - MAIL_FEED_WINDOW.marginMs,
      changes: page.changes,
      cursor: { position: page.position, at: page.more ? cursor.at : now },
      more: page.more,
      gap: null,
    };
  }, settle);

  const arrivals = Effect.fn("AvalonConnections.arrivals")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
    messageIds: ReadonlyArray<string>,
    partHints: (arrival: MailArrival) => boolean = () => true,
    own?: string,
  ) {
    const row = yield* liveOrOwn(orgId, connectionId, own);
    const provider = mailProviderOf(row);
    if (
      provider === undefined ||
      row.pausedAt !== null ||
      row.state !== "active" ||
      !mailReadOn(yield* readableTools(orgId, row.connectionId))
    )
      return yield* notFound;
    return yield* Effect.forEach(messageIds, (messageId) =>
      withSignIn(orgId, row, (force) =>
        tokenOf(orgId, row, force).pipe(
          Effect.flatMap((token) => provider.arrival(http, token, messageId, partHints)),
        ),
      ).pipe(
        Effect.map((arrival): AvalonMailArrivalRead =>
          arrival === null ? { _tag: "gone", messageId } : { _tag: "read", messageId, arrival },
        ),
        // A refused sign-in stops the read; anything else is this message's, parked and retried.
        Effect.catchIf(
          (error) => isGatewayError(error) && error.reason !== "key_refused",
          () => Effect.succeed<AvalonMailArrivalRead>({ _tag: "unreadable", messageId }),
        ),
      ),
    );
  }, settle);

  const changesSeen = Effect.fn("AvalonConnections.changesSeen")(function* (
    orgId: AvalonOrgId,
    connectionId: string,
    cursor: MailCursor | null,
    own?: string,
  ) {
    const row = yield* liveOrOwn(orgId, connectionId, own);
    if (
      row.pausedAt !== null ||
      row.state !== "active" ||
      !mailReadOn(yield* readableTools(orgId, row.connectionId))
    )
      return yield* notFound;
    const now = yield* Clock.currentTimeMillis;
    const text = cursor === null ? null : mailCursorText(cursor);
    yield* sql`INSERT INTO avalon_connection_cursors (org_id, connection_id, checked_until, updated_at,
          mail_cursor)
        VALUES (${orgId}, ${connectionId}, ${row.createdAt}, ${now}, ${text})
        ON CONFLICT (org_id, connection_id) DO UPDATE SET mail_cursor = excluded.mail_cursor,
          updated_at = excluded.updated_at`;
  }, settle);

  return { changes, arrivals, changesSeen };
};
