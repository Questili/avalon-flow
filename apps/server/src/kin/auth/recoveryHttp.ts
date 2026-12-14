import { KIN_RECOVERY_REDEEM_ROUTE, KinRecoveryRedeemRequest } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import { KinServer } from "../KinServer.ts";
import * as Recovery from "./recoveryCodes.ts";

const decode = Schema.decodeUnknownEffect(KinRecoveryRedeemRequest);
const noStore = { "cache-control": "no-store" };

/**
 * Redeems a recovery code with no session. It answers with a one-time credential the client
 * spends through the person's usual sign-in, so this route mints no session itself. Nothing here
 * logs the body, and every refusal reads the same.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const auth = yield* EnvironmentAuth;
    yield* router.add(
      "POST",
      KIN_RECOVERY_REDEEM_ROUTE,
      Effect.gen(function* () {
        const kin = yield* KinServer;
        if (Option.isNone(kin.services)) return HttpServerResponse.empty({ status: 503 });
        const request = yield* HttpServerRequest.HttpServerRequest;
        const input = yield* request.json.pipe(
          Effect.flatMap(decode),
          Effect.orElseSucceed(() => ({ code: "" })),
        );
        const outcome = yield* Recovery.make.pipe(
          Effect.flatMap((recovery) => recovery.redeem(input.code)),
          Effect.provideService(EnvironmentAuth, auth),
          Effect.provideContext(kin.services.value),
        );
        if (outcome._tag === "locked")
          return HttpServerResponse.empty({ status: 429, headers: noStore });
        if (outcome._tag === "refused")
          return HttpServerResponse.empty({ status: 400, headers: noStore });
        return yield* HttpServerResponse.json(outcome.result, { headers: noStore });
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 500 }))),
    );
  }),
);
