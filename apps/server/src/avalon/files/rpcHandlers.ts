import {
  AvalonChatError,
  type AvalonOrgId,
  type AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { AvalonFilesRpcs } from "@t3tools/contracts/avalonFiles";
import * as DateTime from "effect/DateTime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer, type Services } from "../AvalonServer.ts";
import * as DocItems from "./docItems.ts";
import { type FilesActor, AvalonFiles } from "./AvalonFiles.ts";

const group = RpcGroup.make(...AvalonFilesRpcs);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const missing = new AvalonChatError({
  reason: "not_found",
  message: "Avalon Flow couldn't find that file.",
});
const isAvalonChatError = Schema.is(AvalonChatError);
const asAvalonError = (error: unknown) => (isAvalonChatError(error) ? error : unavailable);

/**
 * A person's own tap: a live session a pairing recorded, the proof standing rules ask for. The
 * dev credential, a device migrated before Avalon recorded pairings, an API key and every agent
 * path read and file as their person, but never widen who sees a file or empty Trash.
 */
export const ownTapOf = Effect.fn("AvalonFiles.ownTap")(
  function* (session: AuthenticatedSession, orgId: AvalonOrgId, personId: AvalonPersonId) {
    const sql = yield* SqlClient.SqlClient;
    const now = DateTime.formatIso(yield* DateTime.now);
    const [row] = yield* sql`SELECT 1 FROM auth_sessions s
      JOIN avalon_auth_paired_sessions paired ON paired.session_id = s.session_id
      JOIN avalon_people p ON p.org_id = ${orgId} AND p.person_id = ${personId}
      WHERE s.session_id = ${session.sessionId} AND s.subject = ${session.subject}
        AND s.method = ${session.method} AND s.revoked_at IS NULL AND s.expires_at > ${now}
        AND p.removed_at IS NULL AND paired.via IN ('one-time-token', 'desktop-bootstrap')`;
    return row !== undefined;
  },
  Effect.orElseSucceed(() => false),
);

/** Thin transport: the session's person in the asked company, then one `AvalonFiles` call. */
export const makeAvalonFilesHandlers = Effect.fn("makeAvalonFilesHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const resolve = Effect.fn("AvalonFiles.rpc.resolve")(function* (orgId: AvalonOrgId) {
    const services = Option.flatMap(avalon, (entry) => entry.services);
    if (Option.isNone(services)) return yield* unavailable;
    const caller = (yield* Context.get(services.value, AvalonIdentity).resolve(session)).find(
      (person) => person.orgId === orgId,
    );
    if (caller === undefined) return yield* missing;
    const actor: FilesActor = {
      _tag: "person",
      personId: caller.personId,
      ownTap: yield* ownTapOf(session, orgId, caller.personId).pipe(
        Effect.provideContext(services.value),
      ),
    };
    return { services: services.value, files: Context.get(services.value, AvalonFiles), actor };
  });
  const call = <A, E, R>(
    orgId: AvalonOrgId,
    run: (files: AvalonFiles["Service"], actor: FilesActor) => Effect.Effect<A, E, R>,
  ) =>
    resolve(orgId).pipe(
      Effect.flatMap(({ services, files, actor }) =>
        run(files, actor).pipe(Effect.provideContext(services as Context.Context<Services | R>)),
      ),
      Effect.mapError(asAvalonError),
      Effect.catchDefect((cause) =>
        Effect.logWarning("Avalon Files RPC defect.", cause).pipe(
          Effect.andThen(Effect.fail(unavailable)),
        ),
      ),
    ) as Effect.Effect<A, AvalonChatError>;
  return group.of({
    "avalon.files.list": (input) =>
      call(input.orgId, (files, actor) => files.list(input.orgId, actor, input)),
    "avalon.files.get": (input) =>
      call(input.orgId, (files, actor) =>
        files.get(input.orgId, actor, "id" in input ? { id: input.id } : { path: input.path }),
      ),
    "avalon.files.search": (input) =>
      call(input.orgId, (files, actor) =>
        files.search(input.orgId, actor, input.query, input.limit),
      ),
    "avalon.files.makeFolder": (input) =>
      call(input.orgId, (files, actor) =>
        files.makeFolder(input.orgId, actor, input.parentId, input.name),
      ),
    "avalon.files.upload": (input) =>
      call(input.orgId, (files, actor) =>
        files.upload(
          input.orgId,
          actor,
          input.parentId,
          input.attachments,
          sessionUploadOwner(session),
          input.same,
          input.over,
        ),
      ),
    "avalon.files.move": (input) =>
      call(input.orgId, (_, actor) =>
        DocItems.move(input.orgId, actor, input.ids, input.toId, input.whenWider, input.plan),
      ),
    "avalon.files.copy": (input) =>
      call(input.orgId, (files, actor) =>
        files.copy(input.orgId, actor, input.ids, input.toId, input.whenWider, input.plan),
      ),
    "avalon.files.rename": (input) =>
      call(input.orgId, (_, actor) => DocItems.rename(input.orgId, actor, input.id, input.name)),
    "avalon.files.trash": (input) =>
      call(input.orgId, (_, actor) => DocItems.trash(input.orgId, actor, input.ids)),
    "avalon.files.restore": (input) =>
      call(input.orgId, (_, actor) => DocItems.restore(input.orgId, actor, input.ids)),
    "avalon.files.emptyTrash": (input) =>
      call(input.orgId, (files, actor) =>
        files.emptyTrash(input.orgId, actor, input.count, input.trashRevision),
      ),
    "avalon.files.setAudience": (input) =>
      call(input.orgId, (_, actor) =>
        DocItems.setAudience(input.orgId, actor, input.id, input.audience, input.plan),
      ),
    "avalon.files.label": (input) =>
      call(input.orgId, (_, actor) =>
        DocItems.label(input.orgId, actor, input.id, input.label, input.plan),
      ),
    "avalon.files.undo": (input) =>
      call(
        input.orgId,
        Effect.fnUntraced(function* (_, actor) {
          const { orgId, batchId, widgetId } = input;
          const result = yield* DocItems.undo(orgId, actor, batchId, input.plan);
          const chat = yield* Effect.serviceOption(AvalonChatService);
          if (
            widgetId !== undefined &&
            result._tag === "changed" &&
            actor._tag === "person" &&
            Option.isSome(chat)
          )
            yield* chat.value
              .noteFilesUndone({ orgId, widgetId, batchId, personId: actor.personId })
              .pipe(
                Effect.catch((cause) =>
                  Effect.logWarning("Avalon couldn't mark a card's files as undone", cause),
                ),
              );
          return result;
        }),
      ),
    "avalon.files.bringBack": (input) =>
      call(input.orgId, (files, actor) =>
        files.bringBack(input.orgId, actor, input.fileId, input.version),
      ),
    "avalon.files.activity": (input) =>
      call(input.orgId, (files, actor) => files.activity(input.orgId, actor, input)),
    "avalon.files.subscribe": (input) =>
      Stream.unwrap(
        resolve(input.orgId).pipe(
          Effect.map(({ services, files, actor }) =>
            files.changes(input.orgId, actor).pipe(Stream.provideContext(services)),
          ),
        ),
      ).pipe(Stream.mapError(asAvalonError)),
    "avalon.files.reach": (input) =>
      call(input.orgId, (files, actor) => files.reach(input.orgId, actor, input.chatId, input.ids)),
    "avalon.files.readers": (input) =>
      call(input.orgId, (files, actor) => files.readers(input.orgId, actor, input.id)),
  });
});
