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
import { SECRET_REQUEST_REFUSAL, SHARED_TOOLS, toolRefusal } from "./SharedTools.ts";

const ask = { label: "GST portal password", reason: "To file this month's return." };

it.effect("T3's secret card may be asked in the owner's own chat with the agent", () =>
  Effect.gen(function* () {
    const { direct } = yield* seed();
    const turn = yield* askTurn("own-chat", direct.chatId, rhea);
    assert.strictEqual(yield* toolRefusal(turn, "request_secret", ask), undefined);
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
