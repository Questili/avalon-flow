import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import { AvalonOutsideMediaRpcs } from "@t3tools/contracts/avalonOutsideMediaRpcs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as SqlClient from "effect/sql/SqlClient";

import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { issueOutsideMediaUrl } from "./messageMedia.ts";

const group = RpcGroup.make(...AvalonOutsideMediaRpcs);
const unavailable = new AvalonChatError({
  reason: "unavailable",
  message: "Avalon Flow is unavailable.",
});
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const isAvalonChatError = Schema.is(AvalonChatError);
const mapError = (error: unknown) => (isAvalonChatError(error) ? error : unavailable);
const logInfra = (error: unknown) =>
  isAvalonChatError(error)
    ? Effect.void
    : Effect.logWarning("Avalon outside media RPC failed.", error);
const defect = (cause: unknown) =>
  Effect.logWarning("Avalon outside media RPC defect.", cause).pipe(
    Effect.andThen(Effect.fail(unavailable)),
  );

export const makeAvalonOutsideMediaHandlers = Effect.fn("makeAvalonOutsideMediaHandlers")(
  function* (session: AuthenticatedSession) {
    const avalon = yield* Effect.serviceOption(AvalonServer);
    const signer = yield* Effect.serviceOption(AssetSigner);
    return group.of({
      "avalon.media.issueUrl": Effect.fn("avalon.media.issueUrl")(
        function* (input) {
          if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
          if (Option.isNone(signer)) return yield* unavailable;
          const services = avalon.value.services.value;
          const people = yield* Context.get(services, AvalonIdentity).resolve(session);
          return yield* issueOutsideMediaUrl(session, people, signer.value, input).pipe(
            Effect.provideService(SqlClient.SqlClient, Context.get(services, SqlClient.SqlClient)),
          );
        },
        Effect.tapError(logInfra),
        Effect.mapError(mapError),
        Effect.catchDefect(defect),
      ),
    });
  },
);
