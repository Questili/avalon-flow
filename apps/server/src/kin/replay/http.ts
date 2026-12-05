import { KIN_REPLAY_STATE_ROUTE, type KinReplayState } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { EnvironmentAuth } from "../../auth/EnvironmentAuth.ts";
import { KinChatRepository } from "../chat/KinChatRepository.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinServer } from "../KinServer.ts";
import { KinSealed } from "./sealed.ts";

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const seal = yield* KinSealed;
    if (seal === null) return;
    const router = yield* HttpRouter.HttpRouter;
    const auth = yield* EnvironmentAuth;
    yield* router.add(
      "GET",
      KIN_REPLAY_STATE_ROUTE,
      Effect.gen(function* () {
        const { services } = yield* KinServer;
        if (Option.isNone(services)) return HttpServerResponse.empty({ status: 503 });
        const request = yield* HttpServerRequest.HttpServerRequest;
        const session = yield* auth.authenticateHttpRequest(request).pipe(Effect.option);
        let person: KinReplayState["person"] = null;
        if (Option.isSome(session)) {
          const [viewer] = yield* Context.get(services.value, KinIdentity).resolve(session.value);
          if (viewer !== undefined) {
            const row = yield* Context.get(services.value, KinChatRepository).getPerson(viewer);
            if (Option.isSome(row))
              person = { personId: row.value.personId, displayName: row.value.displayName };
          }
        }
        const result: KinReplayState = {
          sealed: true,
          takenAt: DateTime.makeUnsafe(seal.takenAt),
          person,
        };
        return yield* HttpServerResponse.json(
          { ...result, takenAt: DateTime.formatIso(result.takenAt) },
          {
            headers: { "cache-control": "no-store" },
          },
        );
      }).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty({ status: 503 }))),
    );
  }),
);
