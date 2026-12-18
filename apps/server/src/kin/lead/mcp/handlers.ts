import { outsideRead } from "../OutsideContent.ts";
import { CodingAgentCall } from "../../work/keyCall.ts";
import * as SqlClient from "effect/sql/SqlClient";
import type { McpInvocationScope } from "../../../mcp/McpInvocationContext.ts";
import { ownTypedTurn } from "../awaySet.ts";
import { chooseWork, workReceipt, workStarted, type WorkControl } from "../workControl.ts";
import { ownerZone } from "../../work/recordRows.ts";
import * as CheckIns from "../../pulse/checkIns.ts";
import { KinScheduled } from "../../scheduled/KinScheduled.ts";
import { sha256Hex } from "../../shortHash.ts";
import { capText } from "../../text.ts";
import { UPDATE_REFUSALS } from "../../reply/turnVoice.ts";
import { KinChatError, KinMemoryItemId, KinWakeupId } from "@t3tools/contracts";
import { stableStringify } from "@t3tools/shared/relaySigning";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { McpInvocationContext } from "../../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../../mcp/McpToolAccess.ts";
import { withAgentsAs } from "../../github/appRepos.ts";
import { ghApiLayer } from "../../github/GitHubWatch.ts";
import { agentsView, gitHubApp } from "../../github/KinGitHubApp.ts";
import { isMemoryRepo, repoList, setRepo } from "../../github/githubWatchStore.ts";
import { linkGithubItem } from "../../github/githubLink.ts";
import { postIssueComment } from "../../github/boundIssue.ts";
import { readRepo } from "../../github/repoRead.ts";
import { askReview, postReview, readReviewDiff } from "../../github/reviewAsk.ts";
import { toolRefusal } from "../SharedTools.ts";
import {
  KinReplyBridge,
  KinReplySendError,
  KinReplySkipError,
} from "../../reply/KinReplyBridge.ts";
import { laneFor } from "../../reply/replyLane.ts";
import { proposeMailRule } from "../../arrivals/proposeMailRule.ts";
import { KinChatService } from "../../chat/KinChatServiceKey.ts";
import { chatPeople, prepareSendFiles } from "../../files/chatFiles.ts";
import { KinServer } from "../../KinServer.ts";
import { askQuestion, inAskTurn } from "../../questions/askTool.ts";
import { KinHandoff } from "../Handoff.ts";
import { KinEventQueue } from "../KinEventQueue.ts";
import { KinLevelGate } from "../LevelGate.ts";
import { LeadMemory, resolveLead } from "../LeadMemory.ts";
import { readPeople } from "../peopleRead.ts";
import { readKinComputer } from "../../host/agentRead.ts";
import { readWhy } from "../../agentReasons/agentRead.ts";
import { updatePeople } from "../peopleUpdate.ts";
import { setAway } from "../awaySet.ts";
import { updateAgent } from "../agentUpdate.ts";
import * as OwnMessages from "../../chat/ownMessages.ts";
import { KinPushSender } from "../../push/KinPushSender.ts";
import { compileUi } from "../../ui/compile.ts";
import { KinLeadToolkit } from "./tools.ts";

const isKinChatError = Schema.is(KinChatError);
const failure = (error: unknown) =>
  isKinChatError(error)
    ? error
    : new KinChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });

/** A page that couldn't be made: the turn's text may stand in for it (`KinReplyBridge.send`). */
const pageFailed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError(() =>
      Effect.gen(function* () {
        const bridge = yield* Effect.serviceOption(KinReplyBridge);
        const thread = (yield* McpInvocationContext).thread;
        if (Option.isSome(bridge) && thread !== undefined)
          yield* bridge.value.pageFailed(thread.threadId);
      }),
    ),
    Effect.mapError(failure),
  );

const admitted = (
  lead: Effect.Success<ReturnType<typeof resolveLead>>,
  name: string,
  args: unknown,
) =>
  toolRefusal(lead, name, args).pipe(
    Effect.flatMap((message) =>
      message === undefined
        ? Effect.void
        : Effect.fail(new KinChatError({ reason: "not_allowed", message })),
    ),
  );

export const controlSchedule = Effect.fn("KinLeadToolkit.controlSchedule")(function* (
  scope: McpInvocationScope,
  input: typeof WorkControl.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const lead = yield* resolveLead(scope);
      yield* admitted(lead, "kin_schedule_control", input);
      const typed = yield* ownTypedTurn(lead);
      if (!typed || (yield* CodingAgentCall) !== undefined || (yield* outsideRead(lead)))
        return yield* new KinChatError({
          reason: "not_allowed",
          message: "Ask me in your own chat to change a schedule.",
        });
      const { orgId } = lead;
      const person = { _tag: "person" as const, orgId, personId: typed.personId };
      const service = yield* KinScheduled;
      const choices = yield* service.targets(person);
      const target = choices.find(({ itemId }) => itemId === input.target)?.id ?? input.target;
      const item = yield* chooseWork(target, choices).pipe(
        Effect.mapError((error) =>
          isKinChatError(error) && error.reason === "not_found"
            ? new KinChatError({
                reason: "not_found",
                message: "No schedule or check-in matches that.",
              })
            : error,
        ),
      );
      const { action } = input;
      if (item.checkIn) {
        const actions = { pause: "turn_off", resume: "turn_on", runNow: "run_now" } as const;
        yield* CheckIns.act([person], {
          orgId,
          scheduleId: KinMemoryItemId.make(item.itemId),
          action: actions[action],
        });
      } else {
        yield* service[action](person, { orgId, id: item.id });
      }
      if (action === "pause" && item.paused) {
        const hint = item.checkIn || item.canResume ? " Say “start it again” in chat." : "";
        return {
          receipt: `“${item.name}” is already paused in ${item.checkIn ? "Check-ins" : "Scheduled"}.${hint}`,
        };
      }
      if (action === "resume" && !item.paused) return { receipt: `“${item.name}” is already on.` };
      if (action === "runNow" && (item.waiting || item.runState)) {
        const state = item.runState === "running" ? "running" : item.waiting ? "waiting" : "queued";
        return { receipt: `“${item.name}” is already ${state}.` };
      }
      const turnedOn =
        action === "pause" && !item.seeded && item.by.trim() !== ""
          ? workStarted("set", item.by, item.createdAt, yield* ownerZone(orgId))
          : undefined;
      return {
        receipt: workReceipt(
          action,
          item.name,
          undefined,
          item.checkIn ? "Check-ins" : "Scheduled",
          turnedOn,
        ),
      };
    }),
  );
}, Effect.mapError(failure));

/** What a figure call did and what the person sees, so the reply needs nothing in its place. */
const shownLine = (what: "chart" | "page" | "figure", inReply: boolean) =>
  inReply
    ? `Made. The ${what} shows under your reply; to show it elsewhere in the reply, copy its figure line there exactly, on a line of its own.`
    : `Posted. The ${what} is in the chat now, as its own message.`;

// Kin's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(KinLeadToolkit, {
  kin_leads: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.leads")(function* () {
      return yield* (yield* KinHandoff).leads(yield* McpInvocationContext);
    }),
  ),
  kin_computer: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.computer")(function* () {
      return yield* readKinComputer(yield* resolveLead(yield* McpInvocationContext));
    }, Effect.mapError(failure)),
  ),
  kin_why_read: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.whyRead")(function* (input) {
      return yield* readWhy(yield* resolveLead(yield* McpInvocationContext), input);
    }, Effect.mapError(failure)),
  ),
  people_read: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.peopleRead")(function* () {
      return yield* readPeople(yield* resolveLead(yield* McpInvocationContext));
    }, Effect.mapError(failure)),
  ),
  people_update: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.peopleUpdate")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "people_update", input);
      return yield* updatePeople(lead, input);
    }, Effect.mapError(failure)),
  ),
  away_set: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.awaySet")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "away_set", input);
      return yield* setAway(lead, input);
    }, Effect.mapError(failure)),
  ),
  agent_update: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.agentUpdate")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "agent_update", input);
      return yield* updateAgent(lead, input);
    }, Effect.mapError(failure)),
  ),
  kin_hand_off: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.handOff")(function* (input) {
      return yield* (yield* KinHandoff).handOff(yield* McpInvocationContext, input);
    }),
  ),
  kin_take_private: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.takePrivate")(function* (input) {
      return yield* (yield* KinHandoff).takePrivate(yield* McpInvocationContext, input);
    }),
  ),
  kin_relay: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.relay")(function* (input) {
      const { postTo } = yield* KinLevelGate;
      const bridge = yield* Effect.serviceOption(KinReplyBridge);
      return yield* (yield* KinHandoff).relay(
        yield* McpInvocationContext,
        input,
        postTo,
        Option.getOrUndefined(bridge)?.recordRelayAttempt,
      );
    }),
  ),
  kin_ask: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.ask")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* inAskTurn(lead, "kin_ask", input, (lead, chatId) =>
        askQuestion(lead, chatId, input),
      );
    }, Effect.mapError(failure)),
  ),
  kin_chart: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.chart")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new KinChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      // An identical call in the same wake-up is a retry and returns the same card.
      const key = sha256Hex(stableStringify(input));
      const result = yield* (yield* KinLevelGate).chart(
        { ...lead, wakeupId },
        {
          ...input,
          chatId: lane.value.chatId,
          clientMessageId: `kin-chart:${wakeupId}:${key.slice(0, 32)}`,
          intent: lane.value.mode === "reply" ? "answer" : "evidence",
        },
      );
      return "figure" in result
        ? { ...result, next: shownLine("chart", true) }
        : {
            widgetId: result.widgetId,
            messageId: result.messageId,
            next: shownLine("chart", false),
          };
    }, Effect.mapError(failure)),
  ),
  kin_ui: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.ui")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new KinChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      const compiled = yield* compileUi(input.program);
      // An identical figure in the same wake-up is a retry and returns the same figure line.
      const key = sha256Hex(stableStringify(compiled.program));
      const { figure } = yield* (yield* KinLevelGate).ui(
        { ...lead, wakeupId },
        {
          chatId: lane.value.chatId,
          clientMessageId: `kin-ui:${wakeupId}:${key.slice(0, 32)}`,
          program: compiled.program,
          literals: compiled.literals,
        },
      );
      return { figure, next: shownLine("figure", true) };
    }, Effect.mapError(failure)),
  ),
  kin_visual: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.visual")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new KinChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      const page = {
        title: input.title,
        html: input.html,
        ...(input.height === undefined ? {} : { height: input.height }),
      };
      const key = sha256Hex(stableStringify(page));
      const result = yield* (yield* KinLevelGate).visual(
        { ...lead, wakeupId },
        {
          ...page,
          chatId: lane.value.chatId,
          clientMessageId: `kin-visual:${wakeupId}:${key.slice(0, 32)}`,
          intent: lane.value.mode === "reply" ? "answer" : "evidence",
        },
      );
      return "figure" in result
        ? { ...result, next: shownLine("page", true) }
        : {
            widgetId: result.widgetId,
            messageId: result.messageId,
            next: shownLine("page", false),
          };
    }, pageFailed),
  ),
  kin_send: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.send")(
      function* (input) {
        const notRunning =
          input.level === "update"
            ? new KinChatError({ reason: "invalid_state", message: UPDATE_REFUSALS["not running"] })
            : new KinReplySendError({ reason: "not running" });
        const bridge = yield* Effect.serviceOption(KinReplyBridge);
        if (Option.isNone(bridge)) return yield* notRunning;
        const lead = yield* resolveLead(yield* McpInvocationContext).pipe(
          Effect.mapError(() => notRunning),
        );
        const { orgId } = lead;
        const wakeupId = KinWakeupId.make(lead.wakeupId);
        const { files = [], ...words } = input;
        if (files.length === 0)
          return yield* bridge.value.send({
            ...words,
            orgId,
            wakeupId,
          });
        if (input.level === "update" || input.level === "check_in")
          return yield* new KinChatError({
            reason: "invalid_state",
            message: "Nothing was sent: files go with your reply, now or quiet.",
          });
        const lane = yield* laneFor({ orgId, agentId: lead.agentId, wakeupId });
        if (Option.isNone(lane)) return yield* notRunning;
        const services = Option.getOrThrow((yield* KinServer).services);
        const prepared = yield* prepareSendFiles(
          lead,
          files,
          yield* chatPeople(orgId, lane.value.chatId),
        ).pipe(Effect.provideContext(services));
        return yield* bridge.value.send({
          ...words,
          orgId,
          wakeupId,
          requestedFileIds: prepared.files.map((one) => one.id),
          prepareAttachments: () =>
            prepared.copy().pipe(
              Effect.provideContext(services),
              Effect.mapError((error) =>
                isKinChatError(error)
                  ? error
                  : new KinChatError({
                      reason: "unavailable",
                      message: "Files can't be sent now.",
                    }),
              ),
            ),
        });
      },
      Effect.mapError(
        (error) => new KinChatError({ reason: "invalid_state", message: error.message }),
      ),
    ),
  ),
  kin_skip: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.skip")(
      function* (input) {
        const notRunning = new KinReplySkipError({ reason: "not running" });
        const bridge = yield* Effect.serviceOption(KinReplyBridge);
        if (Option.isNone(bridge)) return yield* notRunning;
        const { orgId, wakeupId } = yield* resolveLead(yield* McpInvocationContext).pipe(
          Effect.mapError(() => notRunning),
        );
        return yield* bridge.value.skip({
          ...(input.note === undefined ? {} : { note: capText(input.note, 280) }),
          orgId,
          wakeupId: KinWakeupId.make(wakeupId),
        });
      },
      Effect.mapError(
        (error) => new KinChatError({ reason: "invalid_state", message: error.message }),
      ),
    ),
  ),
  kin_react: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.react")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new KinChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      return yield* (yield* KinLevelGate).react(
        { ...lead, wakeupId },
        { ...input, chatId: lane.value.chatId },
      );
    }, Effect.mapError(failure)),
  ),
  message_withdraw: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.messageWithdraw")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const services = Option.getOrThrow((yield* KinServer).services);
      const chatId = yield* OwnMessages.chatOfMessage(lead.orgId, input.messageId).pipe(
        Effect.provideContext(services),
      );
      if (chatId === undefined)
        return yield* new KinChatError({
          reason: "not_found",
          message: OwnMessages.OWN_MESSAGE_REFUSALS.unknown,
        });
      const withdrawn = yield* Context.get(services, KinLevelGate).amend(
        { ...lead, wakeupId },
        chatId,
        OwnMessages.withdrawOwn(
          { ...lead, ...input, now: yield* Clock.currentTimeMillis },
          Context.get(services, KinChatService),
          Context.get(services, KinEventQueue),
        ).pipe(Effect.provideContext(services), Effect.mapError(failure)),
      );
      // Its chat's banner shows the words still unread there, quietly, or goes.
      yield* Context.get(services, KinPushSender).notify({
        _tag: "restate",
        orgId: lead.orgId,
        chatId,
        messageId: input.messageId,
      });
      return withdrawn;
    }, Effect.mapError(failure)),
  ),
  message_replace: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.messageReplace")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = KinWakeupId.make(lead.wakeupId);
      const services = Option.getOrThrow((yield* KinServer).services);
      const chatId = yield* OwnMessages.chatOfMessage(lead.orgId, input.messageId).pipe(
        Effect.provideContext(services),
      );
      if (chatId === undefined)
        return yield* new KinChatError({
          reason: "not_found",
          message: OwnMessages.OWN_MESSAGE_REFUSALS.unknown,
        });
      const { changed, ...replaced } = yield* Context.get(services, KinLevelGate).amend(
        { ...lead, wakeupId },
        chatId,
        OwnMessages.replaceOwn({ ...lead, ...input, now: yield* Clock.currentTimeMillis }).pipe(
          Effect.provideContext(services),
          Effect.mapError(failure),
        ),
      );
      // The banner showing it takes the new words quietly, never a new ring.
      if (changed)
        yield* Context.get(services, KinPushSender).notify({
          _tag: "restate",
          orgId: lead.orgId,
          chatId,
          messageId: input.messageId,
        });
      return replaced;
    }, Effect.mapError(failure)),
  ),
  memory_search: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.search")(function* (input) {
      return yield* (yield* LeadMemory).search(yield* McpInvocationContext, input);
    }),
  ),
  memory_read: McpToolAccess.reads(
    Effect.fn("KinLeadToolkit.read")(function* (input) {
      return yield* (yield* LeadMemory).read(yield* McpInvocationContext, input);
    }),
  ),
  memory_write: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.write")(function* (input) {
      return yield* (yield* LeadMemory).write(yield* McpInvocationContext, input);
    }),
  ),
  memory_label: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.label")(function* (input) {
      return yield* (yield* LeadMemory).label(yield* McpInvocationContext, input);
    }),
  ),
  kin_defer: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.defer")(function* (input) {
      return yield* (yield* LeadMemory).defer(yield* McpInvocationContext, input);
    }),
  ),
  mail_rule: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.mailRule")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* proposeMailRule(lead, input);
    }, Effect.mapError(failure)),
  ),
  kin_schedule: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.schedule")(function* (input) {
      return yield* (yield* LeadMemory).schedule(yield* McpInvocationContext, input);
    }),
  ),
  kin_schedule_control: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.scheduleControl")(function* (input) {
      return yield* controlSchedule(yield* McpInvocationContext, input);
    }),
  ),
  kin_cancel: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.cancel")(function* (input) {
      return yield* (yield* LeadMemory).cancel(yield* McpInvocationContext, input);
    }),
  ),
  kin_journal: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.journal")(function* (input) {
      return yield* (yield* LeadMemory).journal(yield* McpInvocationContext, input);
    }),
  ),
  kin_github_comment: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubComment")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* postIssueComment(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
  kin_github_review: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubReview")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "kin_github_review", input);
      const asOwner = yield* postReview(lead, input).pipe(Effect.provide(ghApiLayer));
      if (asOwner !== undefined) return asOwner;
      return yield* new KinChatError({
        reason: "unavailable",
        message: "GitHub isn't connected. The owner connects it in Settings, Connections.",
      });
    }, Effect.mapError(failure)),
  ),
  kin_github_diff: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubDiff")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "kin_github_diff", input);
      return yield* readReviewDiff(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
  kin_github_read: McpToolAccess.readsAsCaller(
    Effect.fn("KinLeadToolkit.githubRead")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* readRepo(lead, input);
    }, Effect.mapError(failure)),
  ),
  kin_github_review_ask: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubReviewAsk")(function* (input) {
      const services = Option.getOrThrow((yield* KinServer).services);
      return yield* askReview(yield* McpInvocationContext, input).pipe(
        Effect.provide(ghApiLayer),
        Effect.provideService(KinEventQueue, Context.get(services, KinEventQueue)),
        Effect.provideService(KinChatService, Context.get(services, KinChatService)),
      );
    }, Effect.mapError(failure)),
  ),
  kin_github_watch: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubWatch")(
      function* (input) {
        const lead = yield* resolveLead(yield* McpInvocationContext);
        yield* admitted(lead, "kin_github_watch", input);
        const app = yield* gitHubApp;
        const state = Option.isSome(app) ? yield* app.value.state() : ({ _tag: "none" } as const);
        const repos = withAgentsAs(yield* repoList(lead.orgId), state);
        if (input.repo === undefined) {
          const accounts = (yield* agentsView(app, lead.orgId)).accounts;
          return {
            repos: repos.slice(0, 100),
            ...(accounts === undefined ? {} : { appAccounts: accounts }),
          };
        }
        const named = input.repo.toLowerCase();
        if (yield* isMemoryRepo(named))
          return yield* new KinChatError({
            reason: "not_allowed",
            message:
              "That is Avalon Flow's memory repo. Avalon Flow never watches it: its own memory PRs would wake an agent for every memory write.",
          });
        if (!repos.some((repo) => repo.repo.toLowerCase() === named))
          return yield* new KinChatError({
            reason: "not_found",
            message:
              "Avalon Flow doesn't watch that repo: it isn't the owner's or their organisations', or GitHub isn't connected.",
          });
        if (
          (input.agentId !== undefined && input.agentId !== null) ||
          (input.notifyChatId !== undefined && input.notifyChatId !== null)
        ) {
          const sql = yield* SqlClient.SqlClient;
          if (input.agentId !== undefined && input.agentId !== null) {
            const [targetLead] = yield* sql`SELECT 1 FROM kin_leads l
              JOIN kin_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
              WHERE l.org_id = ${lead.orgId} AND l.agent_id = ${input.agentId} LIMIT 1`;
            if (targetLead === undefined)
              return yield* new KinChatError({
                reason: "not_found",
                message: "That agent doesn't exist or is retired.",
              });
          }
          if (input.notifyChatId !== undefined && input.notifyChatId !== null) {
            const [targetChat] = yield* sql`SELECT 1 FROM kin_chats
              WHERE org_id = ${lead.orgId} AND chat_id = ${input.notifyChatId} AND archived_at IS NULL LIMIT 1`;
            if (targetChat === undefined)
              return yield* new KinChatError({
                reason: "not_found",
                message: "That chat doesn't exist or is archived.",
              });
          }
        }
        const changed =
          input.watch === undefined &&
          input.mentions === undefined &&
          input.triage === undefined &&
          input.agentId === undefined &&
          input.notifyMode === undefined &&
          input.notifyChatId === undefined
            ? repos
            : yield* setRepo(
                {
                  orgId: lead.orgId,
                  repo: named,
                  ...(input.watch === undefined ? {} : { watched: input.watch }),
                  ...(input.mentions === undefined ? {} : { mentions: input.mentions }),
                  ...(input.triage === undefined ? {} : { triage: input.triage }),
                  ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
                  ...(input.notifyMode === undefined ? {} : { notifyMode: input.notifyMode }),
                  ...(input.notifyChatId === undefined ? {} : { notifyChatId: input.notifyChatId }),
                },
                yield* Clock.currentTimeMillis,
              );
        return {
          repos: changed.filter((repo) => repo.repo.toLowerCase() === named),
        };
      },
      Effect.catchTags({ SqlError: () => Effect.fail(failure(undefined)) }),
      Effect.mapError(failure),
    ),
  ),
  kin_github_link: McpToolAccess.actsAsCaller(
    Effect.fn("KinLeadToolkit.githubLink")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "kin_github_link", input);
      return yield* linkGithubItem(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
});
