import { AvalonBillRpcs } from "@t3tools/contracts/avalonBills";
import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonDocsRpcs } from "@t3tools/contracts/avalonDocs";
import { AvalonFinanceRpcs } from "@t3tools/contracts/avalonFinance";
import { AvalonOpenRpcs } from "@t3tools/contracts/avalonOpen";
import { AvalonPulseRpcs } from "@t3tools/contracts/avalonPulse";
import { AvalonRefreshRpcs } from "@t3tools/contracts/avalonRefresh";
import type { AvalonWorkLookedInput } from "@t3tools/contracts/avalonWork";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Stream from "effect/Stream";

import { sessionUploadOwner } from "../../assets/AttachmentUpload.ts";
import { AssetSigner } from "../../assets/AssetSigner.ts";
import type { AuthenticatedSession } from "../../auth/EnvironmentAuth.ts";
import { AvalonIdentity, type PersonIdentity } from "../chat/AvalonIdentity.ts";
import { searchMessagePage } from "../chat/messageSearch.ts";
import { announceRefreshes, subscribeRefreshes } from "../chat/refreshes.ts";
import { AvalonServer } from "../AvalonServer.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../../scheduledTasks/ScheduledTaskService.ts";
import * as CheckIns from "../pulse/checkIns.ts";
import * as Pulse from "../pulse/people.ts";
import * as Open from "../open/people.ts";
import { AvalonScheduled } from "../scheduled/AvalonScheduled.ts";
import * as AvalonSchedules from "../triggers/avalonSchedules.ts";
import * as CountryAsk from "./countryAsk.ts";
import * as Docs from "../docs/ownerDocs.ts";
import * as DraftCards from "./draftCards.ts";
import * as Export from "./exportBundle.ts";
import { ownTapOf } from "../files/rpcHandlers.ts";
import { companyFile } from "./companyFile.ts";
import * as Company from "./companyDetails.ts";
import * as CompanyUndo from "./companyUndo.ts";
import { SessionStore } from "../../auth/SessionStore.ts";
import * as People from "../people/AvalonPeople.ts";
import * as Bills from "../bills/bills.ts";

// The lead runtime can prepare a new agent's project. Until it attaches, keep the
// socket's scheduler available for agents whose projects already exist.
const checkInSchedules = Layer.unwrap(
  Effect.map(AvalonScheduled, ({ native }) =>
    native === undefined
      ? AvalonSchedules.layer
      : Layer.succeed(AvalonSchedules.AvalonSchedules, native),
  ),
);

const docs = RpcGroup.make(...AvalonDocsRpcs);
const company = RpcGroup.make(...AvalonFinanceRpcs);
const bills = RpcGroup.make(...AvalonBillRpcs);
const refreshes = RpcGroup.make(...AvalonRefreshRpcs);
const pulse = RpcGroup.make(...AvalonPulseRpcs);
const open = RpcGroup.make(...AvalonOpenRpcs);
const disabled = new AvalonChatError({
  reason: "disabled",
  message: "Avalon Flow is not running on this host.",
});
const defect = (cause: unknown) =>
  Effect.logWarning("Avalon RPC defect.", cause).pipe(
    Effect.andThen(
      Effect.fail(
        new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
    ),
  );

/** Thin transport: resolve the session's people, then one Work, Docs or refresh call. */
export const makeAvalonWorkHandlers = Effect.fn("makeAvalonWorkHandlers")(function* (
  session: AuthenticatedSession,
) {
  const avalon = yield* Effect.serviceOption(AvalonServer);
  const signer = yield* Effect.serviceOption(AssetSigner);
  const sessions = yield* Effect.serviceOption(SessionStore);
  // Saving a check-in writes its native task; the socket's own services do that.
  const scheduling = Option.all({
    tasks: yield* Effect.serviceOption(ScheduledTaskService.ScheduledTaskService),
    launcher: yield* Effect.serviceOption(ThreadLaunchService.ThreadLaunchService),
    threads: yield* Effect.serviceOption(ThreadManagementService.ThreadManagementService),
  });
  const call = Effect.fn("AvalonWork.rpc.call")(function* <A, E, R>(
    run: (
      people: Effect.Success<ReturnType<AvalonIdentity["Service"]["resolve"]>>,
    ) => Effect.Effect<A, E, R>,
  ) {
    if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
    const services = avalon.value.services.value;
    const people = yield* Context.get(services, AvalonIdentity).resolve(session);
    return yield* run(people).pipe(Effect.provideContext(services));
  }, Effect.catchDefect(defect));
  /** `call`, told whether it is the person's own tap: only that lets more people open a doc. */
  const tapped = <A, E, R>(
    orgId: AvalonOrgId,
    run: (
      people: ReadonlyArray<PersonIdentity>,
      tap: { readonly ownTap: boolean },
    ) => Effect.Effect<A, E, R>,
  ) =>
    call((people) =>
      Effect.gen(function* () {
        const person = people.find((one) => one.orgId === orgId);
        const ownTap = person !== undefined && (yield* ownTapOf(session, orgId, person.personId));
        return yield* run(people, { ownTap });
      }),
    );
  const stream = <A, E, R>(
    run: (
      people: Effect.Success<ReturnType<AvalonIdentity["Service"]["resolve"]>>,
    ) => Stream.Stream<A, E, R>,
  ) =>
    Stream.unwrap(
      Effect.gen(function* () {
        if (Option.isNone(avalon) || Option.isNone(avalon.value.services)) return yield* disabled;
        const services = avalon.value.services.value;
        const people = yield* Context.get(services, AvalonIdentity).resolve(session);
        return run(people).pipe(Stream.provideContext(services));
      }),
    );
  return {
    ...docs.of({
      "avalon.docs.get": Effect.fn("AvalonDocs.rpc.get")(function* (input) {
        return yield* call((people) => Docs.get(people, input));
      }),
      "avalon.docs.history": Effect.fn("AvalonDocs.rpc.history")(function* (input) {
        return yield* call((people) => Docs.history(people, input));
      }),
      "avalon.docs.diff": Effect.fn("AvalonDocs.rpc.diff")(function* (input) {
        return yield* call((people) => Docs.diff(people, input));
      }),
      "avalon.docs.restore": Effect.fn("AvalonDocs.rpc.restore")(function* (input) {
        return yield* call((people) => Docs.restore(people, input));
      }),
      "avalon.docs.editSection": Effect.fn("AvalonDocs.rpc.editSection")(function* (input) {
        return yield* call((people) => Docs.editSection(people, input));
      }),
      "avalon.docs.readers": Effect.fn("AvalonDocs.rpc.readers")(function* (input) {
        return yield* tapped(input.orgId, (people, tap) => Docs.setReaders(people, input, tap));
      }),
      "avalon.docs.sendUp": Effect.fn("AvalonDocs.rpc.sendUp")(function* (input) {
        return yield* call((people) => DraftCards.sendUp(people, input));
      }),
      "avalon.docs.recipes": Effect.fn("AvalonDocs.rpc.recipes")(function* (input) {
        return yield* call((people) => Docs.recipes(people, input));
      }),
      "avalon.docs.render": Effect.fn("AvalonDocs.rpc.render")(function* (input) {
        return yield* call((people) => Docs.render(people, input));
      }),
      "avalon.docs.undoRecipe": Effect.fn("AvalonDocs.rpc.undoRecipe")(function* (input) {
        return yield* call((people) => Docs.undoRecipe(people, input));
      }),
      "avalon.docs.label": Effect.fn("AvalonDocs.rpc.label")(function* (input) {
        return yield* tapped(input.orgId, (people, tap) => Docs.label(people, input, tap));
      }),
      "avalon.docs.labelRecipe": Effect.fn("AvalonDocs.rpc.labelRecipe")(function* (input) {
        return yield* call((people) => Docs.labelRecipe(people, input));
      }),
      "avalon.docs.startWhatWeSell": Effect.fn("AvalonDocs.rpc.startWhatWeSell")(function* (input) {
        return yield* call((people) => Docs.startWhatWeSell(people, input));
      }),
      "avalon.search": Effect.fn("AvalonDocs.rpc.search")(function* (input) {
        return yield* call((people) =>
          input.messages !== true
            ? Docs.search(people, input)
            : Effect.all([Docs.search(people, input), searchMessagePage(people, input)]).pipe(
                Effect.map(([found, page]) => ({ ...found, ...page })),
              ),
        );
      }),
    }),
    "avalon.work.looked": Effect.fn("AvalonWork.rpc.looked")(function* (
      input: AvalonWorkLookedInput,
    ) {
      return yield* call((people) => Docs.looked(people, input));
    }),
    ...company.of({
      "avalon.work.exportLink": Effect.fn("AvalonWork.rpc.exportLink")(function* (input) {
        if (Option.isNone(signer)) return yield* disabled;
        return yield* call((people) =>
          Export.exportLink(people, session.sessionId, signer.value, input),
        );
      }),
      "avalon.work.companyProfile": Effect.fn("AvalonWork.rpc.companyProfile")(function* (input) {
        return yield* call((people) => Company.companyProfile(people, input));
      }),
      "avalon.work.companyFile": Effect.fn("AvalonWork.rpc.companyFile")(function* (input) {
        return yield* call((people) => companyFile(people, input));
      }),
      "avalon.work.companyHistory": Effect.fn("AvalonWork.rpc.companyHistory")(function* (input) {
        return yield* call((people) => CompanyUndo.companyHistory(people, input));
      }),
      "avalon.work.companyUndo": Effect.fn("AvalonWork.rpc.companyUndo")(function* (input) {
        if (Option.isNone(sessions)) return yield* disabled;
        return yield* call((people) =>
          People.make.pipe(
            Effect.provideService(SessionStore, sessions.value),
            Effect.flatMap(({ setAccess }) =>
              CompanyUndo.undoCompany(session, setAccess, people, input),
            ),
          ),
        );
      }),
      "avalon.work.setCompanyProfile": Effect.fn("AvalonWork.rpc.setCompanyProfile")(
        function* (input) {
          return yield* call((people) =>
            Company.setCompanyProfile(people, input, sessionUploadOwner(session)),
          );
        },
      ),
      "avalon.work.answerCountryCard": (input) =>
        call((people) => CountryAsk.answerCountryCard(people, input)),
    }),
    ...bills.of({
      "avalon.bills.add": Effect.fn("AvalonWork.rpc.billsAdd")(function* (input) {
        return yield* call((people) => Bills.add(people, input, sessionUploadOwner(session)));
      }),
      "avalon.bills.list": Effect.fn("AvalonWork.rpc.billsList")(function* (input) {
        return yield* call((people) => Bills.list(people, input));
      }),
      "avalon.bills.keepRead": Effect.fn("AvalonWork.rpc.billsKeepRead")(function* (input) {
        return yield* call((people) => Bills.keepRead(people, input));
      }),
      "avalon.bills.addAnyway": Effect.fn("AvalonWork.rpc.billsAddAnyway")(function* (input) {
        return yield* call((people) => Bills.addAnyway(people, input));
      }),
      "avalon.bills.keepEntered": Effect.fn("AvalonWork.rpc.billsKeepEntered")(function* (input) {
        return yield* call((people) => Bills.keepEntered(people, input));
      }),
      "avalon.bills.dismiss": Effect.fn("AvalonWork.rpc.billsDismiss")(function* (input) {
        return yield* call((people) => Bills.dismiss(people, input));
      }),
      "avalon.bills.readAgain": Effect.fn("AvalonWork.rpc.billsReadAgain")(function* (input) {
        return yield* call((people) => Bills.readAgain(people, input));
      }),
    }),
    ...refreshes.of({
      "avalon.refreshes.subscribe": (input) =>
        stream((people) => subscribeRefreshes(people, input)),
      "avalon.refreshes.announce": Effect.fn("AvalonWork.rpc.announceRefreshes")(function* (input) {
        return yield* call((people) => announceRefreshes(people, input));
      }),
    }),
    ...open.of({
      "avalon.open.subscribe": (input) => stream((people) => Open.subscribe(people, input)),
    }),
    ...pulse.of({
      "avalon.pulse.handle": Effect.fn("AvalonPulse.rpc.handle")(function* (input) {
        return yield* call((people) => Pulse.handle(people, input));
      }),
      "avalon.checkIns.list": Effect.fn("AvalonCheckIns.rpc.list")(function* (input) {
        return yield* call((people) => CheckIns.list(people, input.orgId));
      }),
      "avalon.checkIns.save": Effect.fn("AvalonCheckIns.rpc.save")(function* (input) {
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
      "avalon.checkIns.act": Effect.fn("AvalonCheckIns.rpc.act")(function* (input) {
        return yield* call((people) => CheckIns.act(people, input));
      }),
      "avalon.briefs.list": Effect.fn("AvalonBriefs.rpc.list")(function* (input) {
        return yield* call((people) => CheckIns.briefs(people, input.orgId));
      }),
      "avalon.briefs.save": Effect.fn("AvalonBriefs.rpc.save")(function* (input) {
        if (Option.isNone(scheduling)) return yield* disabled;
        const { tasks, launcher, threads } = scheduling.value;
        return yield* call((people) =>
          CheckIns.saveBrief(people, input).pipe(
            Effect.provide(AvalonSchedules.layer),
            Effect.provideService(ScheduledTaskService.ScheduledTaskService, tasks),
            Effect.provideService(ThreadLaunchService.ThreadLaunchService, launcher),
            Effect.provideService(ThreadManagementService.ThreadManagementService, threads),
          ),
        );
      }),
    }),
  };
});
