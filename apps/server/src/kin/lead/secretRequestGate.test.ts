import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { KinChatService } from "../chat/KinChatServiceKey.ts";
import {
  askTurn,
  agentId,
  groupId,
  layer,
  meera,
  orgId,
  rhea,
  seed,
} from "../questions/KinAsks.testkit.ts";
import { OUTSIDE_TOOLS } from "./OutsideContent.ts";
import {
  SECRET_REF_REFUSAL,
  SECRET_REQUEST_REFUSAL,
  SHARED_TOOLS,
  toolRefusal,
} from "./SharedTools.ts";

const ask = {
  label: "GST portal password",
  reason: "To file this month's return.",
  delivery: "file",
};

it.effect("T3's secret card may be asked in the owner's own chat with the agent", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("own-chat", direct.chatId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), undefined);
    const login = {
      ...ask,
      delivery: undefined,
      fields: [{ name: "password", label: "Password" }],
    };
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", login), undefined);
  }).pipe(Effect.provide(layer)),
);

it.effect(
  "a company agent's secret goes to a file: no company tool can spend a one-use reference",
  () =>
    Effect.gen(function* () {
      const { direct } = yield* seed();
      const turn = yield* askTurn("own-chat-ref", direct.chatId, rhea);
      for (const delivery of [undefined, "secretRef"])
        assert.strictEqual(
          yield* toolRefusal(turn, "request_secret", { ...ask, delivery }),
          SECRET_REF_REFUSAL,
        );
    }).pipe(Effect.provide(layer)),
);

it.effect("T3's secret card is refused in a group, even when the owner is the one asking", () =>
  Effect.gen(function* () {
    yield* seed();
    const turn = yield* askTurn("group-chat", groupId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it.effect("T3's secret card is refused in a teammate's own chat with the agent", () =>
  Effect.gen(function* () {
    yield* seed();
    const theirs = yield* (yield* KinChatService).createDirect(meera, { orgId, agentId });
    const turn = yield* askTurn("teammate-chat", theirs.chatId, meera);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), SECRET_REQUEST_REFUSAL);
  }).pipe(Effect.provide(layer)),
);

it("shared and outside turns never list T3's secret card", () => {
  assert.strictEqual(SHARED_TOOLS.request_secret, "refused");
  assert.strictEqual(OUTSIDE_TOOLS.request_secret, "refused");
});
