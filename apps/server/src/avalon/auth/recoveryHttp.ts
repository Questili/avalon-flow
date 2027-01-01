import {
  AVALON_RECOVERY_REDEEM_ROUTE,
  AvalonRecoveryRedeemRequest,
} from "@t3tools/contracts/avalonPeople";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpIncomingMessage from "effect/http/HttpIncomingMessage";
import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as Recovery from "./recoveryCodes.ts";

const decode = Schema.decodeUnknownEffect(AvalonRecoveryRedeemRequest);
// A code is 34 characters; anything near this size is not one.
const MAX_BODY_BYTES = 1024;
const answer = (status: number) =>
  HttpServerResponse.empty({ status, headers: { "cache-control": "no-store" } });

/**
 * Redeems a recovery code with no session. It answers with a one-time credential the client
 * spends through the person's usual sign-in, so this route mints no session itself. Nothing here
 * logs the body, and every refusal of a code reads the same.
 */
export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const router = yield* HttpRouter.HttpRouter;
    const auth = yield* EnvironmentAuth;
    const redeem = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      // The phone sends no Origin; a page elsewhere may not spend a code it was shown.
      if (!(yield* auth.isBrowserOriginAllowed(request))) return answer(403);
      // A JSON body also keeps plain cross-site forms out.
      if (
        request.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== "application/json"
      )
        return answer(415);
      if (Number(request.headers["content-length"] ?? "0") > MAX_BODY_BYTES) return answer(413);
      const avalon = yield* AvalonServer;
      if (Option.isNone(avalon.services)) return answer(503);
      const input = yield* request.json.pipe(
        Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.bytes(MAX_BODY_BYTES)),
        Effect.flatMap(decode),
        Effect.orElseSucceed((): typeof AvalonRecoveryRedeemRequest.Type => ({ code: "" })),
      );
      const outcome = yield* Recovery.make.pipe(
        Effect.flatMap((recovery) => recovery.redeem(input.code, input.attempt)),
        Effect.provideService(EnvironmentAuth, auth),
        Effect.provideContext(avalon.services.value),
      );
      if (outcome._tag === "refused") return answer(400);
      return yield* HttpServerResponse.json(outcome.result, {
        headers: { "cache-control": "no-store" },
      });
    }).pipe(Effect.orElseSucceed(() => answer(500)));
    // A phone app from before the rename asks at the old address and refuses to follow a redirect.
    for (const path of [AVALON_RECOVERY_REDEEM_ROUTE, "/api/kin/recovery/redeem"] as const)
      yield* router.add("POST", path, redeem);
  }),
);
