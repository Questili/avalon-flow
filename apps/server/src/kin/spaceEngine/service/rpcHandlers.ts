import { KinChatError, KinEngineRpcs, type KinOrgId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinServer } from "../../KinServer.ts";
import { SpaceBuilding } from "./SpaceBuilding.ts";
import { SpaceEngine } from "./SpaceEngine.ts";

const group = RpcGroup.make(...KinEngineRpcs);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const ownersOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can build a Space.",
});

/** Thin transport: resolve the session's people, then one call. */
export const makeKinEngineHandlers = Effect.fn("makeKinEngineHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
    const context = kin.value.services.value;
    return {
      context,
      engine: Context.get(context, SpaceEngine),
      people: yield* Context.get(context, KinIdentity).resolve(session),
    };
  });
  const building = Effect.fn("SpaceEngine.rpc.building")(function* (orgId: KinOrgId) {
    const { context, engine, people } = yield* services;
    const asker = yield* engine.asker(people, orgId);
    if (!asker.who.owner) return yield* ownersOnly;
    const by = { orgId, personId: asker.person.personId, owner: true };
    return { build: Context.get(context, SpaceBuilding), by };
  });
  return group.of({
    "kin.engine.spaces": Effect.fn("SpaceEngine.rpc.spaces")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.spaces(people, input.orgId);
    }),
    "kin.engine.page": Effect.fn("SpaceEngine.rpc.page")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.page(people, input);
    }),
    "kin.engine.list": Effect.fn("SpaceEngine.rpc.list")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.list(people, input);
    }),
    "kin.engine.act": Effect.fn("SpaceEngine.rpc.act")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.act(people, input);
    }),
    "kin.engine.changes": (input) =>
      Stream.unwrap(Effect.map(services, ({ engine, people }) => engine.changes(people, input))),
    "kin.engine.pause": Effect.fn("SpaceEngine.rpc.pause")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.pause(people, input);
    }),
    "kin.engine.draftSave": Effect.fn("SpaceEngine.rpc.draftSave")(function* (input) {
      const { build, by } = yield* building(input.orgId);
      return yield* build.draftSave(by, input);
    }),
    "kin.engine.draft": Effect.fn("SpaceEngine.rpc.draft")(function* (input) {
      const { build, by } = yield* building(input.orgId);
      return yield* build.draft(by, input.draftId);
    }),
    "kin.engine.draftPage": Effect.fn("SpaceEngine.rpc.draftPage")(function* (input) {
      const { build, by } = yield* building(input.orgId);
      return yield* build.draftPage(by, {
        draftId: input.draftId,
        ...(input.screen === undefined ? {} : { screen: input.screen }),
        ...(input.record === undefined ? {} : { record: input.record }),
      });
    }),
    "kin.engine.check": (input) =>
      Stream.unwrap(
        Effect.map(building(input.orgId), ({ build, by }) => build.check(by, input.draftId)),
      ),
    "kin.engine.publish": Effect.fn("SpaceEngine.rpc.publish")(function* (input) {
      const { build, by } = yield* building(input.orgId);
      return yield* build.publish(by, {
        draftId: input.draftId,
        checkId: input.checkId,
        ...(input.answer === undefined ? {} : { answer: input.answer }),
      });
    }),
  });
});
