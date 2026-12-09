import { KinChatError, KinOutsideMediaRpcs } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import { issueOutsideMediaUrl } from "./messageMedia.ts";

const group = RpcGroup.make(...KinOutsideMediaRpcs);
const unavailable = new KinChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const isKinChatError = Schema.is(KinChatError);
const mapError = (error: unknown) => (isKinChatError(error) ? error : unavailable);
const logInfra = (error: unknown) =>
  isKinChatError(error) ? Effect.void : Effect.logWarning("Kin outside media RPC failed.", error);
const defect = (cause: unknown) =>
  Effect.logWarning("Kin outside media RPC defect.", cause).pipe(
    Effect.andThen(Effect.fail(unavailable)),
  );

export const makeKinOutsideMediaHandlers = Effect.fn("makeKinOutsideMediaHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const signer = yield* Effect.serviceOption(AssetSigner);
  return group.of({
    "kin.media.issueUrl": Effect.fn("kin.media.issueUrl")(
      function* (input) {
        if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
        if (Option.isNone(signer)) return yield* unavailable;
        const services = kin.value.services.value;
        const people = yield* Context.get(services, KinIdentity).resolve(session);
        return yield* issueOutsideMediaUrl(session, people, signer.value, input).pipe(
          Effect.provideService(SqlClient.SqlClient, Context.get(services, SqlClient.SqlClient)),
        );
      },
      Effect.tapError(logInfra),
      Effect.mapError(mapError),
      Effect.catchDefect(defect),
    ),
  });
});
