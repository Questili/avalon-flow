import { AssetAttachmentNotFoundError, type AssetResource } from "@t3tools/contracts/assets";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import type { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import type { AvalonVisualBrand, AvalonVisualOutside } from "@t3tools/shared/avalonVisual";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { normalizeAttachmentRelativePath } from "../../attachmentPaths.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import { logoFile } from "../gendocs/brand.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { SpaceNotes } from "../spaceEngine/notes/SpaceNotes.ts";
import { readProfile } from "../work/companyProfile.ts";
import { AVALON_ATTACHMENT_ID_PREFIX } from "./attachmentIds.ts";
import { AvalonChatService } from "./AvalonChatServiceKey.ts";
import { AvalonIdentity } from "./AvalonIdentity.ts";
import { AvalonVisualHosts } from "./AvalonVisualHosts.ts";
import { visualPageLoad } from "./visualOutside.ts";

type AttachmentResource = Extract<AssetResource, { readonly _tag: "attachment" }>;

const possiblePhotoPreview = new RegExp(
  String.raw`^${STORED_ID.attachmentDash}[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-jpg$`,
);

const billPhotoSource = Effect.fn("Avalon.billPhotoSource")(function* (
  sql: SqlClient.SqlClient,
  orgIds: ReadonlyArray<AvalonOrgId>,
  attachmentId: string,
) {
  const [photo] = yield* sql<{ id: string }>`
    SELECT attachment_id AS id FROM avalon_bill_reads
    WHERE org_id IN ${sql.in(orgIds)} AND preview_id = ${attachmentId} LIMIT 1`;
  return photo?.id;
});

/**
 * Who may be handed a URL for a stored attachment. A file on an Avalon message goes only to people
 * in that message's chat, whatever else their session may do; a session that holds nothing but
 * chat access gets no other file. A refusal reads as a missing file, so an id tells nothing.
 */
export const authorizeAttachmentRead = Effect.fn("Avalon.authorizeAttachmentRead")(function* (
  session: AuthenticatedSession,
  resource: AttachmentResource,
  avalon: Option.Option<Context.Context<AvalonIdentity | AvalonChatService>>,
) {
  const refused = new AssetAttachmentNotFoundError({ resource });
  // The file is found by the normalised id, on disks that ignore case: check the same name.
  // Stored ids are ASCII, so anything else is refused before a disk can fold it into one.
  const attachmentId = normalizeAttachmentRelativePath(resource.attachmentId)?.toLowerCase();
  if (attachmentId === undefined || !/^[\x21-\x7e]+$/.test(attachmentId)) return yield* refused;
  if (!attachmentId.startsWith(AVALON_ATTACHMENT_ID_PREFIX)) {
    return session.scopes.every((scope) => scope === AuthAvalonChatScope)
      ? yield* refused
      : undefined;
  }
  if (Option.isNone(avalon)) return yield* refused;
  const sql = Context.getOption(avalon.value, SqlClient.SqlClient);
  const readable = yield* Context.get(avalon.value, AvalonIdentity)
    .resolve(session)
    .pipe(
      Effect.flatMap(
        Effect.fnUntraced(function* (people) {
          const source =
            Option.isSome(sql) && people.length > 0 && possiblePhotoPreview.test(attachmentId)
              ? yield* billPhotoSource(
                  sql.value,
                  people.map(({ orgId }) => orgId),
                  attachmentId,
                )
              : undefined;
          const fileId = source ?? attachmentId;
          if (
            yield* Context.get(avalon.value, AvalonChatService).attachmentReadable(people, fileId)
          )
            return true;
          const spaceNotes = Context.getOption(avalon.value, SpaceNotes);
          return Option.isSome(spaceNotes)
            ? yield* spaceNotes.value.attachmentReadable(people, fileId)
            : false;
        }),
      ),
      // A failed lookup is refused like a stranger: reading is denied by default.
      Effect.orElseSucceed(() => false),
    );
  if (!readable) return yield* refused;
});

/** `authorizeAttachmentRead` against this host's Avalon, for the transport that serves the URL. */
export const authorizeAttachmentReadOnHost = Effect.fn("Avalon.authorizeAttachmentReadOnHost")(
  function* (session: AuthenticatedSession, resource: AttachmentResource) {
    const avalon = yield* Effect.serviceOption(AvalonServer);
    yield* authorizeAttachmentRead(
      session,
      resource,
      Option.flatMap(avalon, (server) => server.services),
    );
  },
);

/**
 * Whether an Avalon file's URL may still be served: the session it was minted for is still in force
 * and its person is still an active member of the chat of a message that still holds the file.
 * Checked on every request, since the URL itself is the only credential image views send.
 */
export const authorizeAttachmentServe = Effect.fn("Avalon.authorizeAttachmentServe")(function* (
  reader: AuthSessionId | undefined,
  attachmentId: string,
) {
  if (reader === undefined) return false;
  const sessions = yield* SessionStore.SessionStore;
  const session = yield* sessions.getActive(reader).pipe(
    Effect.tapError((cause) =>
      Effect.logWarning("Avalon could not read the reader's session.", cause),
    ),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isNone(session)) return false;
  return yield* authorizeAttachmentReadOnHost(session.value, {
    _tag: "attachment",
    attachmentId,
  }).pipe(
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
});

export interface AvalonVisualSources {
  /** Any https address, or, once the owner sealed visuals, exactly the hosts they allowed. */
  readonly hosts: AvalonVisualOutside;
  /** The chat's other files, which the page may show by id. */
  readonly files: ReadonlyArray<{
    readonly attachmentId: string;
    readonly mimeType: string | null;
  }>;
  /** The company's colours, font and logo, as its pictures have them. */
  readonly brand?: AvalonVisualBrand | undefined;
  /**
   * Built after an outside read: served with nothing from outside unless the URL carries its own
   * reader's tap (`visualTap.ts`), checked on each serve.
   */
  readonly waits: boolean;
  /** The company the page belongs to; a tap opens it only with that company's claim. */
  readonly orgId?: AvalonOrgId | undefined;
}

/** A logo bigger than this is left out of a chat's page rather than inlined into every load. */
const INLINE_LOGO_BYTES = 512 * 1024;

/** The company's brand as a chat's page shows it, the logo inlined; none when it can't be read. */
const visualBrand = Effect.fn("Avalon.visualBrand")(function* (orgId: AvalonOrgId) {
  const profile = yield* readProfile(orgId).pipe(Effect.option);
  if (Option.isNone(profile)) return undefined;
  const { brand, logo } = profile.value;
  const file =
    logo === null || logo.bytes > INLINE_LOGO_BYTES
      ? null
      : yield* logoFile(logo).pipe(Effect.orElseSucceed(() => null));
  return {
    primary: brand.primaryColor,
    secondary: brand.secondaryColor,
    font: brand.font,
    logo:
      logo === null || file === null
        ? null
        : `data:${logo.mimeType};base64,${Buffer.from(file.bytes).toString("base64")}`,
  } satisfies AvalonVisualBrand;
});

/** A missing policy is not a known waiting page: never render it, even locally. */
export const avalonVisualSources = Effect.fn("Avalon.visualSources")(function* (
  attachmentId: string,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Option.flatMap(avalon, (server) => server.services);
  if (Option.isNone(services)) return undefined;
  const sql = Context.getOption(services.value, SqlClient.SqlClient);
  if (Option.isNone(sql)) return undefined;
  return yield* Context.get(services.value, AvalonChatService)
    .visualSources(attachmentId.toLowerCase())
    .pipe(
      Effect.flatMap((sources) =>
        Option.isNone(sources)
          ? Effect.undefined
          : Effect.all({
              load: visualPageLoad(sources.value.orgId, attachmentId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql.value),
              ),
              brand: visualBrand(sources.value.orgId).pipe(
                Effect.provideService(SqlClient.SqlClient, sql.value),
                Effect.catchCause(() => Effect.undefined),
              ),
            }).pipe(
              // A page with no kept decision is shown as before decisions: allowed hosts only.
              Effect.flatMap(({ load, brand }) =>
                Effect.map(
                  Context.get(services.value, AvalonVisualHosts).served(
                    sources.value.orgId,
                    load !== undefined,
                  ),
                  (hosts) => ({
                    hosts,
                    brand,
                    waits: load === "tap",
                    files: sources.value.files,
                    orgId: sources.value.orgId,
                  }),
                ),
              ),
            ),
      ),
      Effect.tapError((cause) =>
        Effect.logWarning("Avalon could not read a visual's sources.", cause),
      ),
      Effect.orElseSucceed(() => undefined),
    );
});
