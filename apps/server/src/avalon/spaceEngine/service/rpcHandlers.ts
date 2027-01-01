import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonEngineRpcs } from "@t3tools/contracts/avalonEngine";
import { AvalonEngineAdjustRpcs } from "@t3tools/contracts/avalonEngineAdjust";
import { AvalonEngineBuildRpcs } from "@t3tools/contracts/avalonEngineBuild";
import { AvalonEngineSearchRpcs } from "@t3tools/contracts/avalonEngineSearch";
import { AvalonEngineViewRpcs } from "@t3tools/contracts/avalonEngineViews";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import { sessionUploadOwner } from "../../../assets/AttachmentUpload.ts";
import type { AuthenticatedSession } from "../../../auth/EnvironmentAuth.ts";
import { AvalonBell } from "../../bell/AvalonBell.ts";
import { AvalonIdentity } from "../../chat/AvalonIdentity.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { askedOpened, askToOpen } from "../build/askToOpen.ts";
import { SpaceSearch } from "../search/SpaceSearch.ts";
import { SpaceFiles } from "../files/SpaceFiles.ts";
import { SpaceMany } from "../many/SpaceMany.ts";
import { SpaceNotes } from "../notes/SpaceNotes.ts";
import { SpaceTransfer } from "../transfer/SpaceTransfer.ts";
import { SpacePrints } from "../prints/SpacePrints.ts";
import { SpaceBuilding, SpaceEngine } from "./SpaceEngine.ts";
import { onScreen } from "../store/readTurns.ts";
import { SpaceViews } from "../views/SpaceViews.ts";
import { SpaceSync } from "../sync/SpaceSync.ts";
import { SpaceFeeds } from "../feeds/SpaceFeeds.ts";
import { SpaceTriggers } from "../triggers/SpaceTriggers.ts";

const group = RpcGroup.make(
  ...AvalonEngineRpcs,
  ...AvalonEngineBuildRpcs,
  ...AvalonEngineViewRpcs,
  ...AvalonEngineSearchRpcs,
  ...AvalonEngineAdjustRpcs,
);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const ownersOnly = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner can build or run a Space.",
});

/** Thin transport: resolve the session's people, then one call. */
export const makeAvalonEngineHandlers = Effect.fn("makeAvalonEngineHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const services = Effect.gen(function* () {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const context = avalon.value.services.value;
    return {
      context,
      engine: Context.get(context, SpaceEngine),
      transfer: Context.get(context, SpaceTransfer),
      many: Context.get(context, SpaceMany),
      people: yield* Context.get(context, AvalonIdentity).resolve(session),
    };
  });
  const building = Effect.fn("SpaceEngine.rpc.building")(function* (orgId: AvalonOrgId) {
    const { context, engine, people } = yield* services;
    const asker = yield* engine.asker(people, orgId);
    if (!asker.who.owner) return yield* ownersOnly;
    return { build: Context.get(context, SpaceBuilding), asker };
  });
  return group.of({
    "avalon.engine.spaces": Effect.fn("SpaceEngine.rpc.spaces")(function* (input) {
      const { context, engine, people } = yield* services;
      const { spaces } = yield* engine.spaces(people, input.orgId);
      const asker = yield* engine.asker(people, input.orgId);
      if (!asker.who.owner) return { spaces };
      const drafts = yield* Context.get(context, SpaceBuilding).drafts(asker);
      return drafts.length === 0 ? { spaces } : { spaces, drafts };
    }),
    "avalon.engine.page": Effect.fn("SpaceEngine.rpc.page")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.page(people, input);
    }),
    "avalon.engine.list": Effect.fn("SpaceEngine.rpc.list")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.list(people, input);
    }),
    "avalon.engine.unseen": Effect.fn("SpaceEngine.rpc.unseen")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.unseen(people, input);
    }),
    "avalon.engine.act": Effect.fn("SpaceEngine.rpc.act")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFiles).act(
        people,
        input,
        sessionUploadOwner(session),
      );
    }),
    "avalon.engine.history": Effect.fn("SpaceEngine.rpc.history")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.history(people, input);
    }),
    "avalon.engine.undo": Effect.fn("SpaceEngine.rpc.undo")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.undo(people, input);
    }),
    "avalon.engine.pause": Effect.fn("SpaceEngine.rpc.pause")(function* (input) {
      const { engine, people } = yield* services;
      return yield* engine.pause(people, input);
    }),
    "avalon.engine.draftDiscard": Effect.fn("SpaceEngine.rpc.draftDiscard")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.draftDiscard(asker, input);
    }),
    "avalon.engine.draft": Effect.fn("SpaceEngine.rpc.draft")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.draft(asker, input);
    }),
    "avalon.engine.check": (input) =>
      Stream.unwrap(
        Effect.map(building(input.orgId), ({ build, asker }) => build.check(asker, input)),
      ),
    "avalon.engine.publish": Effect.fn("SpaceEngine.rpc.publish")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.publish(asker, input);
    }),
    "avalon.engine.people": Effect.fn("SpaceEngine.rpc.people")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.people(asker, input);
    }),
    "avalon.engine.personSpaces": Effect.fn("SpaceEngine.rpc.personSpaces")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.personSpaces(asker, input);
    }),
    "avalon.engine.place": Effect.fn("SpaceEngine.rpc.place")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.place(asker, input);
    }),
    "avalon.engine.setRoles": Effect.fn("SpaceEngine.rpc.setRoles")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      const people = yield* build.setRoles(asker, input);
      const { context } = yield* services;
      yield* askedOpened(input.orgId, input.changes).pipe(
        Effect.provide(context),
        Effect.ignore({ log: "Warn" }),
      );
      return people;
    }),
    "avalon.engine.askToOpen": Effect.fn("SpaceEngine.rpc.askToOpen")(function* (input) {
      const { context, engine, people } = yield* services;
      const { person } = yield* engine.asker(people, input.orgId);
      yield* askToOpen({ ...input, personId: person.personId }).pipe(Effect.provide(context));
      return {};
    }),
    "avalon.engine.versions": Effect.fn("SpaceEngine.rpc.versions")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.versions(asker, input);
    }),
    "avalon.engine.restore": Effect.fn("SpaceEngine.rpc.restore")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.restore(asker, input);
    }),
    "avalon.engine.notes": Effect.fn("SpaceEngine.rpc.notes")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.notes(asker, input);
    }),
    "avalon.engine.archived": Effect.fn("SpaceEngine.rpc.archived")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.archived(asker);
    }),
    "avalon.engine.archive": Effect.fn("SpaceEngine.rpc.archive")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.archive(asker, input);
    }),
    "avalon.engine.newer": Effect.fn("SpaceEngine.rpc.newer")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.newer(asker, input);
    }),
    "avalon.engine.dismissNewer": Effect.fn("SpaceEngine.rpc.dismissNewer")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.dismissNewer(asker, input);
    }),
    "avalon.engine.takeNewer": Effect.fn("SpaceEngine.rpc.takeNewer")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.takeNewer(asker, input);
    }),
    "avalon.engine.bringBack": Effect.fn("SpaceEngine.rpc.bringBack")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.bringBack(asker, input);
    }),
    "avalon.engine.build.starters": Effect.fn("SpaceEngine.rpc.build.starters")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.starters(asker);
    }),
    "avalon.engine.build.starterPage": Effect.fn("SpaceEngine.rpc.build.starterPage")(
      function* (input) {
        const { build, asker } = yield* building(input.orgId);
        return yield* build.starterPage(asker, input);
      },
    ),
    "avalon.engine.build.starterAdd": Effect.fn("SpaceEngine.rpc.build.starterAdd")(
      function* (input) {
        const { build, asker } = yield* building(input.orgId);
        return yield* build.starterAdd(asker, input);
      },
    ),
    "avalon.engine.build.studio": Effect.fn("SpaceEngine.rpc.build.studio")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.studio(asker, input);
    }),
    "avalon.engine.build.tryPage": Effect.fn("SpaceEngine.rpc.build.tryPage")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryPage(asker, input);
    }),
    "avalon.engine.build.tryList": Effect.fn("SpaceEngine.rpc.build.tryList")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryList(asker, input);
    }),
    "avalon.engine.build.tryAct": Effect.fn("SpaceEngine.rpc.build.tryAct")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryAct(asker, input);
    }),
    "avalon.engine.build.tryReset": Effect.fn("SpaceEngine.rpc.build.tryReset")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.tryReset(asker, input);
    }),
    "avalon.engine.build.watch": (input) =>
      Stream.unwrap(
        Effect.map(building(input.orgId), ({ build, asker }) => build.watch(asker, input)),
      ),
    "avalon.engine.views.query": Effect.fn("SpaceViews.rpc.query")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews)
        .query(yield* engine.asker(people, input.orgId), input)
        .pipe(onScreen(input));
    }),
    "avalon.engine.views.list": Effect.fn("SpaceViews.rpc.list")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).list(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "avalon.engine.views.save": Effect.fn("SpaceViews.rpc.save")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).save(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "avalon.engine.views.delete": Effect.fn("SpaceViews.rpc.delete")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).remove(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "avalon.engine.views.keep": Effect.fn("SpaceViews.rpc.keep")(function* (input) {
      const { context, engine, people } = yield* services;
      return yield* Context.get(context, SpaceViews).keep(
        yield* engine.asker(people, input.orgId),
        input,
      );
    }),
    "avalon.engine.search": Effect.fn("SpaceEngine.rpc.search")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).search(people, input).pipe(onScreen());
    }),
    "avalon.engine.quickAdd": Effect.fn("SpaceEngine.rpc.quickAdd")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).quickAdd(people, input);
    }),
    "avalon.engine.resolveKey": Effect.fn("SpaceEngine.rpc.resolveKey")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSearch).resolveKey(people, input);
    }),
    "avalon.engine.notes.list": Effect.fn("SpaceEngine.rpc.notesList")(function* (input) {
      const { context, engine, people } = yield* services;
      const listed = yield* Context.get(context, SpaceNotes).list(people, input);
      const { person } = yield* engine.asker(people, input.orgId);
      yield* Context.get(context, AvalonBell)
        .opened(person.orgId, person.personId, input.recordId)
        .pipe(Effect.ignore({ log: "Warn" }));
      return listed;
    }),
    "avalon.engine.notes.add": Effect.fn("SpaceEngine.rpc.notesAdd")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).add(
        people,
        input,
        sessionUploadOwner(session),
      );
    }),
    "avalon.engine.notes.remove": Effect.fn("SpaceEngine.rpc.notesRemove")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).remove(people, input);
    }),
    "avalon.engine.notes.talk": Effect.fn("SpaceEngine.rpc.notesTalk")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceNotes).talk(people, input);
    }),
    "avalon.engine.adjustRead": Effect.fn("SpaceEngine.rpc.adjustRead")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustRead(asker, input);
    }),
    "avalon.engine.adjustPreview": Effect.fn("SpaceEngine.rpc.adjustPreview")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustPreview(asker, input);
    }),
    "avalon.engine.adjustApply": Effect.fn("SpaceEngine.rpc.adjustApply")(function* (input) {
      const { build, asker } = yield* building(input.orgId);
      return yield* build.adjustApply(asker, input);
    }),
    "avalon.engine.many.options": Effect.fn("SpaceEngine.rpc.manyOptions")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.options(people, input);
    }),
    "avalon.engine.many.check": Effect.fn("SpaceEngine.rpc.manyCheck")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.check(people, input);
    }),
    "avalon.engine.many.apply": Effect.fn("SpaceEngine.rpc.manyApply")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.apply(people, input);
    }),
    "avalon.engine.many.undo": Effect.fn("SpaceEngine.rpc.manyUndo")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.undo(people, input);
    }),
    "avalon.engine.many.held": Effect.fn("SpaceEngine.rpc.manyHeld")(function* (input) {
      const { many, people } = yield* services;
      return yield* many.held(people, input);
    }),
    "avalon.engine.transfer.check": Effect.fn("SpaceEngine.rpc.transferCheck")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.check(people, input);
    }),
    "avalon.engine.transfer.apply": Effect.fn("SpaceEngine.rpc.transferApply")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.apply(people, input);
    }),
    "avalon.engine.transfer.fit": Effect.fn("SpaceEngine.rpc.transferFit")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.fit(people, input);
    }),
    "avalon.engine.transfer.runs": Effect.fn("SpaceEngine.rpc.transferRuns")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.runs(people, input);
    }),
    "avalon.engine.transfer.undo": Effect.fn("SpaceEngine.rpc.transferUndo")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.undo(people, input);
    }),
    "avalon.engine.transfer.export": Effect.fn("SpaceEngine.rpc.transferExport")(function* (input) {
      const { transfer, people } = yield* services;
      return yield* transfer.exportCsv(people, input);
    }),
    "avalon.engine.print": Effect.fn("SpaceEngine.rpc.print")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).print(people, input);
    }),
    "avalon.engine.printMail": Effect.fn("SpaceEngine.rpc.printMail")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).mail(people, input);
    }),
    "avalon.engine.printNext": Effect.fn("SpaceEngine.rpc.printNext")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).next(people, input);
    }),
    "avalon.engine.looks": Effect.fn("SpaceEngine.rpc.looks")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).looks(people, input);
    }),
    "avalon.engine.setLook": Effect.fn("SpaceEngine.rpc.setLook")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpacePrints).setLook(people, input);
    }),
    "avalon.engine.feeds": Effect.fn("SpaceEngine.rpc.feeds")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).list(people, input);
    }),
    "avalon.engine.feedTry": Effect.fn("SpaceEngine.rpc.feedTry")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).tryOut(people, input);
    }),
    "avalon.engine.feedSave": Effect.fn("SpaceEngine.rpc.feedSave")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).save(people, input);
    }),
    "avalon.engine.feedTurn": Effect.fn("SpaceEngine.rpc.feedTurn")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).turn(people, input);
    }),
    "avalon.engine.ownLines": Effect.fn("SpaceEngine.rpc.ownLines")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).ownLines(people, input);
    }),
    "avalon.engine.ownLinesAdd": Effect.fn("SpaceEngine.rpc.ownLinesAdd")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).ownLinesAdd(people, input);
    }),
    "avalon.engine.ownFollowStop": Effect.fn("SpaceEngine.rpc.ownFollowStop")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).ownFollowStop(people, input);
    }),
    "avalon.engine.feedItems": Effect.fn("SpaceEngine.rpc.feedItems")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).items(people, input);
    }),
    "avalon.engine.feedItem": Effect.fn("SpaceEngine.rpc.feedItem")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).item(people, input);
    }),
    "avalon.engine.sync.list": Effect.fn("SpaceEngine.rpc.syncList")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).list(people, input);
    }),
    "avalon.engine.sync.try": Effect.fn("SpaceEngine.rpc.syncTry")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).tryOut(people, input);
    }),
    "avalon.engine.sync.save": Effect.fn("SpaceEngine.rpc.syncSave")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).save(people, input);
    }),
    "avalon.engine.sync.turn": Effect.fn("SpaceEngine.rpc.syncTurn")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).turn(people, input);
    }),
    "avalon.engine.sync.read": Effect.fn("SpaceEngine.rpc.syncRead")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).read(people, input);
    }),
    "avalon.engine.sync.link": Effect.fn("SpaceEngine.rpc.syncLink")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).link(people, input);
    }),
    "avalon.engine.sources": Effect.fn("SpaceEngine.rpc.sources")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceSync).sources(people, input);
    }),
    "avalon.engine.statementTable": Effect.fn("SpaceEngine.rpc.statementTable")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceFeeds).statementTable(people, input);
    }),
    "avalon.engine.triggers": Effect.fn("SpaceEngine.rpc.triggers")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).list(people, input);
    }),
    "avalon.engine.triggerPause": Effect.fn("SpaceEngine.rpc.triggerPause")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).pause(people, input);
    }),
    "avalon.engine.triggerRemove": Effect.fn("SpaceEngine.rpc.triggerRemove")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).remove(people, input);
    }),
    "avalon.engine.triggerRuns": Effect.fn("SpaceEngine.rpc.triggerRuns")(function* (input) {
      const { context, people } = yield* services;
      return yield* Context.get(context, SpaceTriggers).runs(people, input);
    }),
  });
});
