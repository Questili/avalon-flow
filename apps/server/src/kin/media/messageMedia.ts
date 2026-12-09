import {
  AuthKinChatScope,
  KinAgentId,
  KinChatError,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  kinNormalizeOutsideMediaAddress,
  sessionGrantsScope,
  type KinMessage,
  type KinOutsideMediaIssueInput,
  type KinOutsideMediaIssueResult,
  type KinOutsideMediaItem,
  type KinOutsideMediaKind,
  type KinOutsideMediaLoad,
} from "@t3tools/contracts";
import { isPublicFaviconHost, normalizeHostname } from "@t3tools/shared/hostClassification";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import type { SqlError } from "effect/sql/SqlError";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import { isKeySent } from "../chat/keySent.ts";
import { KinIdentity, type PersonIdentity } from "../chat/KinIdentity.ts";
import { readableMemberForPerson } from "../chat/memberAccess.ts";
import { memberReads } from "../chat/sharing.ts";
import { urlRefusal } from "../connections/EgressGuard.ts";
import { KinServer } from "../KinServer.ts";
import { webAddressForFetch } from "../lead/OutsideContent.ts";
import { extractMessageOutsideMedia, mayContainOutsideMedia } from "./markdownExtract.ts";
import { OUTSIDE_MEDIA_REASONS } from "./KinOutsideMedia.ts";
import { kinViewerSession, mintOutsideMediaUrl, type OutsideMediaClaims } from "./tokens.ts";

type DecidedOutsideMedia = {
  readonly address: string;
  readonly fetchUrl: string;
  readonly kind: KinOutsideMediaKind;
  readonly host: string | null;
  readonly load: KinOutsideMediaLoad;
};

type MessageAuthorContext = {
  readonly orgId: KinOrgId;
  readonly authorKind: "agent" | "system" | "human";
  readonly authorAgentId: KinAgentId | null;
  readonly postingWakeupId: string | null;
  readonly clientMessageId: string | null;
  readonly serverPosted?: boolean | undefined;
};

/**
 * Decides `auto` vs `tap` (and canonical fetch URL) for every outside media address and link
 * site icon in a message body by reusing `OutsideContent.webAddressForFetch` directly.
 */
const decideMessageOutsideMedia = Effect.fn("KinOutsideMedia.decideMessage")(function* (
  context: MessageAuthorContext,
  body: string,
): Effect.fn.Return<ReadonlyArray<DecidedOutsideMedia>, SqlError, SqlClient.SqlClient> {
  const extracted = extractMessageOutsideMedia(body);
  if (extracted.mediaAddresses.length === 0 && extracted.linkHosts.length === 0) return [];

  const decideAddress = Effect.fnUntraced(function* (
    address: string,
  ): Effect.fn.Return<
    { readonly load: KinOutsideMediaLoad; readonly fetchUrl: string },
    SqlError,
    SqlClient.SqlClient
  > {
    if (context.authorKind === "system") {
      return { load: "auto", fetchUrl: address };
    }
    if (context.authorKind !== "agent") {
      // A coding agent sending through its key is not a person typing in the app.
      return isKeySent(context.clientMessageId)
        ? { load: "tap", fetchUrl: address }
        : { load: "auto", fetchUrl: address };
    }
    if (
      context.serverPosted === true ||
      context.postingWakeupId === null ||
      context.authorAgentId === null
    ) {
      return { load: "auto", fetchUrl: address };
    }
    const decision = yield* webAddressForFetch(
      {
        orgId: context.orgId,
        agentId: context.authorAgentId,
        wakeupId: context.postingWakeupId,
      },
      address,
    );
    return decision._tag === "open"
      ? { load: "auto", fetchUrl: decision.url }
      : { load: "tap", fetchUrl: address };
  });

  const decided: Array<DecidedOutsideMedia> = [];
  for (const address of extracted.mediaAddresses) {
    const verdict = yield* decideAddress(address);
    decided.push({
      address,
      fetchUrl: verdict.fetchUrl,
      kind: "media",
      host: null,
      load: verdict.load,
    });
  }
  for (const linkHost of extracted.linkHosts) {
    let load: KinOutsideMediaLoad = "tap";
    for (const linkUrl of linkHost.linkUrls) {
      const verdict = yield* decideAddress(linkUrl);
      if (verdict.load === "auto") {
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
 * Persists a message's outside-media decisions inside the caller's transaction so they survive
 * server restarts and turn link-cache evictions.
 */
export const recordMessageOutsideMedia = Effect.fn("KinOutsideMedia.recordMessage")(function* (
  input: MessageAuthorContext & {
    readonly messageId: KinMessageId;
    readonly body: string;
    readonly replace?: boolean | undefined;
  },
) {
  const sql = yield* SqlClient.SqlClient;
  if (input.replace === true) {
    yield* sql`DELETE FROM kin_message_outside_media
      WHERE org_id = ${input.orgId} AND message_id = ${input.messageId}`;
  }
  if (!mayContainOutsideMedia(input.body)) return;
  const rows = yield* decideMessageOutsideMedia(input, input.body);
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    yield* sql`INSERT INTO kin_message_outside_media (
        org_id, message_id, address, fetch_url, kind, host, load, position
      ) VALUES (
        ${input.orgId}, ${input.messageId}, ${row.address}, ${row.fetchUrl},
        ${row.kind}, ${row.host}, ${row.load}, ${i}
      )
      ON CONFLICT (org_id, message_id, kind, address) DO UPDATE SET
        fetch_url = excluded.fetch_url,
        host = excluded.host,
        load = excluded.load,
        position = excluded.position`;
  }
});

type StoredMediaRow = {
  readonly messageId: KinMessageId;
  readonly address: string;
  readonly fetchUrl: string;
  readonly kind: KinOutsideMediaKind;
  readonly host: string | null;
  readonly load: KinOutsideMediaLoad;
};

const loadDecidedForMessage = Effect.fn("KinOutsideMedia.loadDecidedForMessage")(function* (
  orgId: KinOrgId,
  messageId: KinMessageId,
  body: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const stored = yield* sql<StoredMediaRow>`SELECT
      message_id AS "messageId", address, fetch_url AS "fetchUrl", kind, host, load
    FROM kin_message_outside_media
    WHERE org_id = ${orgId} AND message_id = ${messageId}
    ORDER BY position`;
  if (stored.length > 0) return stored;
  if (!mayContainOutsideMedia(body)) return [];
  const [meta] = yield* sql<{
    authorKind: "agent" | "system" | "human";
    authorAgentId: KinAgentId | null;
    postingWakeupId: string | null;
    clientMessageId: string | null;
  }>`SELECT author_kind AS "authorKind", author_agent_id AS "authorAgentId",
      posting_wakeup_id AS "postingWakeupId", client_message_id AS "clientMessageId"
    FROM kin_messages
    WHERE org_id = ${orgId} AND message_id = ${messageId}
    LIMIT 1`;
  if (meta === undefined) return [];
  const decided = yield* decideMessageOutsideMedia({ orgId, ...meta }, body);
  return decided.map((one) => ({ ...one, messageId }));
});

/**
 * Attaches signed `outsideMedia` entries to messages for the viewing session. No-op when no
 * viewer session or `AssetSigner` is in context, or when none of the messages carry outside URLs.
 */
export const attachOutsideMedia = Effect.fn("KinOutsideMedia.attachOutsideMedia")(function* (
  orgId: KinOrgId,
  messages: ReadonlyArray<KinMessage>,
) {
  const reader = yield* kinViewerSession;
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

  const sql = yield* SqlClient.SqlClient;
  const ids = [...new Set(candidates.map((message) => message.messageId))];
  const storedRows = yield* sql<StoredMediaRow>`SELECT
      message_id AS "messageId", address, fetch_url AS "fetchUrl", kind, host, load
    FROM kin_message_outside_media
    WHERE org_id = ${orgId} AND message_id IN ${sql.in(ids)}
    ORDER BY message_id, position`;
  const byMessage = new Map<KinMessageId, Array<StoredMediaRow>>();
  for (const row of storedRows) {
    const list = byMessage.get(row.messageId) ?? [];
    list.push(row);
    byMessage.set(row.messageId, list);
  }

  // Fallback for messages created before K279 (or inserted via SQL in tests).
  const missing = candidates.filter((message) => !byMessage.has(message.messageId));
  if (missing.length > 0) {
    const metas = yield* sql<{
      messageId: KinMessageId;
      authorKind: "agent" | "system" | "human";
      authorAgentId: KinAgentId | null;
      postingWakeupId: string | null;
      clientMessageId: string | null;
    }>`SELECT message_id AS "messageId", author_kind AS "authorKind",
        author_agent_id AS "authorAgentId", posting_wakeup_id AS "postingWakeupId",
        client_message_id AS "clientMessageId"
      FROM kin_messages
      WHERE org_id = ${orgId} AND message_id IN ${sql.in(missing.map((m) => m.messageId))}`;
    const metaMap = new Map(metas.map((row) => [row.messageId, row] as const));
    for (const message of missing) {
      const meta = metaMap.get(message.messageId);
      if (meta === undefined) continue;
      const decided = yield* decideMessageOutsideMedia({ orgId, ...meta }, message.body).pipe(
        Effect.orElseSucceed((): ReadonlyArray<DecidedOutsideMedia> => []),
      );
      if (decided.length > 0) {
        byMessage.set(
          message.messageId,
          decided.map((one) => ({ ...one, messageId: message.messageId })),
        );
      }
    }
  }

  const signer = signerOption.value;
  const out: Array<KinMessage> = [];
  for (const message of messages) {
    const rows = byMessage.get(message.messageId);
    if (rows === undefined || rows.length === 0) {
      out.push(message);
      continue;
    }
    const items: Array<KinOutsideMediaItem> = [];
    for (const row of rows) {
      const minted = yield* mintOutsideMediaUrl(signer, {
        kind: "message",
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
 * Checks whether a person can read one specific message right now using the ONE canonical chat
 * sight rule (`readableMemberForPerson` in `memberAccess.ts`) plus message-level readability
 * (`memberReads` and status checks).
 */
const personCanReadMessage = Effect.fn("KinOutsideMedia.personCanReadMessage")(function* (
  orgId: KinOrgId,
  personId: KinPersonId,
  chatId: KinChatId,
  messageId: KinMessageId,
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
  }>`SELECT status, author_kind AS "authorKind", author_member_id AS "authorMemberId",
      kind, widget_id AS "widgetId"
    FROM kin_messages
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
    member.role !== "owner" &&
    row.authorMemberId !== member.memberId
  ) {
    return false;
  }
  return yield* memberReads(sql, { orgId, memberId: member.memberId, messageId });
});

/**
 * Authorizes a verified signed outside-media claim on every HTTP request: active session, and
 * for message/mail claims, live Kin membership and message sight checks.
 */
export const authorizeOutsideMediaClaim = Effect.fn("KinOutsideMedia.authorizeClaim")(function* (
  claims: OutsideMediaClaims,
) {
  const sessions = yield* SessionStore;
  const session = yield* sessions.getActive(claims.reader).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Kin outside media could not read the reader's session.", cause),
    ),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isNone(session)) return false;
  if (
    !sessionGrantsScope({ authenticated: true, scopes: session.value.scopes }, AuthKinChatScope)
  ) {
    return false;
  }
  if (claims.kind === "favicon" || claims.kind === "surface") return true;
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Option.flatMap(kin, (server) => server.services);
  if (Option.isNone(services)) return false;

  return yield* Effect.gen(function* () {
    const people = yield* Context.get(services.value, KinIdentity).resolve(session.value);
    const person = people.find((candidate) => candidate.orgId === claims.orgId);
    if (person === undefined) return false;
    if (claims.kind === "mail") {
      const sql = Context.get(services.value, SqlClient.SqlClient);
      const [active] = yield* sql`SELECT 1 FROM kin_people
        WHERE org_id = ${claims.orgId} AND person_id = ${person.personId} AND removed_at IS NULL
        LIMIT 1`;
      return active !== undefined;
    }
    return yield* personCanReadMessage(
      claims.orgId,
      person.personId,
      claims.chatId,
      claims.messageId,
    );
  }).pipe(
    Effect.provideContext(services.value),
    Effect.orElseSucceed(() => false),
  );
});

const refuseUrl = (message: string) => new KinChatError({ reason: "not_allowed", message });

const notFound = new KinChatError({ reason: "not_found", message: "Message not found." });

const checkPublicHttps = (raw: string): Effect.Effect<string, KinChatError> => {
  const normalized = kinNormalizeOutsideMediaAddress(raw);
  if (normalized === null) return Effect.fail(refuseUrl(OUTSIDE_MEDIA_REASONS.refusedUrl));
  const parsed = new URL(normalized);
  if (urlRefusal(parsed) !== undefined || parsed.port !== "") {
    return Effect.fail(refuseUrl(OUTSIDE_MEDIA_REASONS.refusedUrl));
  }
  return Effect.succeed(parsed.href);
};

/**
 * RPC capability `kin.media.issueUrl`: mints a signed own-server URL for a message's outside
 * media, a mail picture, a site icon (favicon), or an outside media URL on another screen.
 */
export const issueOutsideMediaUrl = Effect.fn("KinOutsideMedia.issueUrl")(function* (
  session: AuthenticatedSession,
  people: ReadonlyArray<PersonIdentity>,
  signer: AssetSigner["Service"],
  input: KinOutsideMediaIssueInput,
): Effect.fn.Return<KinOutsideMediaIssueResult, KinChatError, SqlClient.SqlClient> {
  const iso = (ms: number) =>
    DateTime.formatIso(DateTime.makeUnsafe(ms)) as KinOutsideMediaIssueResult["expiresAt"];

  switch (input._tag) {
    case "favicon": {
      let target: string;
      if (input.url !== undefined) {
        target = yield* checkPublicHttps(input.url);
      } else if (input.host !== undefined) {
        const host = normalizeHostname(input.host.trim());
        if (host === "" || !isPublicFaviconHost(host)) {
          return yield* refuseUrl(OUTSIDE_MEDIA_REASONS.refusedUrl);
        }
        target = yield* checkPublicHttps(`https://${host}/favicon.ico`);
      } else {
        return yield* refuseUrl(OUTSIDE_MEDIA_REASONS.refusedUrl);
      }
      const minted = yield* mintOutsideMediaUrl(signer, {
        kind: "favicon",
        reader: session.sessionId,
        url: target,
      }).pipe(
        Effect.mapError(
          () => new KinChatError({ reason: "unavailable", message: "Could not sign media URL." }),
        ),
      );
      return {
        address: target,
        url: minted.url,
        load: "auto",
        expiresAt: iso(minted.expiresAt),
      };
    }
    case "mail": {
      const person = people.find((candidate) => candidate.orgId === input.orgId);
      if (person === undefined) return yield* notFound;
      const target = yield* checkPublicHttps(input.address);
      const minted = yield* mintOutsideMediaUrl(signer, {
        kind: "mail",
        orgId: input.orgId,
        reader: session.sessionId,
        url: target,
      }).pipe(
        Effect.mapError(
          () => new KinChatError({ reason: "unavailable", message: "Could not sign media URL." }),
        ),
      );
      return {
        address: target,
        url: minted.url,
        load: "auto",
        expiresAt: iso(minted.expiresAt),
      };
    }
    case "surface": {
      const target = yield* checkPublicHttps(input.address);
      const minted = yield* mintOutsideMediaUrl(signer, {
        kind: "surface",
        reader: session.sessionId,
        url: target,
      }).pipe(
        Effect.mapError(
          () => new KinChatError({ reason: "unavailable", message: "Could not sign media URL." }),
        ),
      );
      return {
        address: target,
        url: minted.url,
        load: "auto",
        expiresAt: iso(minted.expiresAt),
      };
    }
    case "message": {
      const person = people.find((candidate) => candidate.orgId === input.orgId);
      if (person === undefined) return yield* notFound;
      const readable = yield* personCanReadMessage(
        input.orgId,
        person.personId,
        input.chatId,
        input.messageId,
      ).pipe(
        Effect.mapError(
          () =>
            new KinChatError({ reason: "unavailable", message: "Could not check message access." }),
        ),
      );
      if (!readable) return yield* notFound;
      const target = yield* checkPublicHttps(input.address);
      const sql = yield* SqlClient.SqlClient;
      const [msg] = yield* sql<{ body: string }>`SELECT body FROM kin_messages
        WHERE org_id = ${input.orgId} AND chat_id = ${input.chatId}
          AND message_id = ${input.messageId}
        LIMIT 1`.pipe(
        Effect.mapError(
          () => new KinChatError({ reason: "unavailable", message: "Could not read message." }),
        ),
      );
      if (msg === undefined) return yield* notFound;
      const decided = yield* loadDecidedForMessage(input.orgId, input.messageId, msg.body).pipe(
        Effect.mapError(
          () =>
            new KinChatError({ reason: "unavailable", message: "Could not read message media." }),
        ),
      );
      const wantedKind = input.mediaKind ?? "media";
      const match = decided.find((row) => row.kind === wantedKind && row.address === target);
      if (match === undefined) return yield* notFound;
      const minted = yield* mintOutsideMediaUrl(signer, {
        kind: "message",
        orgId: input.orgId,
        chatId: input.chatId,
        messageId: input.messageId,
        reader: session.sessionId,
        url: match.fetchUrl,
        mediaKind: match.kind,
      }).pipe(
        Effect.mapError(
          () => new KinChatError({ reason: "unavailable", message: "Could not sign media URL." }),
        ),
      );
      return {
        address: match.address,
        url: minted.url,
        load: match.load,
        expiresAt: iso(minted.expiresAt),
      };
    }
  }
});
