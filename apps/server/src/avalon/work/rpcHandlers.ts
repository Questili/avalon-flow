import {
  AvalonBillRpcs,
  AvalonChatError,
  AvalonDealRpcs,
  AvalonDocsRpcs,
  AvalonFinanceRpcs,
  AvalonImportRpcs,
  AvalonMoneyAnswerRpcs,
  AvalonMoneyLiveRpcs,
  AvalonOpenRpcs,
  AvalonPulseRpcs,
  AvalonRefreshRpcs,
  AvalonStatementRpcs,
  AvalonWorkRpcs,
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
import { AvalonGroups } from "../chat/AvalonGroups.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { searchMessages } from "../chat/messageSearch.ts";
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
import * as Goals from "./goals.ts";
import * as Clients from "./ownerClients.ts";
import * as Deals from "./deals.ts";
import * as Docs from "../docs/ownerDocs.ts";
import * as DraftCards from "./draftCards.ts";
import * as ImportFile from "./importFile.ts";
import * as Export from "./exportBundle.ts";
import * as Money from "./ownerMoney.ts";
import * as MoneyAnswers from "./ownerMoneyAnswers.ts";
import * as MoneyStream from "./moneyStream.ts";
import * as Statements from "./ownerStatements.ts";
import * as Bills from "../bills/bills.ts";
import * as Work from "./ownerWork.ts";
import * as ChatPromises from "./chatPromises.ts";
import { workFailure } from "./recordRows.ts";
import * as Operations from "../operations/Operations.ts";
import * as TaskDiscuss from "./taskDiscuss.ts";
import * as Comments from "./workComments.ts";
import * as WorkStream from "./workStream.ts";

// The lead runtime can prepare a new agent's project. Until it attaches, keep the
// socket's scheduler available for agents whose projects already exist.
const checkInSchedules = Layer.unwrap(
  Effect.map(AvalonScheduled, ({ native }) =>
    native === undefined
      ? AvalonSchedules.layer
      : Layer.succeed(AvalonSchedules.AvalonSchedules, native),
  ),
);

const group = RpcGroup.make(
  ...AvalonWorkRpcs,
  ...AvalonDealRpcs,
  ...AvalonImportRpcs,
  ...AvalonDocsRpcs,
);
const finance = RpcGroup.make(...AvalonFinanceRpcs);
const answers = RpcGroup.make(...AvalonMoneyAnswerRpcs);
const moneyLive = RpcGroup.make(...AvalonMoneyLiveRpcs);
const statements = RpcGroup.make(...AvalonStatementRpcs);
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
    ...group.of({
      "avalon.work.summary": Effect.fn("AvalonWork.rpc.summary")(function* (input) {
        return yield* call((people) => Work.summary(people, input));
      }),
      "avalon.work.list": Effect.fn("AvalonWork.rpc.list")(function* (input) {
        return yield* call((people) => Work.list(people, input));
      }),
      "avalon.work.get": Effect.fn("AvalonWork.rpc.get")(function* (input) {
        return yield* call((people) => Work.get(people, input));
      }),
      "avalon.work.looked": Effect.fn("AvalonWork.rpc.looked")(function* (input) {
        return yield* call((people) => Work.looked(people, input));
      }),
      // Rows only for a client that asks: an older phone keeps getting `changed`.
      "avalon.work.subscribe": (input) =>
        stream((people) =>
          input.acceptRows === true
            ? WorkStream.subscribeRows(people, input)
            : WorkStream.subscribeChanged(people, input),
        ),
      "avalon.work.create": Effect.fn("AvalonWork.rpc.create")(function* (input) {
        return yield* call((people) => Work.create(people, input));
      }),
      "avalon.work.assign": Effect.fn("AvalonWork.rpc.assign")(function* (input) {
        return yield* call((people) => Work.assign(people, input));
      }),
      "avalon.work.handBack": Effect.fn("AvalonWork.rpc.handBack")(function* (input) {
        return yield* call((people) => Work.handBack(people, input));
      }),
      "avalon.work.nudge": Effect.fn("AvalonWork.rpc.nudge")(function* (input) {
        return yield* call((people) => Work.nudge(people, input));
      }),
      "avalon.work.discuss": Effect.fn("AvalonWork.rpc.discuss")(function* (input) {
        if (input.invoice)
          return yield* call((people) =>
            Effect.flatMap(AvalonGroups, (groups) => groups.discussInvoice(people, input)).pipe(
              workFailure,
            ),
          );
        return yield* call((people) =>
          Effect.flatMap(AvalonGroups, (groups) =>
            TaskDiscuss.discuss(people, input, groups.withPerson),
          ),
        );
      }),
      "avalon.work.linkAdd": Effect.fn("AvalonWork.rpc.linkAdd")(function* (input) {
        return yield* call((people) => Work.addLink(people, input));
      }),
      "avalon.work.linkRemove": Effect.fn("AvalonWork.rpc.linkRemove")(function* (input) {
        return yield* call((people) => Work.removeLink(people, input));
      }),
      "avalon.work.projectNote": Effect.fn("AvalonWork.rpc.projectNote")(function* (input) {
        return yield* call((people) => Comments.projectNote(people, input));
      }),
      "avalon.work.handOver": Effect.fn("AvalonWork.rpc.handOver")(function* (input) {
        return yield* call((people) => Work.handOver(people, input));
      }),
      "avalon.work.update": Effect.fn("AvalonWork.rpc.update")(function* (input) {
        return yield* call((people) =>
          Effect.gen(function* () {
            const caller = people.find((person) => person.orgId === input.orgId);
            if (caller === undefined) return yield* Work.update(people, input);
            const ops = yield* Operations.resolve();
            const outcome = yield* ops.run(
              "work.update",
              {
                orgId: input.orgId,
                actor: { kind: "person", personId: caller.personId },
                via: "rpc",
                rpcTag: "avalon.work.update",
              },
              {
                target: input.key,
                args: Operations.summarizeWorkUpdateArgs(input.key, input),
                execute: () => Work.update(people, input),
              },
            );
            return outcome.value;
          }),
        );
      }),
      "avalon.work.chatPromises": Effect.fn("AvalonWork.rpc.chatPromises")(function* (input) {
        return yield* call((people) => ChatPromises.list(people, input).pipe(workFailure));
      }),
      "avalon.work.changeChatPromise": Effect.fn("AvalonWork.rpc.changeChatPromise")(
        function* (input) {
          return yield* call((people) => ChatPromises.change(people, input).pipe(workFailure));
        },
      ),
      "avalon.work.tickStep": Effect.fn("AvalonWork.rpc.tickStep")(function* (input) {
        return yield* call((people) => Work.tickStep(people, input));
      }),
      "avalon.work.confirm": Effect.fn("AvalonWork.rpc.confirm")(function* (input) {
        return yield* call((people) => Work.confirm(people, input));
      }),
      "avalon.work.decline": Effect.fn("AvalonWork.rpc.decline")(function* (input) {
        return yield* call((people) => Work.decline(people, input));
      }),
      "avalon.work.share": Effect.fn("AvalonWork.rpc.share")(function* (input) {
        return yield* call((people) => Work.share(people, input));
      }),
      "avalon.work.parties": Effect.fn("AvalonWork.rpc.parties")(function* (input) {
        return yield* call((people) => Clients.parties(people, input));
      }),
      "avalon.work.party": Effect.fn("AvalonWork.rpc.party")(function* (input) {
        return yield* call((people) => Clients.party(people, input));
      }),
      "avalon.work.projects": Effect.fn("AvalonWork.rpc.projects")(function* (input) {
        return yield* call((people) => Clients.projects(people, input));
      }),
      "avalon.work.project": Effect.fn("AvalonWork.rpc.project")(function* (input) {
        return yield* call((people) => Clients.project(people, input));
      }),
      "avalon.work.history": Effect.fn("AvalonWork.rpc.history")(function* (input) {
        return yield* call((people) => Clients.history(people, input));
      }),
      "avalon.work.createParty": Effect.fn("AvalonWork.rpc.createParty")(function* (input) {
        return yield* call((people) => Clients.createParty(people, input));
      }),
      "avalon.work.updateParty": Effect.fn("AvalonWork.rpc.updateParty")(function* (input) {
        return yield* call((people) => Clients.updateParty(people, input));
      }),
      "avalon.work.createContact": Effect.fn("AvalonWork.rpc.createContact")(function* (input) {
        return yield* call((people) => Clients.createContact(people, input));
      }),
      "avalon.work.deals": Effect.fn("AvalonWork.rpc.deals")(function* (input) {
        return yield* call((people) => Deals.deals(people, input));
      }),
      "avalon.work.deal": Effect.fn("AvalonWork.rpc.deal")(function* (input) {
        return yield* call((people) => Deals.page(people, input));
      }),
      "avalon.work.createDeal": Effect.fn("AvalonWork.rpc.createDeal")(function* (input) {
        return yield* call((people) => Deals.create(people, input));
      }),
      "avalon.work.createPartyWithDeal": Effect.fn("AvalonWork.rpc.createPartyWithDeal")(
        function* (input) {
          const result = yield* call((people) => Clients.createPartyWithDeal(people, input));
          if (result.dealLeftOut !== undefined && input.acceptDealLeftOut !== true)
            return yield* new AvalonChatError({
              reason: "invalid_state",
              message: `Client saved. Deal left out: ${result.dealLeftOut}`,
            });
          return result;
        },
      ),
      "avalon.work.updateDeal": Effect.fn("AvalonWork.rpc.updateDeal")(function* (input) {
        return yield* call((people) => Deals.update(people, input));
      }),
      "avalon.work.moveDeal": Effect.fn("AvalonWork.rpc.moveDeal")(function* (input) {
        return yield* call((people) => Deals.move(people, input));
      }),
      "avalon.work.dealStep": Effect.fn("AvalonWork.rpc.dealStep")(function* (input) {
        return yield* call((people) => Deals.step(people, input));
      }),
      "avalon.work.dealStages": Effect.fn("AvalonWork.rpc.dealStages")(function* (input) {
        return yield* call((people) => Deals.stages(people, input));
      }),
      "avalon.work.setDealStages": Effect.fn("AvalonWork.rpc.setDealStages")(function* (input) {
        return yield* call((people) => Deals.setStages(people, input));
      }),
      "avalon.work.setDealQuietDays": Effect.fn("AvalonWork.rpc.setDealQuietDays")(
        function* (input) {
          return yield* call((people) => Deals.setQuietDays(people, input));
        },
      ),
      "avalon.import.check": Effect.fn("AvalonWork.rpc.importCheck")(function* (input) {
        return yield* call((people) => ImportFile.check(people, input));
      }),
      "avalon.import.apply": Effect.fn("AvalonWork.rpc.importApply")(function* (input) {
        return yield* call((people) => ImportFile.apply(people, input));
      }),
      "avalon.import.undo": Effect.fn("AvalonWork.rpc.importUndo")(function* (input) {
        return yield* call((people) => ImportFile.undo(people, input));
      }),
      "avalon.import.runs": Effect.fn("AvalonWork.rpc.importRuns")(function* (input) {
        return yield* call((people) => ImportFile.runs(people, input));
      }),
      "avalon.work.logTouch": Effect.fn("AvalonWork.rpc.logTouch")(function* (input) {
        return yield* call((people) => Clients.logTouch(people, input));
      }),
      "avalon.work.removeTouch": Effect.fn("AvalonWork.rpc.removeTouch")(function* (input) {
        return yield* call((people) => Clients.removeTouch(people, input));
      }),
      "avalon.work.updateContact": Effect.fn("AvalonWork.rpc.updateContact")(function* (input) {
        return yield* call((people) => Clients.updateContact(people, input));
      }),
      "avalon.work.createProject": Effect.fn("AvalonWork.rpc.createProject")(function* (input) {
        return yield* call((people) => Clients.createProject(people, input));
      }),
      "avalon.work.updateProject": Effect.fn("AvalonWork.rpc.updateProject")(function* (input) {
        return yield* call((people) => Clients.updateProject(people, input));
      }),
      "avalon.work.projectPeople": Effect.fn("AvalonWork.rpc.projectPeople")(function* (input) {
        return yield* call((people) => Clients.projectPeople(people, input));
      }),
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
        return yield* call((people) => Docs.setReaders(people, input));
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
        return yield* call((people) => Docs.label(people, input));
      }),
      "avalon.docs.clearRecipeLabel": Effect.fn("AvalonDocs.rpc.clearRecipeLabel")(
        function* (input) {
          return yield* call((people) => Docs.labelRecipe(people, { ...input, sensitive: false }));
        },
      ),
      "avalon.docs.labelRecipe": Effect.fn("AvalonDocs.rpc.labelRecipe")(function* (input) {
        return yield* call((people) => Docs.labelRecipe(people, input));
      }),
      "avalon.docs.setDefaultRecipe": Effect.fn("AvalonDocs.rpc.setDefaultRecipe")(
        function* (input) {
          return yield* call((people) => Docs.setDefaultRecipe(people, input));
        },
      ),
      "avalon.docs.startWhatWeSell": Effect.fn("AvalonDocs.rpc.startWhatWeSell")(function* (input) {
        return yield* call((people) => Docs.startWhatWeSell(people, input));
      }),
      "avalon.search": Effect.fn("AvalonDocs.rpc.search")(function* (input) {
        return yield* call((people) =>
          input.messages !== true
            ? Docs.search(people, input)
            : Effect.all([Docs.search(people, input), searchMessages(people, input)]).pipe(
                Effect.map(([found, messages]) => ({ ...found, messages })),
              ),
        );
      }),
    }),
    ...finance.of({
      "avalon.work.lists": Effect.fn("AvalonWork.rpc.lists")(function* (input) {
        return yield* call((people) => Money.lists(people, input));
      }),
      "avalon.work.updateList": Effect.fn("AvalonWork.rpc.updateList")(function* (input) {
        return yield* call((people) => Money.updateList(people, input));
      }),
      "avalon.work.defineList": Effect.fn("AvalonWork.rpc.defineList")(function* (input) {
        return yield* call((people) => Money.defineList(people, input));
      }),
      "avalon.work.dates": Effect.fn("AvalonWork.rpc.dates")(function* (input) {
        return yield* call((people) => Money.dates(people, input));
      }),
      "avalon.work.money": Effect.fn("AvalonWork.rpc.money")(function* (input) {
        return yield* call((people) => Money.money(people, input));
      }),
      "avalon.work.recordPayment": Effect.fn("AvalonWork.rpc.recordPayment")(function* (input) {
        return yield* call((people) => Money.recordPayment(people, input));
      }),
      "avalon.work.voidPayment": Effect.fn("AvalonWork.rpc.voidPayment")(function* (input) {
        return yield* call((people) => Money.voidPayment(people, input));
      }),
      "avalon.work.files": Effect.fn("AvalonWork.rpc.files")(function* (input) {
        return yield* call((people) => Money.files(people, input));
      }),
      "avalon.work.exportLink": Effect.fn("AvalonWork.rpc.exportLink")(function* (input) {
        if (Option.isNone(signer)) return yield* disabled;
        return yield* call((people) =>
          Export.exportLink(people, session.sessionId, signer.value, input),
        );
      }),
      "avalon.work.companyProfile": Effect.fn("AvalonWork.rpc.companyProfile")(function* (input) {
        return yield* call((people) => Money.companyProfile(people, input));
      }),
      "avalon.work.setCompanyProfile": Effect.fn("AvalonWork.rpc.setCompanyProfile")(
        function* (input) {
          return yield* call((people) =>
            Money.setCompanyProfile(people, input, sessionUploadOwner(session)),
          );
        },
      ),
      "avalon.work.answerCountryCard": (input) =>
        call((people) => CountryAsk.answerCountryCard(people, input)),
      "avalon.work.issue": Effect.fn("AvalonWork.rpc.issue")(function* (input) {
        return yield* call((people) => Money.issue(people, input));
      }),
      "avalon.work.nextNumber": Effect.fn("AvalonWork.rpc.nextNumber")(function* (input) {
        return yield* call((people) => Money.nextNumber(people, input));
      }),
      "avalon.work.void": Effect.fn("AvalonWork.rpc.void")(function* (input) {
        return yield* call((people) => Money.voidEntry(people, input));
      }),
      "avalon.work.unvoid": Effect.fn("AvalonWork.rpc.unvoid")(function* (input) {
        return yield* call((people) => Money.unvoidEntry(people, input));
      }),
      "avalon.work.receipts": Effect.fn("AvalonWork.rpc.receipts")(function* (input) {
        return yield* call((people) => Money.receipts(people, input));
      }),
      "avalon.work.undoCreditPayment": Effect.fn("AvalonWork.rpc.undoCreditPayment")(
        function* (input) {
          return yield* call((people) => Money.undoCreditPayment(people, input));
        },
      ),
      "avalon.work.draftCreditNote": Effect.fn("AvalonWork.rpc.draftCreditNote")(function* (input) {
        return yield* call((people) => Money.draftCreditNote(people, input));
      }),
      "avalon.work.unapplyCredit": Effect.fn("AvalonWork.rpc.unapplyCredit")(function* (input) {
        return yield* call((people) => Money.unapplyCredit(people, input));
      }),
      "avalon.work.makeReceipt": Effect.fn("AvalonWork.rpc.makeReceipt")(function* (input) {
        return yield* call((people) => Money.makeReceipt(people, input));
      }),
    }),
    ...answers.of({
      "avalon.work.cash": Effect.fn("AvalonWork.rpc.cash")(function* (input) {
        return yield* call((people) => MoneyAnswers.cash(people, input));
      }),
      "avalon.work.outlook": Effect.fn("AvalonWork.rpc.outlook")(function* (input) {
        return yield* call((people) => MoneyAnswers.outlook(people, input));
      }),
      "avalon.work.budgets": Effect.fn("AvalonWork.rpc.budgets")(function* (input) {
        return yield* call((people) => MoneyAnswers.budgets(people, input));
      }),
      "avalon.work.setBudget": Effect.fn("AvalonWork.rpc.setBudget")(function* (input) {
        return yield* call((people) => MoneyAnswers.setBudget(people, input));
      }),
      "avalon.work.entryLines": Effect.fn("AvalonWork.rpc.entryLines")(function* (input) {
        return yield* call((people) => MoneyAnswers.entryLines(people, input));
      }),
      "avalon.work.invoiceFromQuote": Effect.fn("AvalonWork.rpc.invoiceFromQuote")(
        function* (input) {
          return yield* call((people) => MoneyAnswers.invoiceFromQuote(people, input));
        },
      ),
      "avalon.work.newInvoice": Effect.fn("AvalonWork.rpc.newInvoice")(function* (input) {
        return yield* call((people) => MoneyAnswers.newInvoice(people, input));
      }),
      "avalon.work.newExpense": Effect.fn("AvalonWork.rpc.newExpense")(function* (input) {
        return yield* call((people) =>
          MoneyAnswers.newExpense(people, input, sessionUploadOwner(session)),
        );
      }),
      "avalon.work.matchPartner": Effect.fn("AvalonWork.rpc.matchPartner")(function* (input) {
        return yield* call((people) => MoneyAnswers.matchPartner(people, input));
      }),
    }),
    ...moneyLive.of({
      "avalon.money.subscribe": (input) => stream((people) => MoneyStream.subscribe(people, input)),
    }),
    ...statements.of({
      "avalon.work.statementUnlock": Effect.fn("AvalonWork.rpc.statementUnlock")(function* (input) {
        return yield* call((people) => Statements.unlock(people, input));
      }),
      "avalon.work.statementForgetPassword": Effect.fn("AvalonWork.rpc.statementForgetPassword")(
        function* (input) {
          return yield* call((people) => Statements.forgetPassword(people, input));
        },
      ),
      "avalon.work.statementApply": Effect.fn("AvalonWork.rpc.statementApply")(function* (input) {
        return yield* call((people) => Statements.apply(people, input));
      }),
      "avalon.work.statementUndo": Effect.fn("AvalonWork.rpc.statementUndo")(function* (input) {
        return yield* call((people) => Statements.undo(people, input));
      }),
      "avalon.work.statementReread": Effect.fn("AvalonWork.rpc.statementReread")(function* (input) {
        return yield* call((people) => Statements.reread(people, input));
      }),
      "avalon.work.statementSelect": Effect.fn("AvalonWork.rpc.statementSelect")(function* (input) {
        return yield* call((people) => Statements.select(people, input));
      }),
      "avalon.work.statementRows": Effect.fn("AvalonWork.rpc.statementRows")(function* (input) {
        return yield* call((people) => Statements.rows(people, input));
      }),
      "avalon.work.statementPasswords": Effect.fn("AvalonWork.rpc.statementPasswords")(
        function* (input) {
          return yield* call((people) => Statements.passwords(people, input));
        },
      ),
      "avalon.work.statementForgetAccount": Effect.fn("AvalonWork.rpc.statementForgetAccount")(
        function* (input) {
          return yield* call((people) => Statements.forgetAccount(people, input));
        },
      ),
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
      "avalon.pulse.read": Effect.fn("AvalonPulse.rpc.read")(function* (input) {
        return yield* call((people) => Pulse.read(people, input));
      }),
      "avalon.pulse.subscribe": (input) => stream((people) => Pulse.subscribe(people, input)),
      "avalon.pulse.handle": Effect.fn("AvalonPulse.rpc.handle")(function* (input) {
        return yield* call((people) => Pulse.handle(people, input));
      }),
      "avalon.pulse.aside": Effect.fn("AvalonPulse.rpc.aside")(function* (input) {
        return yield* call((people) => Pulse.aside(people, input));
      }),
      "avalon.goals.list": Effect.fn("AvalonGoals.rpc.list")(function* (input) {
        return yield* call((people) => Goals.list(people, input.orgId));
      }),
      "avalon.goals.save": Effect.fn("AvalonGoals.rpc.save")(function* (input) {
        return yield* call((people) => Goals.save(people, input));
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
