import {
  KinChatError,
  KinEngineBuildRpcs,
  KinEngineRpcs,
  KinEngineViewRpcs,
  KinEngineSearchRpcs,
  KinEngineAdjustRpcs,
  KinEngineOutsideRpcs,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import { sessionUploadOwner } from "../../../assets/AttachmentUpload.ts";
import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../../chat/KinIdentity.ts";
import { KinServer } from "../../KinServer.ts";
import { SpaceSearch } from "../search/SpaceSearch.ts";
import { SpaceFiles } from "../files/SpaceFiles.ts";
import { SpaceMany } from "../many/SpaceMany.ts";
import { SpaceNotes } from "../notes/SpaceNotes.ts";
import { SpaceTransfer } from "../transfer/SpaceTransfer.ts";
import { SpacePrints } from "../prints/SpacePrints.ts";
import { SpaceBuilding, SpaceEngine } from "./SpaceEngine.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import { SpaceFeeds } from "../feeds/SpaceFeeds.ts";
import { SpaceTriggers } from "../triggers/SpaceTriggers.ts";
import { SpaceWaits } from "../waits/service.ts";
import { SpaceOutside } from "../outside/SpaceOutside.ts";

const group = RpcGroup.make(
  ...KinEngineRpcs,
  ...KinEngineBuildRpcs,
  ...KinEngineViewRpcs,
  ...KinEngineSearchRpcs,
  ...KinEngineAdjustRpcs,
  ...KinEngineOutsideRpcs,
);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const ownersOnly = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner can build or run a Space.",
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
      transfer: Context.get(context, SpaceTransfer),
      many: Context.get(context, SpaceMany),
      people: yield* Context.get(context, KinIdentity).resolve(session),
    };
  });
  const building = Effect.fn("SpaceEngine.rpc.building")(function* (orgId: KinOrgId) {
    const { context, engine, people } = yield* services;
    const asker = yield* engine.asker(people, orgId);
    if (!asker.who.owner) return yield* ownersOnly;
    return { build: Context.get(context, SpaceBuilding), asker };
  });
  return group.of({
    "kin.engine.spaces": Effect.fn("SpaceEngine.rpc.spaces")(function* (input) {
      const { context, engine, people } = yield* services;
      const { spaces } = yield* engine.spaces(people, input.orgId);
      const asker = yield* engine.asker(people, input.orgId);
      if (!asker.who.owner) return { spaces };
      const drafts = yield* Context.get(context, SpaceBuilding).drafts(asker);
      return drafts.length === 0 ? { spaces } : { spaces, drafts };
    }),
    "kin.engine.page": Effect.fn("SpaceEngine.rpc.page")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.page(people, input);
    }),
    "kin.engine.list": Effect.fn("SpaceEngine.rpc.list")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.list(people, input);
    }),
    "kin.engine.unseen": Effect.fn("SpaceEngine.rpc.unseen")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.unseen(people, input);
    }),
    "kin.engine.act": Effect.fn("SpaceEngine.rpc.act")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFiles).act(
        people,
        input,
        sessionUploadOwner(session),
      );
    }),
    "kin.engine.outside": Effect.fn("SpaceEngine.rpc.outside")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceOutside).out(people, input);
    }),
    "kin.engine.linkMake": Effect.fn("SpaceEngine.rpc.linkMake")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceOutside).make(people, input);
    }),
    "kin.engine.linkTakeBack": Effect.fn("SpaceEngine.rpc.linkTakeBack")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceOutside).takeBack(people, input);
    }),
    "kin.engine.history": Effect.fn("SpaceEngine.rpc.history")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.history(people, input);
    }),
    "kin.engine.undo": Effect.fn("SpaceEngine.rpc.undo")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.undo(people, input);
    }),
    "kin.engine.pause": Effect.fn("SpaceEngine.rpc.pause")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.pause(people, input);
    }),
    "kin.engine.draftSave": Effect.fn("SpaceEngine.rpc.draftSave")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.draftSave(asker, input);
    }),
    "kin.engine.draft": Effect.fn("SpaceEngine.rpc.draft")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.draft(asker, input);
    }),
    "kin.engine.draftPage": Effect.fn("SpaceEngine.rpc.draftPage")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.draftPage(asker, input);
    }),
    "kin.engine.check": (input) =>
      Stream.unwrap(
        Effect.map(building(input.orgId), ({ build, asker }) => build.check(asker, input)),
      ),
    "kin.engine.publish": Effect.fn("SpaceEngine.rpc.publish")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.publish(asker, input);
    }),
    "kin.engine.people": Effect.fn("SpaceEngine.rpc.people")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.people(asker, input);
    }),
    "kin.engine.personSpaces": Effect.fn("SpaceEngine.rpc.personSpaces")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.personSpaces(asker, input);
    }),
    "kin.engine.place": Effect.fn("SpaceEngine.rpc.place")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.place(asker, input);
    }),
    "kin.engine.setRoles": Effect.fn("SpaceEngine.rpc.setRoles")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.setRoles(asker, input);
    }),
    "kin.engine.versions": Effect.fn("SpaceEngine.rpc.versions")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.versions(asker, input);
    }),
    "kin.engine.goBack": Effect.fn("SpaceEngine.rpc.goBack")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.goBack(asker, input);
    }),
    "kin.engine.notes": Effect.fn("SpaceEngine.rpc.notes")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.notes(asker, input);
    }),
    "kin.engine.archived": Effect.fn("SpaceEngine.rpc.archived")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.archived(asker);
    }),
    "kin.engine.archive": Effect.fn("SpaceEngine.rpc.archive")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.archive(asker, input);
    }),
    "kin.engine.bringBack": Effect.fn("SpaceEngine.rpc.bringBack")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.bringBack(asker, input);
    }),
    "kin.engine.build.starters": Effect.fn("SpaceEngine.rpc.build.starters")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.starters(asker);
    }),
    "kin.engine.build.starterPage": Effect.fn("SpaceEngine.rpc.build.starterPage")(
      function* (input) {
        const { build, asker } = yield* building(input.orgId);
        return yield* build.starterPage(asker, input);
      },
    ),
    "kin.engine.build.starterUse": Effect.fn("SpaceEngine.rpc.build.starterUse")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.starterUse(asker, input);
    }),
    "kin.engine.build.studio": Effect.fn("SpaceEngine.rpc.build.studio")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.studio(asker, input);
    }),
    "kin.engine.build.tryPage": Effect.fn("SpaceEngine.rpc.build.tryPage")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryPage(asker, input);
    }),
    "kin.engine.build.tryList": Effect.fn("SpaceEngine.rpc.build.tryList")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryList(asker, input);
    }),
    "kin.engine.build.tryAct": Effect.fn("SpaceEngine.rpc.build.tryAct")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryAct(asker, input);
    }),
    "kin.engine.build.tryReset": Effect.fn("SpaceEngine.rpc.build.tryReset")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryReset(asker, input);
    }),
    "kin.engine.build.watch": (input) =>
      Stream.unwrap(
        Effect.map(building(input.orgId), ({ build, asker }) => build.watch(asker, input)),
      ),
    "kin.engine.views.query": Effect.fn("SpaceViews.rpc.query")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).query(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "kin.engine.views.list": Effect.fn("SpaceViews.rpc.list")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).list(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "kin.engine.views.save": Effect.fn("SpaceViews.rpc.save")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).save(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "kin.engine.views.delete": Effect.fn("SpaceViews.rpc.delete")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).remove(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "kin.engine.views.keep": Effect.fn("SpaceViews.rpc.keep")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).keep(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "kin.engine.search": Effect.fn("SpaceEngine.rpc.search")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).search(people, input);
    }),
    "kin.engine.quickAdd": Effect.fn("SpaceEngine.rpc.quickAdd")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).quickAdd(people, input);
    }),
    "kin.engine.resolveKey": Effect.fn("SpaceEngine.rpc.resolveKey")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).resolveKey(people, input);
    }),
    "kin.engine.notes.list": Effect.fn("SpaceEngine.rpc.notesList")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).list(people, input);
    }),
    "kin.engine.notes.add": Effect.fn("SpaceEngine.rpc.notesAdd")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).add(
        people,
        input,
        sessionUploadOwner(session),
      );
    }),
    "kin.engine.notes.remove": Effect.fn("SpaceEngine.rpc.notesRemove")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).remove(people, input);
    }),
    "kin.engine.notes.talk": Effect.fn("SpaceEngine.rpc.notesTalk")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).talk(people, input);
    }),
    "kin.engine.adjustRead": Effect.fn("SpaceEngine.rpc.adjustRead")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustRead(asker, input);
    }),
    "kin.engine.adjustPreview": Effect.fn("SpaceEngine.rpc.adjustPreview")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustPreview(asker, input);
    }),
    "kin.engine.adjustApply": Effect.fn("SpaceEngine.rpc.adjustApply")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustApply(asker, input);
    }),
    "kin.engine.adjustUndo": Effect.fn("SpaceEngine.rpc.adjustUndo")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustUndo(asker, input);
    }),
    "kin.engine.many.options": Effect.fn("SpaceEngine.rpc.manyOptions")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.options(people, input);
    }),
    "kin.engine.many.check": Effect.fn("SpaceEngine.rpc.manyCheck")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.check(people, input);
    }),
    "kin.engine.many.apply": Effect.fn("SpaceEngine.rpc.manyApply")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.apply(people, input);
    }),
    "kin.engine.many.undo": Effect.fn("SpaceEngine.rpc.manyUndo")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.undo(people, input);
    }),
    "kin.engine.many.held": Effect.fn("SpaceEngine.rpc.manyHeld")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.held(people, input);
    }),
    "kin.engine.transfer.check": Effect.fn("SpaceEngine.rpc.transferCheck")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.check(people, input);
    }),
    "kin.engine.transfer.apply": Effect.fn("SpaceEngine.rpc.transferApply")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.apply(people, input);
    }),
    "kin.engine.transfer.fit": Effect.fn("SpaceEngine.rpc.transferFit")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.fit(people, input);
    }),
    "kin.engine.transfer.runs": Effect.fn("SpaceEngine.rpc.transferRuns")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.runs(people, input);
    }),
    "kin.engine.transfer.undo": Effect.fn("SpaceEngine.rpc.transferUndo")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.undo(people, input);
    }),
    "kin.engine.transfer.export": Effect.fn("SpaceEngine.rpc.transferExport")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.exportCsv(people, input);
    }),
    "kin.engine.print": Effect.fn("SpaceEngine.rpc.print")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).print(people, input);
    }),
    "kin.engine.printMail": Effect.fn("SpaceEngine.rpc.printMail")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).mail(people, input);
    }),
    "kin.engine.feeds": Effect.fn("SpaceEngine.rpc.feeds")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).list(people, input);
    }),
    "kin.engine.feedTry": Effect.fn("SpaceEngine.rpc.feedTry")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).tryOut(people, input);
    }),
    "kin.engine.feedSave": Effect.fn("SpaceEngine.rpc.feedSave")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).save(people, input);
    }),
    "kin.engine.feedTurn": Effect.fn("SpaceEngine.rpc.feedTurn")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).turn(people, input);
    }),
    "kin.engine.feedItems": Effect.fn("SpaceEngine.rpc.feedItems")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).items(people, input);
    }),
    "kin.engine.feedItem": Effect.fn("SpaceEngine.rpc.feedItem")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).item(people, input);
    }),
    "kin.engine.statementTable": Effect.fn("SpaceEngine.rpc.statementTable")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).statementTable(people, input);
    }),
    "kin.engine.triggers": Effect.fn("SpaceEngine.rpc.triggers")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).list(people, input);
    }),
    "kin.engine.triggerCreate": Effect.fn("SpaceEngine.rpc.triggerCreate")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).create(people, input);
    }),
    "kin.engine.triggerPause": Effect.fn("SpaceEngine.rpc.triggerPause")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).pause(people, input);
    }),
    "kin.engine.triggerRemove": Effect.fn("SpaceEngine.rpc.triggerRemove")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).remove(people, input);
    }),
    "kin.engine.triggerRuns": Effect.fn("SpaceEngine.rpc.triggerRuns")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).runs(people, input);
    }),
    "kin.engine.waits": Effect.fn("SpaceEngine.rpc.waits")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceWaits).waits(people, input.orgId);
    }),
  });
});
