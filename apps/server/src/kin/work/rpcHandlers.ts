import {
  KinBillRpcs,
  KinChatError,
  KinDocsRpcs,
  KinFinanceRpcs,
  KinOpenRpcs,
  KinPulseRpcs,
  KinRefreshRpcs,
  type KinWorkDiscussInput,
  type KinWorkLookedInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { KinIdentity } from "../chat/KinIdentity.ts";
import { KinGroups } from "../chat/KinGroups.ts";
import { searchMessages } from "../chat/messageSearch.ts";
import { announceRefreshes, subscribeRefreshes } from "../chat/refreshes.ts";
import { KinServer } from "../KinServer.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as Pulse from "../pulse/people.ts";
import * as Open from "../open/people.ts";
import { KinScheduled } from "../scheduled/KinScheduled.ts";
import * as KinSchedules from "../triggers/kinSchedules.ts";
import * as CountryAsk from "./countryAsk.ts";
import * as Docs from "../docs/ownerDocs.ts";
import * as DraftCards from "./draftCards.ts";
import * as Export from "./exportBundle.ts";
import { discuss } from "./taskDiscuss.ts";
import { workFailure } from "./recordRows.ts";
import * as Company from "./companyDetails.ts";
import * as Bills from "../bills/bills.ts";
import { retiredRpcs } from "../retiredRpcs.ts";

// The lead runtime can prepare a new agent's project. Until it attaches, keep the
// socket's scheduler available for agents whose projects already exist.
const checkInSchedules = Layer.unwrap(
  Effect.map(KinScheduled, ({ native }) =>
    native === undefined ? KinSchedules.layer : Layer.succeed(KinSchedules.KinSchedules, native),
  ),
);

const docs = RpcGroup.make(...KinDocsRpcs);
const company = RpcGroup.make(...KinFinanceRpcs);
const bills = RpcGroup.make(...KinBillRpcs);
const refreshes = RpcGroup.make(...KinRefreshRpcs);
const pulse = RpcGroup.make(...KinPulseRpcs);
const open = RpcGroup.make(...KinOpenRpcs);
const disabled = new KinChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const defect = (cause: unknown) =>
  Effect.logWarning("Kin RPC defect.", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new KinChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

/** Thin transport: resolve the session's people, then one Work, Docs or refresh call. */
export const makeKinWorkHandlers = Effect.fn("makeKinWorkHandlers")(function* (
  session: AuthenticatedSession,
) {
  const kin = yield* Effect.serviceOption(KinServer);
  const signer = yield* Effect.serviceOption(AssetSigner);
  // Saving a check-in writes its native task; the socket's own services do that.
  const scheduling = Option.all({
    tasks: yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService),
    launcher: yield* Effect.serviceOption(ThreadLaunchService.ThreadLaunchService),
    threads: yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService),
  });
  const call = Effect.fn("KinWork.rpc.call")(function* <A, E, R>(
    run: (
      people: Effect.Success<ReturnType<KinIdentity["Service"]["resolve"]>>,
    ) => Effect.Effect<A, E, R>,
  ) {
    if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
    const services = kin.value.services.value;
    const people = yield* Context.get(services, KinIdentity).resolve(session);
    return yield* run(people).pipe(Effect.provideContext(services));
  }, Effect.catchDefect(defect));
  const stream = <A, E, R>(
    run: (
      people: Effect.Success<ReturnType<KinIdentity["Service"]["resolve"]>>,
    ) => Stream.Stream<A, E, R>,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (Option.isNone(kin) || Option.isNone(kin.value.services)) return yield* disabled;
        const services = kin.value.services.value;
        const people = yield* Context.get(services, KinIdentity).resolve(session);
        return run(people).pipe(Stream.provideContext(services));
      }),
    );
  return {
    ...docs.of({
      ...retiredRpcs,
      "kin.docs.get": Effect.fn("KinDocs.rpc.get")(function* (input) {
        return yield* call((people) => Docs.get(people, input));
      }),
      "kin.docs.history": Effect.fn("KinDocs.rpc.history")(function* (input) {
        return yield* call((people) => Docs.history(people, input));
      }),
      "kin.docs.diff": Effect.fn("KinDocs.rpc.diff")(function* (input) {
        return yield* call((people) => Docs.diff(people, input));
      }),
      "kin.docs.restore": Effect.fn("KinDocs.rpc.restore")(function* (input) {
        return yield* call((people) => Docs.restore(people, input));
      }),
      "kin.docs.editSection": Effect.fn("KinDocs.rpc.editSection")(function* (input) {
        return yield* call((people) => Docs.editSection(people, input));
      }),
      "kin.docs.readers": Effect.fn("KinDocs.rpc.readers")(function* (input) {
        return yield* call((people) => Docs.setReaders(people, input));
      }),
      "kin.docs.sendUp": Effect.fn("KinDocs.rpc.sendUp")(function* (input) {
        return yield* call((people) => DraftCards.sendUp(people, input));
      }),
      "kin.docs.recipes": Effect.fn("KinDocs.rpc.recipes")(function* (input) {
        return yield* call((people) => Docs.recipes(people, input));
      }),
      "kin.docs.render": Effect.fn("KinDocs.rpc.render")(function* (input) {
        return yield* call((people) => Docs.render(people, input));
      }),
      "kin.docs.undoRecipe": Effect.fn("KinDocs.rpc.undoRecipe")(function* (input) {
        return yield* call((people) => Docs.undoRecipe(people, input));
      }),
      "kin.docs.label": Effect.fn("KinDocs.rpc.label")(function* (input) {
        return yield* call((people) => Docs.label(people, input));
      }),
      "kin.docs.clearRecipeLabel": Effect.fn("KinDocs.rpc.clearRecipeLabel")(function* (input) {
        return yield* call((people) => Docs.labelRecipe(people, { ...input, sensitive: false }));
      }),
      "kin.docs.labelRecipe": Effect.fn("KinDocs.rpc.labelRecipe")(function* (input) {
        return yield* call((people) => Docs.labelRecipe(people, input));
      }),
      "kin.docs.startWhatWeSell": Effect.fn("KinDocs.rpc.startWhatWeSell")(function* (input) {
        return yield* call((people) => Docs.startWhatWeSell(people, input));
      }),
      "kin.search": Effect.fn("KinDocs.rpc.search")(function* (input) {
        return yield* call((people) =>
          input.messages !== true
            ? Docs.search(people, input)
            : Effect.all([Docs.search(people, input), searchMessages(people, input)]).pipe(
                Effect.map(([found, messages]) => ({ ...found, messages })),
              ),
        );
      }),
    }),
    "kin.work.looked": Effect.fn("KinWork.rpc.looked")(function* (input: KinWorkLookedInput) {
      return yield* call((people) => Docs.looked(people, input));
    }),
    "kin.work.discuss": Effect.fn("KinWork.rpc.discuss")(function* (input: KinWorkDiscussInput) {
      return yield* call((people) =>
        Effect.flatMap(KinGroups, (groups) => discuss(people, input, groups.withPerson)).pipe(
          workFailure,
        ),
      );
    }),
    ...company.of({
      ...retiredRpcs,
      "kin.work.exportLink": Effect.fn("KinWork.rpc.exportLink")(function* (input) {
        if (Option.isNone(signer)) return yield* disabled;
        return yield* call((people) =>
          Export.exportLink(people, session.sessionId, signer.value, input),
        );
      }),
      "kin.work.companyProfile": Effect.fn("KinWork.rpc.companyProfile")(function* (input) {
        return yield* call((people) => Company.companyProfile(people, input));
      }),
      "kin.work.setCompanyProfile": Effect.fn("KinWork.rpc.setCompanyProfile")(function* (input) {
        return yield* call((people) =>
          Company.setCompanyProfile(people, input, sessionUploadOwner(session)),
        );
      }),
      "kin.work.answerCountryCard": (input) =>
        call((people) => CountryAsk.answerCountryCard(people, input)),
    }),
    ...bills.of({
      "kin.bills.add": Effect.fn("KinWork.rpc.billsAdd")(function* (input) {
        return yield* call((people) => Bills.add(people, input, sessionUploadOwner(session)));
      }),
      "kin.bills.list": Effect.fn("KinWork.rpc.billsList")(function* (input) {
        return yield* call((people) => Bills.list(people, input));
      }),
      "kin.bills.keepRead": Effect.fn("KinWork.rpc.billsKeepRead")(function* (input) {
        return yield* call((people) => Bills.keepRead(people, input));
      }),
      "kin.bills.addAnyway": Effect.fn("KinWork.rpc.billsAddAnyway")(function* (input) {
        return yield* call((people) => Bills.addAnyway(people, input));
      }),
      "kin.bills.keepEntered": Effect.fn("KinWork.rpc.billsKeepEntered")(function* (input) {
        return yield* call((people) => Bills.keepEntered(people, input));
      }),
      "kin.bills.dismiss": Effect.fn("KinWork.rpc.billsDismiss")(function* (input) {
        return yield* call((people) => Bills.dismiss(people, input));
      }),
      "kin.bills.readAgain": Effect.fn("KinWork.rpc.billsReadAgain")(function* (input) {
        return yield* call((people) => Bills.readAgain(people, input));
      }),
    }),
    ...refreshes.of({
      "kin.refreshes.subscribe": (input) => stream((people) => subscribeRefreshes(people, input)),
      "kin.refreshes.announce": Effect.fn("KinWork.rpc.announceRefreshes")(function* (input) {
        return yield* call((people) => announceRefreshes(people, input));
      }),
    }),
    ...open.of({
      "kin.open.subscribe": (input) => stream((people) => Open.subscribe(people, input)),
    }),
    ...pulse.of({
      ...retiredRpcs,
      "kin.pulse.read": Effect.fn("KinPulse.rpc.read")(function* (input) {
        return yield* call((people) => Pulse.read(people, input));
      }),
      "kin.pulse.subscribe": (input) => stream((people) => Pulse.subscribe(people, input)),
      "kin.pulse.handle": Effect.fn("KinPulse.rpc.handle")(function* (input) {
        return yield* call((people) => Pulse.handle(people, input));
      }),
      "kin.pulse.aside": Effect.fn("KinPulse.rpc.aside")(function* (input) {
        return yield* call((people) => Pulse.aside(people, input));
      }),
      "kin.checkIns.list": Effect.fn("KinCheckIns.rpc.list")(function* (input) {
        return yield* call((people) => CheckIns.list(people, input.orgId));
      }),
      "kin.checkIns.save": Effect.fn("KinCheckIns.rpc.save")(function* (input) {
        if (Option.isNone(scheduling)) return yield* disabled;
        const { tasks, launcher, threads } = scheduling.value;
        return yield* call((people) =>
          CheckIns.save(people, input).pipe(
            Effect.provide(checkInSchedules),
            Effect.provideService(ScheduledTaskService.ScheduledTaskService, tasks),
            Effect.provideService(ThreadLaunchService.ThreadLaunchService, launcher),
            Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
          ),
        );
      }),
      "kin.checkIns.act": Effect.fn("KinCheckIns.rpc.act")(function* (input) {
        return yield* call((people) => CheckIns.act(people, input));
      }),
      "kin.briefs.list": Effect.fn("KinBriefs.rpc.list")(function* (input) {
        return yield* call((people) => CheckIns.briefs(people, input.orgId));
      }),
      "kin.briefs.save": Effect.fn("KinBriefs.rpc.save")(function* (input) {
        if (Option.isNone(scheduling)) return yield* disabled;
        const { tasks, launcher, threads } = scheduling.value;
        return yield* call((people) =>
          CheckIns.saveBrief(people, input).pipe(
            Effect.provide(KinSchedules.layer),
            Effect.provideService(ScheduledTaskService.ScheduledTaskService, tasks),
            Effect.provideService(ThreadLaunchService.ThreadLaunchService, launcher),
            Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
          ),
        );
      }),
    }),
  };
});
