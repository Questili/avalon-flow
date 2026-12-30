import { sessionGrantsScope } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import {
  AvalonAgentId,
  AvalonChatError,
  AvalonChatId,
  AvalonMessageId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonMessage,
} from "@t3tools/contracts/avalonChat";
import {
  avalonNormalizeOutsideMediaAddress,
  type AvalonOutsideMediaItem,
  type AvalonOutsideMediaKind,
  type AvalonOutsideMediaLoad,
} from "@t3tools/contracts/avalonOutsideMedia";
import type {
  AvalonOutsideMediaIssueInput,
  AvalonOutsideMediaIssueResult,
} from "@t3tools/contracts/avalonOutsideMediaRpcs";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { isKeySent } from "../chat/keySent.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { readableMemberForPerson } from "../chat/memberAccess.ts";
import { memberReads } from "../chat/sharing.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { storedStamp, webAddressForFetch } from "../lead/OutsideContent.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { onWriter } from "../persistence/onWriter.ts";
import { extractMessageOutsideMedia, mayContainOutsideMedia } from "./markdownExtract.ts";
import { avalonViewerSession, mintOutsideMediaUrl, type OutsideMediaClaims } from "./tokens.ts";

type DecidedOutsideMedia = {
  readonly address: string;
  readonly fetchUrl: string;
  readonly kind: AvalonOutsideMediaKind;
  readonly host: string | null;
  readonly load: AvalonOutsideMediaLoad;
};

/** The agent turn whose words these are, when Avalon posts them under another name (a relay). */
export type OutsideMediaComposer = { readonly agentId: AvalonAgentId; readonly wakeupId: string };

export type MessageAuthorContext = {
  readonly orgId: AvalonOrgId;
  readonly authorKind: "agent" | "system" | "human";
  readonly authorAgentId: AvalonAgentId | null;
  readonly postingWakeupId: string | null;
  readonly clientMessageId: string | null;
  readonly serverPosted?: boolean | undefined;
  /** Carries another agent's words (`relay_json`): they wait unless `composedIn` clears them. */
  readonly relayed?: boolean | undefined;
  readonly composedIn?: OutsideMediaComposer | undefined;
};

type Verdict = { readonly load: AvalonOutsideMediaLoad; readonly fetchUrl: string };

const fromTurn = Effect.fnUntraced(function* (
  orgId: AvalonOrgId,
  turn: OutsideMediaComposer,
  address: string,
): Effect.fn.Return<Verdict, SqlError.SqlError, SqlClient.SqlClient> {
  // After outside text, only an address a person gave loads by itself, never one that text showed.
  const decision = yield* webAddressForFetch({ orgId, ...turn }, address, { seen: false });
  return decision._tag === "open"
    ? { load: "auto", fetchUrl: decision.url }
    : { load: "tap", fetchUrl: address };
});

/**
 * The one rule: an outside address in words an agent composed in a turn that had read outside
 * content waits for a tap; so does one whose composing turn is unknown. A system line can carry an
 * agent's or a worker's words (a task's news, a schedule's result, a discussion's topic), so it
 * follows its named composer and otherwise waits. A person's own words and a clean turn's load.
 */
const decideAddress = Effect.fnUntraced(function* (
  context: MessageAuthorContext,
  address: string,
): Effect.fn.Return<Verdict, SqlError.SqlError, SqlClient.SqlClient> {
  const tap = { load: "tap", fetchUrl: address } as const;
  if (context.composedIn !== undefined)
    return yield* fromTurn(context.orgId, context.composedIn, address);
  if (context.relayed === true) return tap;
  if (context.authorKind === "system") return tap;
  // A coding agent sending through its key is not a person typing in the app.
  if (context.authorKind === "human")
    return isKeySent(context.clientMessageId) ? tap : { load: "auto", fetchUrl: address };
  if (
    context.serverPosted === true ||
    context.postingWakeupId === null ||
    context.authorAgentId === null
  )
    return tap;
  return yield* fromTurn(
    context.orgId,
    { agentId: context.authorAgentId, wakeupId: context.postingWakeupId },
    address,
  );
});

/** No one can have typed or been shown this, so only the composer's own turn can open it. */
const PAGE_ADDRESS = "https://avalon-visual-page.invalid/";

/**
 * The same rule for a page an agent built (a visual): whatever it loads, it names no address a
 * person gave, so it loads by itself only when its composer's words would; otherwise it waits.
 */
export const decideComposedPage = Effect.fn("AvalonOutsideMedia.decidePage")(function* (
  context: MessageAuthorContext,
) {
  // A finished task's text may have reached this turn's run before Avalon saw its notice.
  if (context.authorKind === "agent" && context.postingWakeupId !== null) {
    // Loaded here: the lead's modules import this one.
    const { absorbFinishedTasks } = yield* Effect.promise(() => import("../lead/outsideWork.ts"));
    yield* absorbFinishedTasks({ orgId: context.orgId, wakeupId: context.postingWakeupId });
  }
  return (yield* decideAddress(context, PAGE_ADDRESS)).load;
});

const decideText = Effect.fnUntraced(function* (
  body: string,
  decide: (address: string) => Effect.Effect<Verdict, SqlError.SqlError, SqlClient.SqlClient>,
  /** A decision already stored for this address of this kind, which then stands undecided. */
  storedFor: (kind: AvalonOutsideMediaKind, address: string) => Verdict | undefined = () =>
    undefined,
): Effect.fn.Return<ReadonlyArray<DecidedOutsideMedia>, SqlError.SqlError, SqlClient.SqlClient> {
  const extracted = extractMessageOutsideMedia(body);
  const decided: Array<DecidedOutsideMedia> = [];
  for (const address of extracted.mediaAddresses) {
    const verdict = storedFor("media", address) ?? (yield* decide(address));
    decided.push({ address, kind: "media", host: null, ...verdict });
  }
  for (const linkHost of extracted.linkHosts) {
    const stored = storedFor("favicon", linkHost.faviconUrl);
    if (stored !== undefined) {
      decided.push({
        address: linkHost.faviconUrl,
        kind: "favicon",
        host: linkHost.host,
        ...stored,
      });
      continue;
    }
    // A site icon names only its host: it loads by itself if any of its links would.
    let load: AvalonOutsideMediaLoad = "tap";
    for (const linkUrl of linkHost.linkUrls) {
      if ((yield* decide(linkUrl)).load === "auto") {
        load = "auto";
        break;
      }
    }
    decided.push({
      address: linkHost.faviconUrl,
      fetchUrl: linkHost.faviconUrl,
      kind: "favicon",
      host: linkHost.host,
      load,
    });
  }
  return decided;
});

/**
 * The one rule every write goes through: a stored decision stands, so a tap never becomes auto
 * through an edit; only a new address is decided by its writer. `replace` drops an auto the body
 * no longer holds, and keeps a tap at position -1 ("not in the message now") so it still waits.
 */
export const recordMessageOutsideMedia = Effect.fn("AvalonOutsideMedia.recordMessage")(function* (
  input: MessageAuthorContext & {
    readonly messageId: AvalonMessageId;
    readonly body: string;
    readonly replace?: boolean | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  const rows = mayContainOutsideMedia(input.body)
    ? yield* decideText(input.body, (address) => decideAddress(input, address))
    : [];
  if (input.replace === true) {
    const held = new Set(rows.map((row) => `${row.kind}\0${row.address}`));
    const stored = yield* sql<{ kind: string; address: string; load: string }>`SELECT kind,
        address, load
      FROM avalon_message_outside_media
      WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}
      ORDER BY kind, address`;
    for (const row of stored)
      if (!held.has(`${row.kind}\0${row.address}`))
        yield* row.load === "tap"
          ? sql`UPDATE avalon_message_outside_media SET position = -1
              WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}
                AND kind = ${row.kind} AND address = ${row.address}`
          : sql`DELETE FROM avalon_message_outside_media
              WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}
                AND kind = ${row.kind} AND address = ${row.address}`;
  }
  for (let i = 0; i < rows.length; i += 1) yield* keepDecision(input, rows[i]!, i);
});

/**
 * Stores one decision unless one is stored already, which stands; an address back in the message
 * gets its place again.
 */
const keepDecision = (
  message: { readonly orgId: AvalonOrgId; readonly messageId: AvalonMessageId },
  row: DecidedOutsideMedia,
  position: number,
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`INSERT INTO avalon_message_outside_media (
        org_id, message_id, address, fetch_url, kind, host, load, position
      ) VALUES (
        ${message.orgId}, ${message.messageId}, ${row.address}, ${row.fetchUrl},
        ${row.kind}, ${row.host}, ${row.load}, ${position}
      )
      ON CONFLICT (org_id, message_id, kind, address) DO UPDATE SET position = excluded.position`,
  );

type StoredMediaRow = {
  readonly messageId: AvalonMessageId;
  readonly address: string;
  readonly fetchUrl: string;
  readonly kind: AvalonOutsideMediaKind;
  readonly host: string | null;
  readonly load: AvalonOutsideMediaLoad;
  readonly position: number;
};

type Unstored = {
  readonly messageId: AvalonMessageId;
  readonly row: DecidedOutsideMedia;
  readonly position: number;
};

type MessageText = {
  readonly orgId: AvalonOrgId;
  readonly messageId: AvalonMessageId;
  readonly body: string;
  readonly authorKind: "agent" | "system" | "human";
  readonly authorAgentId: AvalonAgentId | null;
  readonly postingWakeupId: string | null;
  readonly clientMessageId: string | null;
  readonly relayed: number;
  /** A choice card's draft on this message, rendered as the message's own words are. */
  readonly draft: string | null;
  readonly askId: string | null;
};

const readMessageText = Effect.fn("AvalonOutsideMedia.readMessageText")(function* (
  orgId: AvalonOrgId,
  messageIds: ReadonlyArray<AvalonMessageId>,
) {
  if (messageIds.length === 0) return [];
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<MessageText>`SELECT m.org_id AS "orgId", m.message_id AS "messageId", m.body,
      m.author_kind AS "authorKind", m.author_agent_id AS "authorAgentId",
      m.posting_wakeup_id AS "postingWakeupId", m.client_message_id AS "clientMessageId",
      (m.relay_json IS NOT NULL) AS relayed,
      json_extract(w.state_json, '$.draft') AS draft, json_extract(w.state_json, '$.askId') AS "askId"
    FROM avalon_messages m
    LEFT JOIN avalon_widgets w ON w.org_id = m.org_id AND w.widget_id = m.widget_id AND w.type = 'choice'
    WHERE m.org_id = ${orgId} AND m.message_id IN ${sql.in(messageIds)}
    ORDER BY m.message_id`;
});

/**
 * A card's draft is an agent's words posted by Avalon: its ask's stored outside stamp decides, else
 * the card's own posting turn; with neither, it waits.
 */
const cardVerdict = Effect.fnUntraced(function* (text: MessageText) {
  if (text.askId !== null) {
    const stamp = yield* storedStamp(text.orgId, `ask-source:${text.askId}`);
    return (address: string) =>
      Effect.succeed<Verdict>({ load: stamp === undefined ? "auto" : "tap", fetchUrl: address });
  }
  if (text.authorKind === "agent" && text.authorAgentId !== null && text.postingWakeupId !== null) {
    const turn = { agentId: text.authorAgentId, wakeupId: text.postingWakeupId };
    return (address: string) => fromTurn(text.orgId, turn, address);
  }
  return (address: string) => Effect.succeed<Verdict>({ load: "tap", fetchUrl: address });
});

/**
 * The outside addresses a message holds now, each with its stored decision: an address an edit
 * or a fold took out is gone, and one with no stored decision is decided again from its row and
 * listed in `unstored` (or one stored as "not in the message now").
 */
const decidedForMessages = Effect.fn("AvalonOutsideMedia.decidedForMessages")(function* (
  texts: ReadonlyArray<MessageText>,
) {
  const out = new Map<AvalonMessageId, ReadonlyArray<DecidedOutsideMedia>>();
  const unstored: Array<Unstored> = [];
  const candidates = texts.filter(
    (text) =>
      mayContainOutsideMedia(text.body) ||
      (text.draft !== null && mayContainOutsideMedia(text.draft)),
  );
  if (candidates.length === 0) return { byMessage: out, unstored };
  const sql = yield* SqlClient.SqlClient;
  const stored = yield* sql<StoredMediaRow>`SELECT
      message_id AS "messageId", address, fetch_url AS "fetchUrl", kind, host, load, position
    FROM avalon_message_outside_media
    WHERE org_id = ${candidates[0]!.orgId}
      AND message_id IN ${sql.in(candidates.map((text) => text.messageId))}
    ORDER BY message_id, position`;
  const key = (row: { readonly kind: string; readonly address: string }) =>
    `${row.kind}\0${row.address}`;
  for (const text of candidates) {
    const kept = new Map(
      stored.filter((row) => row.messageId === text.messageId).map((row) => [key(row), row]),
    );
    const context = { ...text, relayed: text.relayed === 1 };
    const fresh = yield* decideText(
      text.body,
      (address) => decideAddress(context, address),
      (kind, address) => {
        const was = kept.get(key({ kind, address }));
        return was === undefined ? undefined : { load: was.load, fetchUrl: was.fetchUrl };
      },
    );
    const rows = new Map(fresh.map((row) => [key(row), row]));
    if (text.draft !== null) {
      const card = yield* cardVerdict(text);
      for (const row of yield* decideText(text.draft, card)) {
        const was = rows.get(key(row));
        rows.set(key(row), was === undefined || row.load === "tap" ? row : was);
      }
    }
    [...rows.values()].forEach((row, position) => {
      if ((kept.get(key(row))?.position ?? -1) < 0)
        unstored.push({ messageId: text.messageId, row, position });
    });
    if (rows.size > 0) out.set(text.messageId, [...rows.values()]);
  }
  return { byMessage: out, unstored };
});

/**
 * Stores what a read decided for addresses with no live stored row (a message from before they
 * were stored, or one a rewrite marked to check again), in one write on the writer, so the
 * read-only route can load them. A stored decision stands: only its place comes back.
 */
const keepUnstored = Effect.fn("AvalonOutsideMedia.keepUnstored")(function* (
  orgId: AvalonOrgId,
  unstored: ReadonlyArray<Unstored>,
) {
  if (unstored.length === 0) return true;
  const sql = yield* SqlClient.SqlClient;
  const rows = unstored.map(({ messageId, row, position }) => ({
    org_id: orgId,
    message_id: messageId,
    address: row.address,
    fetch_url: row.fetchUrl,
    kind: row.kind,
    host: row.host,
    load: row.load,
    position,
  }));
  // SQLite binds at most 32,766 values a statement; 500 rows of 8 stay well under it.
  const write = Effect.forEach(
    Array.from({ length: Math.ceil(rows.length / 500) }, (_, i) =>
      rows.slice(i * 500, i * 500 + 500),
    ),
    ([first, ...rest]) =>
      sql`INSERT INTO avalon_message_outside_media ${sql.insert([first!, ...rest])}
        ON CONFLICT (org_id, message_id, kind, address) DO UPDATE SET position = excluded.position
        WHERE avalon_message_outside_media.position < 0`,
    { discard: true },
  );
  return yield* onWriter(sql.withTransaction(write)).pipe(
    Effect.as(true),
    Effect.catch((cause) =>
      Effect.logWarning(
        `Avalon outside media could not store ${rows.length} decisions a read made; they go out unsigned.`,
        cause,
      ).pipe(Effect.as(false)),
    ),
  );
});

/** Checks one message's stored decisions against its words and its card's draft again. */
export const recheckMessageOutsideMedia = Effect.fn("AvalonOutsideMedia.recheckMessage")(function* (
  orgId: AvalonOrgId,
  messageId: AvalonMessageId,
) {
  const { unstored } = yield* decidedForMessages(yield* readMessageText(orgId, [messageId]));
  return yield* keepUnstored(orgId, unstored);
});

/**
 * Attaches signed `outsideMedia` entries to messages for the viewing session. No-op when no
 * viewer session or `AssetSigner` is in context, or when none of the messages carry outside URLs.
 */
export const attachOutsideMedia = Effect.fn("AvalonOutsideMedia.attachOutsideMedia")(function* (
  orgId: AvalonOrgId,
  messages: ReadonlyArray<AvalonMessage>,
) {
  const reader = yield* avalonViewerSession;
  const signerOption = yield* Effect.serviceOption(AssetSigner);
  if (reader === undefined || Option.isNone(signerOption)) return messages;
  const candidates = messages.filter(
    (message) =>
      message.kind === "text" &&
      message.status !== "deleted" &&
      message.withdrawn === undefined &&
      mayContainOutsideMedia(message.body),
  );
  if (candidates.length === 0) return messages;
  const texts = yield* readMessageText(orgId, [
    ...new Set(candidates.map((message) => message.messageId)),
  ]);
  // Only the body's own: a card's draft is asked for by the card, by this message.
  const { byMessage, unstored } = yield* decidedForMessages(
    texts.map((text) => ({ ...text, draft: null })),
  );
  const unsigned = (yield* keepUnstored(orgId, unstored))
    ? new Set<string>()
    : new Set(unstored.map(({ messageId, row }) => `${messageId}\0${row.kind}\0${row.address}`));
  const signer = signerOption.value;
  const out: Array<AvalonMessage> = [];
  for (const message of messages) {
    const rows = byMessage.get(message.messageId);
    if (rows === undefined || !candidates.includes(message)) {
      out.push(message);
      continue;
    }
    const items: Array<AvalonOutsideMediaItem> = [];
    for (const row of rows) {
      // An address that waits for a tap goes out with no url: the tap asks for one. So does one
      // whose decision could not be stored: the route would refuse its url, and an ask stores it.
      if (row.load === "tap" || unsigned.has(`${message.messageId}\0${row.kind}\0${row.address}`)) {
        items.push({
          address: row.address,
          load: row.load,
          kind: row.kind,
          ...(row.host === null ? {} : { host: row.host }),
        });
        continue;
      }
      const minted = yield* mintOutsideMediaUrl(signer, {
        orgId,
        chatId: message.chatId,
        messageId: message.messageId,
        reader,
        url: row.fetchUrl,
        mediaKind: row.kind,
      }).pipe(Effect.option);
      if (Option.isNone(minted)) continue;
      items.push({
        address: row.address,
        url: minted.value.url,
        load: row.load,
        kind: row.kind,
        ...(row.host === null ? {} : { host: row.host }),
      });
    }
    out.push(items.length === 0 ? message : { ...message, outsideMedia: items });
  }
  return out;
});

/**
 * Whether a person may read one message right now: the one chat sight rule
 * (`readableMemberForPerson`, which leaves out anyone removed) plus the message's own status.
 * A withdrawn message's words are the owner's and co-owners' only (`withdrawnSaid`).
 */
export const personCanReadMessage = Effect.fn("AvalonOutsideMedia.personCanReadMessage")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
) {
  const memberOption = yield* readableMemberForPerson(orgId, personId, chatId);
  if (Option.isNone(memberOption)) return false;
  const member = memberOption.value;
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{
    status: string;
    authorKind: string;
    authorMemberId: string | null;
    kind: string;
    widgetId: string | null;
    withdrawn: number;
  }>`SELECT status, author_kind AS "authorKind", author_member_id AS "authorMemberId",
      kind, widget_id AS "widgetId", (withdrawn_json IS NOT NULL) AS withdrawn
    FROM avalon_messages
    WHERE org_id = ${orgId} AND chat_id = ${chatId} AND message_id = ${messageId}
    LIMIT 1`;
  if (row === undefined) return false;
  if (row.status === "deleted") return false;
  if (
    row.authorKind === "system" &&
    row.kind === "system" &&
    row.status === "dismissed" &&
    row.widgetId === null
  ) {
    return false;
  }
  if (
    (row.status === "suggested" || row.status === "dismissed") &&
    row.authorMemberId !== member.memberId &&
    !(yield* ownerLevel(orgId, personId))
  ) {
    return false;
  }
  if (row.withdrawn === 1 && !(yield* ownerLevel(orgId, personId))) return false;
  return yield* memberReads(sql, { orgId, memberId: member.memberId, messageId });
});

/** What a reader may load from one message now, or nothing when they may not read it. */
const readableMedia = Effect.fn("AvalonOutsideMedia.readableMedia")(function* (
  orgId: AvalonOrgId,
  personId: AvalonPersonId,
  chatId: AvalonChatId,
  messageId: AvalonMessageId,
) {
  if (!(yield* personCanReadMessage(orgId, personId, chatId, messageId))) return undefined;
  const texts = yield* readMessageText(orgId, [messageId]);
  return (yield* decidedForMessages(texts)).byMessage.get(messageId) ?? [];
});

/**
 * Authorizes a signed claim on every request: a live chat session, a person who may read the
 * message now, and a stored decision for the address while the message holds it. It only reads
 * (each video seek too); a `tap` address loads only from a token minted for a tap.
 */
export const authorizeOutsideMediaClaim = Effect.fn("AvalonOutsideMedia.authorizeClaim")(function* (
  claims: OutsideMediaClaims,
) {
  const sessions = yield* SessionStore;
  const session = yield* sessions.getActive(claims.reader).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Avalon outside media could not read the reader's session.", cause),
    ),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isNone(session)) return false;
  if (
    !sessionGrantsScope({ authenticated: true, scopes: session.value.scopes }, AuthAvalonChatScope)
  ) {
    return false;
  }
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (server) => server.services);
  if (Option.isNone(services)) return false;

  return yield* Effect.gen(function* () {
    const people = yield* Context.get(services.value, AvalonIdentity).resolve(session.value);
    const person = people.find((candidate) => candidate.orgId === claims.orgId);
    if (person === undefined) return false;
    if (
      !(yield* personCanReadMessage(claims.orgId, person.personId, claims.chatId, claims.messageId))
    )
      return false;
    const sql = yield* SqlClient.SqlClient;
    const stored = yield* sql<{ load: AvalonOutsideMediaLoad }>`SELECT load
      FROM avalon_message_outside_media
      WHERE org_id = ${claims.orgId} AND message_id = ${claims.messageId}
        AND kind = ${claims.mediaKind} AND fetch_url = ${claims.url} AND position >= 0
      ORDER BY load`;
    return stored.some((row) => row.load === "auto" || claims.tapped === true);
  }).pipe(
    Effect.provideContext(services.value),
    Effect.orElseSucceed(() => false),
  );
});

const notFound = new AvalonChatError({ reason: "not_found", message: "Message not found." });
const unsigned = new AvalonChatError({
  reason: "unavailable",
  message: "Could not sign media URL.",
});

/**
 * RPC capability `avalon.media.issueUrl`: a signed own-server URL for an outside address that one
 * message the caller may read now holds — in its words or its card's draft. Nothing else is signed.
 */
export const issueOutsideMediaUrl = Effect.fn("AvalonOutsideMedia.issueUrl")(function* (
  session: AuthenticatedSession,
  people: ReadonlyArray<PersonIdentity>,
  signer: AssetSigner["Service"],
  input: AvalonOutsideMediaIssueInput,
): Effect.fn.Return<AvalonOutsideMediaIssueResult, AvalonChatError, SqlClient.SqlClient> {
  const person = people.find((candidate) => candidate.orgId === input.orgId);
  if (person === undefined) return yield* notFound;
  const target = avalonNormalizeOutsideMediaAddress(input.address);
  const rows = yield* readableMedia(
    input.orgId,
    person.personId,
    input.chatId,
    input.messageId,
  ).pipe(
    Effect.mapError(
      () =>
        // oxlint-disable-next-line t3code/require-error-cause -- a signed media RPC must not return storage paths or SQL details.
        new AvalonChatError({ reason: "unavailable", message: "Could not read message media." }),
    ),
  );
  const wantedKind = input.mediaKind ?? "media";
  const index = rows?.findIndex((row) => row.kind === wantedKind && row.address === target) ?? -1;
  const match = rows?.[index];
  if (match === undefined) return yield* notFound;
  // A message from before decisions were stored, or a card's draft, has its decision kept now;
  // the url is signed from the stored row, the one the media route checks.
  const sql = yield* SqlClient.SqlClient;
  const [kept] = yield* keepDecision(input, match, index).pipe(
    Effect.andThen(
      sql<{ load: AvalonOutsideMediaLoad; fetchUrl: string }>`SELECT load, fetch_url AS "fetchUrl"
        FROM avalon_message_outside_media
        WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}
          AND kind = ${match.kind} AND address = ${match.address}`,
    ),
    Effect.mapError(() => unsigned),
  );
  if (kept === undefined) return yield* unsigned;
  if (kept.load === "tap" && input.tapped !== true)
    return { address: match.address, load: kept.load };
  const minted = yield* mintOutsideMediaUrl(signer, {
    orgId: input.orgId,
    chatId: input.chatId,
    messageId: input.messageId,
    reader: session.sessionId,
    url: kept.fetchUrl,
    mediaKind: match.kind,
    ...(kept.load === "tap" ? { tapped: true as const } : {}),
  }).pipe(Effect.mapError(() => unsigned));
  return {
    address: match.address,
    url: minted.url,
    load: kept.load,
    expiresAt: DateTime.formatIso(DateTime.makeUnsafe(minted.expiresAt)) as NonNullable<
      AvalonOutsideMediaIssueResult["expiresAt"]
    >,
  };
});
