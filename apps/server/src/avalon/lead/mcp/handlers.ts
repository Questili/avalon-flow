import { outsideStamp } from "../OutsideContent.ts";
import { holdAsked, ON_THEIR_CARD } from "../../widgets/askedCard.ts";
import { controlItem } from "../../widgets/askedRun.ts";
import { holds } from "../../people/handoverRows.ts";
import { CodingAgentCall } from "../../work/keyCall.ts";
import * as SqlClient from "effect/sql/SqlClient";
import type { McpInvocationScope } from "../../../mcp/McpInvocationContext.ts";
import { ownTypedTurn } from "../awaySet.ts";
import { chooseWork, workReceipt, workStarted, type WorkControl } from "../workControl.ts";
import { ownerZone } from "../../work/recordRows.ts";
import { AvalonScheduled } from "../../scheduled/AvalonScheduled.ts";
import { sha256Hex } from "../../shortHash.ts";
import { capText, quoteLine } from "../../text.ts";
import { UPDATE_REFUSALS } from "../../reply/turnVoice.ts";
import { AvalonChatError, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import {
  AVALON_VISUAL_MAX_BYTES,
  avalonVisualPageRefusal,
  readAvalonVisualPage,
} from "@t3tools/shared/avalonVisual";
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
import { agentsView, gitHubApp } from "../../github/AvalonGitHubApp.ts";
import { isMemoryRepo, repoList, setRepo } from "../../github/githubWatchStore.ts";
import { linkGithubItem } from "../../github/githubLink.ts";
import { postIssueComment } from "../../github/boundIssue.ts";
import { readRepo } from "../../github/repoRead.ts";
import { askReview, postReview, readReviewDiff } from "../../github/reviewAsk.ts";
import { toolRefusal } from "../SharedTools.ts";
import {
  AvalonReplyBridge,
  AvalonReplySendError,
  AvalonReplySkipError,
} from "../../reply/AvalonReplyBridge.ts";
import { laneFor } from "../../reply/replyLane.ts";
import { proposeMailRule } from "../../arrivals/proposeMailRule.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { chatPeople, prepareSendFiles } from "../../files/chatFiles.ts";
import { pageFor } from "../../chat/htmlRefs.ts";
import { AvalonServer } from "../../AvalonServer.ts";
import { askQuestion, askRecipient, inAskTurn } from "../../questions/askTool.ts";
import { AvalonHandoff } from "../Handoff.ts";
import { AvalonEventQueue } from "../AvalonEventQueue.ts";
import { AvalonLevelGate } from "../LevelGate.ts";
import { LeadMemory, resolveLead } from "../LeadMemory.ts";
import { readPeople } from "../peopleRead.ts";
import { readAvalonComputer } from "../../host/agentRead.ts";
import { readWhy } from "../../agentReasons/agentRead.ts";
import { updatePeople } from "../peopleUpdate.ts";
import { setAway } from "../awaySet.ts";
import { updateAgent } from "../agentUpdate.ts";
import * as OwnMessages from "../../chat/ownMessages.ts";
import { AvalonPushSender } from "../../push/AvalonPushSender.ts";
import type { VisualInput } from "../../widgets/visualCard.ts";
import { AvalonLeadToolkit } from "./tools.ts";

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." });

/** A page that couldn't be made: the turn's text may stand in for it (`AvalonReplyBridge.send`). */
const pageFailed = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError(() =>
      Effect.gen(function* () {
        const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
        const thread = (yield* McpInvocationContext).thread;
        if (Option.isSome(bridge) && thread !== undefined)
          yield* bridge.value.pageFailed(thread.threadId);
      }),
    ),
    Effect.mapError(failure),
  );

/** A new question to the person in this turn's own chat, held once for words of theirs it hasn't read. */
const heldAsk = Effect.fn("AvalonLeadToolkit.heldAsk")(
  function* (
    caller: Effect.Success<ReturnType<typeof resolveLead>>,
    input: { readonly question?: string | undefined; readonly to?: string | undefined },
  ) {
    const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
    if (Option.isNone(bridge) || input.question === undefined) return undefined;
    const lead = { ...caller, wakeupId: AvalonWakeupId.make(caller.wakeupId) };
    const lane = yield* laneFor(lead);
    if (Option.isNone(lane)) return undefined;
    const { target, direct } = yield* askRecipient(lead, lane.value.chatId, input.to, false);
    return target === direct ? yield* bridge.value.holdAsk(lead) : undefined;
  },
  // The ask itself says why it can't go.
  Effect.orElseSucceed(() => undefined),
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
        : Effect.fail(new AvalonChatError({ reason: "not_allowed", message })),
    ),
  );

const CONTROL_CARD = {
  pause: { asks: "Pause", line: "It stops until you resume it", done: "Paused", now: "is paused." },
  resume: {
    asks: "Resume",
    line: "It runs on its times again",
    done: "Resumed",
    now: "runs on its times again.",
  },
  runNow: {
    asks: "Run now",
    line: "It runs once now, and its times stay",
    done: "Started",
    now: "runs now.",
  },
} as const;

export const controlSchedule = Effect.fn("AvalonLeadToolkit.controlSchedule")(function* (
  scope: McpInvocationScope,
  input: typeof WorkControl.Type,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const lead = yield* resolveLead(scope);
      yield* admitted(lead, "avalon_schedule_control", input);
      const typed = yield* ownTypedTurn(lead);
      if (!typed || (yield* CodingAgentCall) !== undefined)
        return yield* new AvalonChatError({
          reason: "not_allowed",
          message: "Ask me in your own chat to change a schedule.",
        });
      const { orgId } = lead;
      const person = { _tag: "person" as const, orgId, personId: typed.personId };
      const service = yield* AvalonScheduled;
      const choices = yield* service.targets(person);
      const target = choices.find(({ itemId }) => itemId === input.target)?.id ?? input.target;
      const item = yield* chooseWork(target, choices).pipe(
        Effect.mapError((error) =>
          isAvalonChatError(error) && error.reason === "not_found"
            ? new AvalonChatError({
                reason: "not_found",
                message: "No schedule or check-in matches that.",
              })
            : error,
        ),
      );
      const { action } = input;
      const stamp = yield* outsideStamp(lead);
      const settled = action === "pause" ? item.paused : action === "resume" && !item.paused;
      if (stamp !== undefined && !settled && !(action === "runNow" && item.waiting)) {
        const may = item.checkIn
          ? yield* holds(orgId, typed.personId, "agents")
          : (yield* service.get(person, { orgId, id: item.id })).item.can[action];
        if (!may)
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message: `They can't do that to “${item.name}”: it is ${item.by}'s, or paused by an owner.`,
          });
        const card = CONTROL_CARD[action];
        yield* holdAsked(lead, {
          personId: typed.personId,
          subject: `schedule:${item.itemId}`,
          question: `${card.asks} ${quoteLine(item.name, 120)}?`,
          lines: item.by.trim() === "" ? [] : [`Set by ${item.by}.`],
          yes: { label: card.asks, line: card.line },
          no: { label: "Not now", line: "Leave it as it is" },
          does: { do: "schedule", itemId: item.itemId, action },
          done: { title: card.done, text: `${quoteLine(item.name, 120)} ${card.now}` },
          kept: { title: "Left as it is", text: "Nothing changed." },
        });
        return { receipt: ON_THEIR_CARD };
      }
      if (!settled) yield* controlItem(person, item, action);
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
const shownLine = (what: "chart" | "page", inReply: boolean) =>
  inReply
    ? `Made. The ${what} shows under your reply; to show it elsewhere in the reply, copy its figure line there exactly, on a line of its own.`
    : `Posted. The ${what} is in the chat now, as its own message.`;

const drawPage = Effect.fn("AvalonLeadToolkit.visual")(function* (
  input: VisualInput,
  sentences: ReadonlySet<string> | undefined,
) {
  const lead = yield* resolveLead(yield* McpInvocationContext);
  const wakeupId = AvalonWakeupId.make(lead.wakeupId);
  const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
  if (Option.isNone(lane))
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Avalon Flow record not found.",
    });
  const people = yield* chatPeople(lead.orgId, lane.value.chatId);
  const { names, ...written } = yield* pageFor(lead.orgId, people, input);
  const page = {
    title: written.title,
    html: written.html,
    ...(input.height === undefined ? {} : { height: input.height }),
  };
  const key = sha256Hex(stableStringify(page));
  const result = yield* (yield* AvalonLevelGate).visual(
    { ...lead, wakeupId },
    {
      ...page,
      names,
      chatId: lane.value.chatId,
      clientMessageId: `${STORED_ID.visual}${wakeupId}:${key.slice(0, 32)}`,
      intent: lane.value.mode === "reply" ? "answer" : "evidence",
    },
  );
  const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
  const thread = (yield* McpInvocationContext).thread;
  if (sentences !== undefined && Option.isSome(bridge) && thread !== undefined)
    yield* bridge.value.pageMade(thread.threadId, sentences);
  return "figure" in result
    ? { ...result, next: shownLine("page", true) }
    : {
        widgetId: result.widgetId,
        messageId: result.messageId,
        next: shownLine("page", false),
      };
}, pageFailed);

// Avalon's service checks the persisted lead and wake-up, rather than T3 thread-control grants.
export const handlers = McpToolAccess.toLayer(AvalonLeadToolkit, {
  avalon_leads: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.leads")(function* () {
      return yield* (yield* AvalonHandoff).leads(yield* McpInvocationContext);
    }),
  ),
  avalon_computer: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.computer")(function* () {
      return yield* readAvalonComputer(yield* resolveLead(yield* McpInvocationContext));
    }, Effect.mapError(failure)),
  ),
  avalon_why_read: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.whyRead")(function* (input) {
      return yield* readWhy(yield* resolveLead(yield* McpInvocationContext), input);
    }, Effect.mapError(failure)),
  ),
  people_read: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.peopleRead")(function* () {
      return yield* readPeople(yield* resolveLead(yield* McpInvocationContext));
    }, Effect.mapError(failure)),
  ),
  people_update: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.peopleUpdate")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "people_update", input);
      return yield* updatePeople(lead, input);
    }, Effect.mapError(failure)),
  ),
  away_set: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.awaySet")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "away_set", input);
      return yield* setAway(lead, input);
    }, Effect.mapError(failure)),
  ),
  agent_update: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.agentUpdate")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "agent_update", input);
      return yield* updateAgent(lead, input);
    }, Effect.mapError(failure)),
  ),
  avalon_hand_off: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.handOff")(function* (input) {
      return yield* (yield* AvalonHandoff).handOff(yield* McpInvocationContext, input);
    }),
  ),
  avalon_take_private: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.takePrivate")(function* (input) {
      return yield* (yield* AvalonHandoff).takePrivate(yield* McpInvocationContext, input);
    }),
  ),
  avalon_relay: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.relay")(function* (input) {
      const { postTo } = yield* AvalonLevelGate;
      const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
      return yield* (yield* AvalonHandoff).relay(
        yield* McpInvocationContext,
        input,
        postTo,
        Option.getOrUndefined(bridge)?.recordRelayAttempt,
      );
    }),
  ),
  avalon_ask: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.ask")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const held = yield* heldAsk(lead, input);
      if (held !== undefined)
        return yield* new AvalonChatError({ reason: "invalid_state", message: held });
      return yield* inAskTurn(lead, "avalon_ask", input, (lead, chatId) =>
        askQuestion(lead, chatId, input),
      );
    }, Effect.mapError(failure)),
  ),
  avalon_chart: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.chart")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = AvalonWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      // An identical call in the same wake-up is a retry and returns the same card.
      const key = sha256Hex(stableStringify(input));
      const result = yield* (yield* AvalonLevelGate).chart(
        { ...lead, wakeupId },
        {
          ...input,
          chatId: lane.value.chatId,
          clientMessageId: `${STORED_ID.chart}${wakeupId}:${key.slice(0, 32)}`,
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
  avalon_visual: McpToolAccess.actsAsCaller((input) => {
    // `visualPage` answers for an empty or oversized page.
    const text =
      input.html.trim() === "" || input.html.length > AVALON_VISUAL_MAX_BYTES
        ? undefined
        : readAvalonVisualPage(input.html);
    const refusal = text === undefined ? undefined : avalonVisualPageRefusal(text);
    // Not `pageFailed`: a page to trim is still owed, so the turn's text can't stand in for it yet.
    return refusal === undefined
      ? drawPage(input, text?.sentences)
      : Effect.fail(new AvalonChatError({ reason: "invalid_state", message: refusal }));
  }),
  avalon_send: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.send")(
      function* (input) {
        const notRunning =
          input.level === "update"
            ? new AvalonChatError({
                reason: "invalid_state",
                message: UPDATE_REFUSALS["not running"],
              })
            : new AvalonReplySendError({ reason: "not running" });
        const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
        if (Option.isNone(bridge)) return yield* notRunning;
        const lead = yield* resolveLead(yield* McpInvocationContext).pipe(
          Effect.mapError(() => notRunning),
        );
        const { orgId } = lead;
        const wakeupId = AvalonWakeupId.make(lead.wakeupId);
        const { files = [], ...words } = input;
        if (files.length === 0)
          return yield* bridge.value.send({
            ...words,
            orgId,
            wakeupId,
          });
        if (input.level === "update" || input.level === "check_in")
          return yield* new AvalonChatError({
            reason: "invalid_state",
            message: "Nothing was sent: files go with your reply, now or quiet.",
          });
        const lane = yield* laneFor({ orgId, agentId: lead.agentId, wakeupId });
        if (Option.isNone(lane)) return yield* notRunning;
        const services = Option.getOrThrow((yield* AvalonServer).services);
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
                isAvalonChatError(error)
                  ? error
                  : new AvalonChatError({
                      reason: "unavailable",
                      message: "Files can't be sent now.",
                    }),
              ),
            ),
        });
      },
      Effect.mapError(
        (error) => new AvalonChatError({ reason: "invalid_state", message: error.message }),
      ),
    ),
  ),
  avalon_skip: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.skip")(
      function* (input) {
        const notRunning = new AvalonReplySkipError({ reason: "not running" });
        const bridge = yield* Effect.serviceOption(AvalonReplyBridge);
        if (Option.isNone(bridge)) return yield* notRunning;
        const { orgId, wakeupId } = yield* resolveLead(yield* McpInvocationContext).pipe(
          Effect.mapError(() => notRunning),
        );
        return yield* bridge.value.skip({
          ...(input.note === undefined ? {} : { note: capText(input.note, 280) }),
          orgId,
          wakeupId: AvalonWakeupId.make(wakeupId),
        });
      },
      Effect.mapError(
        (error) => new AvalonChatError({ reason: "invalid_state", message: error.message }),
      ),
    ),
  ),
  avalon_react: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.react")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = AvalonWakeupId.make(lead.wakeupId);
      const lane = yield* laneFor({ orgId: lead.orgId, agentId: lead.agentId, wakeupId });
      if (Option.isNone(lane))
        return yield* new AvalonChatError({
          reason: "not_found",
          message: "Avalon Flow record not found.",
        });
      return yield* (yield* AvalonLevelGate).react(
        { ...lead, wakeupId },
        { ...input, chatId: lane.value.chatId },
      );
    }, Effect.mapError(failure)),
  ),
  message_withdraw: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.messageWithdraw")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = AvalonWakeupId.make(lead.wakeupId);
      const services = Option.getOrThrow((yield* AvalonServer).services);
      const chatId = yield* OwnMessages.chatOfMessage(lead.orgId, input.messageId).pipe(
        Effect.provideContext(services),
      );
      if (chatId === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: OwnMessages.OWN_MESSAGE_REFUSALS.unknown,
        });
      const withdrawn = yield* Context.get(services, AvalonLevelGate).amend(
        { ...lead, wakeupId },
        chatId,
        OwnMessages.withdrawOwn(
          { ...lead, ...input, now: yield* Clock.currentTimeMillis },
          Context.get(services, AvalonChatService),
          Context.get(services, AvalonEventQueue),
        ).pipe(Effect.provideContext(services), Effect.mapError(failure)),
      );
      // Its chat's banner shows the words still unread there, quietly, or goes.
      yield* Context.get(services, AvalonPushSender).notify({
        _tag: "restate",
        orgId: lead.orgId,
        chatId,
        messageId: input.messageId,
      });
      return withdrawn;
    }, Effect.mapError(failure)),
  ),
  message_replace: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.messageReplace")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      const wakeupId = AvalonWakeupId.make(lead.wakeupId);
      const services = Option.getOrThrow((yield* AvalonServer).services);
      const chatId = yield* OwnMessages.chatOfMessage(lead.orgId, input.messageId).pipe(
        Effect.provideContext(services),
      );
      if (chatId === undefined)
        return yield* new AvalonChatError({
          reason: "not_found",
          message: OwnMessages.OWN_MESSAGE_REFUSALS.unknown,
        });
      const { changed, ...replaced } = yield* Context.get(services, AvalonLevelGate).amend(
        { ...lead, wakeupId },
        chatId,
        OwnMessages.replaceOwn({ ...lead, ...input, now: yield* Clock.currentTimeMillis }).pipe(
          Effect.provideContext(services),
          Effect.mapError(failure),
        ),
      );
      // The banner showing it takes the new words quietly, never a new ring.
      if (changed)
        yield* Context.get(services, AvalonPushSender).notify({
          _tag: "restate",
          orgId: lead.orgId,
          chatId,
          messageId: input.messageId,
        });
      return replaced;
    }, Effect.mapError(failure)),
  ),
  memory_search: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.search")(function* (input) {
      return yield* (yield* LeadMemory).search(yield* McpInvocationContext, input);
    }),
  ),
  memory_read: McpToolAccess.reads(
    Effect.fn("AvalonLeadToolkit.read")(function* (input) {
      return yield* (yield* LeadMemory).read(yield* McpInvocationContext, input);
    }),
  ),
  memory_write: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.write")(function* (input) {
      return yield* (yield* LeadMemory).write(yield* McpInvocationContext, input);
    }),
  ),
  memory_label: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.label")(function* (input) {
      return yield* (yield* LeadMemory).label(yield* McpInvocationContext, input);
    }),
  ),
  avalon_defer: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.defer")(function* (input) {
      return yield* (yield* LeadMemory).defer(yield* McpInvocationContext, input);
    }),
  ),
  mail_rule: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.mailRule")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* proposeMailRule(lead, input);
    }, Effect.mapError(failure)),
  ),
  avalon_schedule: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.schedule")(function* (input) {
      return yield* (yield* LeadMemory).schedule(yield* McpInvocationContext, input);
    }),
  ),
  avalon_schedule_control: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.scheduleControl")(function* (input) {
      return yield* controlSchedule(yield* McpInvocationContext, input);
    }),
  ),
  avalon_cancel: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.cancel")(function* (input) {
      return yield* (yield* LeadMemory).cancel(yield* McpInvocationContext, input);
    }),
  ),
  avalon_journal: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.journal")(function* (input) {
      return yield* (yield* LeadMemory).journal(yield* McpInvocationContext, input);
    }),
  ),
  avalon_github_comment: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubComment")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* postIssueComment(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
  avalon_github_review: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubReview")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "avalon_github_review", input);
      const asOwner = yield* postReview(lead, input).pipe(Effect.provide(ghApiLayer));
      if (asOwner !== undefined) return asOwner;
      return yield* new AvalonChatError({
        reason: "unavailable",
        message: "GitHub isn't connected. The owner connects it in Settings, Connections.",
      });
    }, Effect.mapError(failure)),
  ),
  avalon_github_diff: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubDiff")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "avalon_github_diff", input);
      return yield* readReviewDiff(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
  avalon_github_read: McpToolAccess.readsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubRead")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      return yield* readRepo(lead, input);
    }, Effect.mapError(failure)),
  ),
  avalon_github_review_ask: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubReviewAsk")(function* (input) {
      const services = Option.getOrThrow((yield* AvalonServer).services);
      return yield* askReview(yield* McpInvocationContext, input).pipe(
        Effect.provide(ghApiLayer),
        Effect.provideService(AvalonEventQueue, Context.get(services, AvalonEventQueue)),
        Effect.provideService(AvalonChatService, Context.get(services, AvalonChatService)),
      );
    }, Effect.mapError(failure)),
  ),
  avalon_github_watch: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubWatch")(
      function* (input) {
        const lead = yield* resolveLead(yield* McpInvocationContext);
        yield* admitted(lead, "avalon_github_watch", input);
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
          return yield* new AvalonChatError({
            reason: "not_allowed",
            message:
              "That is Avalon Flow's memory repo. Avalon Flow never watches it: its own memory PRs would wake an agent for every memory write.",
          });
        if (!repos.some((repo) => repo.repo.toLowerCase() === named))
          return yield* new AvalonChatError({
            reason: "not_found",
            message:
              "Avalon Flow doesn't watch that repo: it isn't the owner's or their organisations', or GitHub isn't connected.",
          });
        if (input.agentId !== undefined && input.agentId !== null) {
          const sql = yield* SqlClient.SqlClient;
          const [targetLead] = yield* sql`SELECT 1 FROM avalon_leads l
              JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
              WHERE l.org_id = ${lead.orgId} AND l.agent_id = ${input.agentId} LIMIT 1`;
          if (targetLead === undefined)
            return yield* new AvalonChatError({
              reason: "not_found",
              message: "That agent doesn't exist or is retired.",
            });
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
  avalon_github_link: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonLeadToolkit.githubLink")(function* (input) {
      const lead = yield* resolveLead(yield* McpInvocationContext);
      yield* admitted(lead, "avalon_github_link", input);
      return yield* linkGithubItem(lead, input).pipe(Effect.provide(ghApiLayer));
    }, Effect.mapError(failure)),
  ),
});
