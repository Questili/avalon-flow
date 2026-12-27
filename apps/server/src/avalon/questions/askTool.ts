import { capText } from "../text.ts";
import {
  AVALON_ASK_BLOCKS_VERSION,
  AvalonChatError,
  AvalonWakeupId,
  type AvalonAskButton,
  type AvalonAskBlocks,
  type AvalonChatId,
  type AvalonPersonId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { confinedAsker, privateTo } from "../connections/privateTurn.ts";
import { mayReadChat, SHARED_REFUSAL, turnAsker } from "../lead/Audience.ts";
import { AvalonEventQueue } from "../lead/AvalonEventQueue.ts";
import type { resolveLead } from "../lead/LeadMemory.ts";
import { AvalonLevelGate } from "../lead/LevelGate.ts";
import { markChatAttachments, outsideStamp } from "../lead/OutsideContent.ts";
import { outsideBar, ownFilesNamed } from "../lead/ownFiles.ts";
import { refuseOutsideWords } from "./answerFromWords.ts";
import * as Reach from "../lead/Reach.ts";
import { toolAdmitted } from "../lead/SharedTools.ts";
import { holds } from "../people/handoverRows.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { laneFor } from "../reply/replyLane.ts";
import {
  choiceCardState,
  readAs,
  type AskResult,
  type LeadAskInput,
} from "../widgets/choiceCard.ts";
import { askedBuildIn } from "../spaceEngine/build/askedBuild.ts";
import { cardNamed, cardRef } from "../spaceEngine/build/ownCards.ts";
import { unreadableBy } from "../work/teamView.ts";
import { DRAFT_OPTIONS } from "./approval.ts";
import { askDraft } from "./askPerson.ts";
import { reopenAsked, turnTaskKeys } from "./cardTask.ts";
import { AvalonAsks, type Recipient } from "./AvalonAsks.ts";
import { closeQuestion, personClock, personOfChat, readQuestion } from "./openQuestions.ts";
import { namedDue } from "./rules.ts";

type Lead = Omit<Effect.Success<ReturnType<typeof resolveLead>>, "wakeupId"> & {
  readonly wakeupId: AvalonWakeupId;
};

export const refuseAsk = (message: string) =>
  new AvalonChatError({ reason: "invalid_state", message });
const denied = (message: string) => new AvalonChatError({ reason: "not_allowed", message });
const plain = (words: string) => words.trim().replace(/\.$/, "").toLowerCase();
const NO_ACTION = "An answer changes nothing on its own: change a record with space_do.";
const missingAsk = () => refuseAsk("No open ask of yours matches; use an id from Waiting.");
const isChatError = Schema.is(AvalonChatError);

export const inAskTurn = Effect.fn("AvalonAskTool.inTurn")(function* <A, E, R>(
  caller: Effect.Success<ReturnType<typeof resolveLead>>,
  tool: "avalon_ask",
  input: unknown,
  change: (lead: Lead, chatId: AvalonChatId) => Effect.Effect<A, E, R>,
) {
  const lead = { ...caller, wakeupId: AvalonWakeupId.make(caller.wakeupId) };
  const lane = yield* laneFor(lead);
  if (Option.isNone(lane) || lane.value.quiet)
    return yield* denied("Ask in the chat that needs the answer, not from this turn.");
  const chatId = lane.value.chatId;
  const gate = yield* AvalonLevelGate;
  const services = yield* Effect.context<R | SqlClient.SqlClient>();
  return yield* gate.amend(
    lead,
    chatId,
    Effect.gen(function* () {
      if (!(yield* toolAdmitted(lead, tool, input))) return yield* denied(SHARED_REFUSAL);
      return yield* change(lead, chatId);
    }).pipe(
      Effect.mapError((error) =>
        isChatError(error)
          ? error
          : new AvalonChatError({ reason: "unavailable", message: "Avalon Flow is unavailable." }),
      ),
      Effect.provideContext(services),
    ),
  );
});

export const askRequest = (
  lead: Lead,
  askerChatId: AvalonChatId,
  to: Recipient,
  tool: "avalon_ask",
  toolInput: unknown,
) => ({
  source: "agent" as const,
  orgId: lead.orgId,
  agentId: lead.agentId,
  wakeupId: lead.wakeupId,
  askerChatId,
  to,
  clientId: tool,
  toolInput,
});

const personLabel = Effect.fn("AvalonAskTool.personLabel")(function* (
  lead: Lead,
  personId: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const [row] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${lead.orgId} AND person_id = ${personId} AND removed_at IS NULL`;
  return row?.name;
});

export const askRecipient = Effect.fn("AvalonAskTool.recipient")(function* (
  lead: Lead,
  chatId: AvalonChatId,
  to: string | undefined,
  company: boolean,
) {
  const direct = yield* personOfChat(lead.orgId, chatId);
  const source = yield* outsideStamp(lead);
  const privatePerson = yield* privateTo(lead);
  const asker = yield* confinedAsker(lead, direct);
  const confined = (yield* outsideBar(lead)) !== undefined || privatePerson !== null;

  let target: Recipient;
  if (to === undefined) {
    if (company) {
      target =
        asker === null
          ? source !== undefined && privatePerson === null
            ? { holders: "books" }
            : { level: "owner" }
          : (yield* holds(lead.orgId, asker, "books"))
            ? asker
            : { holders: "books" };
    } else if (asker !== null || direct !== undefined) {
      target = (asker ?? direct)!;
    } else {
      return yield* refuseAsk("Name one person in to, or ask the group in the chat.");
    }
  } else {
    const found = yield* personNamed(lead.orgId, to);
    if (found._tag !== "found") return yield* refuseAsk(personMiss(to, found));
    target = found.item.id;
  }

  // After outside text alone, a company card goes to an asker who may decide it, in their own chat
  // with the agent, or with no asker to the books holders, where bank-alert cards go.
  const companyCard =
    company &&
    privatePerson === null &&
    (asker === null ? typeof target !== "string" : target === asker);
  // A check-in has nobody asking: whose chat it runs in reads its reply anyway. One that read
  // somebody's own mailbox still asks no one.
  const reader = asker ?? (privatePerson === null ? direct : undefined);
  if (
    confined &&
    !companyCard &&
    (reader === undefined ||
      target !== reader ||
      direct !== reader ||
      (privatePerson !== null && privatePerson !== reader))
  ) {
    const name = reader === undefined ? undefined : yield* personLabel(lead, reader);
    return yield* denied(
      name === undefined
        ? "Not asked: put it to them in their own chat with you when they next write."
        : target === reader
          ? "Not asked: put it to " + name + " in your reply here."
          : "Not asked yet. Send it with avalon_relay instead: " +
            name +
            " gets a card here with your words, and one tap sends them.",
    );
  }
  if (typeof target === "string") {
    if (company && !(yield* holds(lead.orgId, target, "books")))
      return yield* denied("Name an owner or co-owner, or leave to out for the owners.");
    if (
      !(yield* Reach.reaches(lead.orgId, Reach.person(target), Reach.agent(lead.agentId))) ||
      (asker !== null &&
        (yield* Reach.mayReach(lead.orgId, Reach.person(asker), Reach.person(target))) ===
          "restricted")
    ) {
      return yield* denied("That person can't be reached from here; ask someone in your reach.");
    }
  }
  return { target, asker, direct };
});

type Receipt = Omit<Effect.Success<ReturnType<AvalonAsks["Service"]["open"]>>, "toldAt">;
export const askReceipt = (opened: Receipt, files = 0): typeof AskResult.Type => {
  const to = opened.where.personName;
  const owners = opened.where.ownerLevel;
  const inGroup = opened.where.inGroup;
  const where = inGroup
    ? opened.where.chatName
    : owners
      ? "the owners' Home"
      : to + "'s chat with you";
  return {
    askId: opened.askId,
    to,
    where,
    buttons: opened.buttons,
    note:
      (opened.retry ? "Already asked, unchanged: " : "Asked ") +
      to +
      " on a card" +
      (files === 0 ? "" : " with their " + (files === 1 ? "file" : files + " files")) +
      ", posted in " +
      where +
      (opened.buttons.length > 0 ? ". Its buttons: " + opened.buttons.join(", ") : "") +
      ". Its id: " +
      opened.askId +
      (inGroup
        ? owners
          ? ". Whichever owner answers, you are woken here."
          : ". Their answer wakes you here."
        : (owners
            ? ". Whichever owner answers, you are woken in your owner's chat with you"
            : ". Their answer wakes you in their chat with you") +
          "; any other chat hears only that it ended."),
  };
};

/** Takes back a card of the agent's own for a Space, as it withdraws an ask: before anyone taps. */
const closeCard = Effect.fn("AvalonAskTool.closeCard")(function* (
  lead: Lead,
  chatId: AvalonChatId,
  selector: string,
  answered: boolean,
) {
  const card = yield* cardNamed(lead.orgId, lead.agentId, chatId, selector);
  if (card === undefined) return yield* missingAsk();
  if (card._tag === "several")
    return yield* refuseAsk(`More than one card asks that; use one id: ${card.refs.join(", ")}.`);
  if (card._tag === "closed")
    return yield* refuseAsk("That card was already tapped or closed. Read what it says now.");
  if (answered)
    return yield* refuseAsk("Only a tap answers that card. Leave out answer to take it back.");
  const sql = yield* SqlClient.SqlClient;
  const [agent] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
    WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`;
  yield* (yield* AvalonChatService).closeReplaced({
    orgId: lead.orgId,
    widgetId: card.widgetId,
    outcome: { title: "Withdrawn", text: `Withdrawn by ${agent?.name ?? "the agent"}.` },
  });
  const person = yield* personOfChat(lead.orgId, chatId);
  const name = person === undefined ? undefined : yield* personLabel(lead, person);
  return {
    askId: cardRef(card.widgetId),
    to: name ?? "This chat",
    where: "this chat",
    buttons: [],
    note: `Took back "${card.question}": nothing was saved, and it takes no more taps.`,
  };
});

const closeAsk = Effect.fn("AvalonAskTool.close")(function* (
  lead: Lead,
  chatId: AvalonChatId,
  selector: string,
  answer: string | undefined,
) {
  const service = yield* AvalonAsks;
  // Before any lookup, so a refused turn learns nothing of which asks exist.
  if (answer !== undefined) yield* refuseOutsideWords(lead);
  const confined = (yield* outsideStamp(lead)) !== undefined || (yield* privateTo(lead)) !== null;
  const select = (by: "id" | "about" | "text") =>
    service.findOwn({ ...lead, by, value: selector, inChat: confined ? chatId : undefined });
  const byId = yield* select("id");
  const byKey = byId.length > 0 ? byId : yield* select("about");
  if (byKey.length === 0) {
    const legacy = yield* readQuestion(lead.orgId, selector);
    if (
      legacy?.agentId === lead.agentId &&
      legacy.state === "open" &&
      (!confined || legacy.chatId === chatId) &&
      ((yield* mayReadChat(lead, legacy.chatId)) ||
        (legacy.forChatId !== null && (yield* mayReadChat(lead, legacy.forChatId))))
    ) {
      const closed = yield* closeQuestion(
        {
          ...lead,
          questionId: legacy.questionId,
          outcome: answer === undefined ? "withdrawn" : "answered",
          answer,
          now: yield* Clock.currentTimeMillis,
        },
        yield* AvalonChatService,
        yield* AvalonEventQueue,
      );
      return {
        askId: closed.questionId,
        to: (yield* personLabel(lead, legacy.personId)) ?? "Unknown person",
        where: "Their chat with you",
        buttons: [],
        note:
          (closed.changed ? closed.note : undefined) ??
          (closed.changed &&
          answer !== undefined &&
          closed.answer !== null &&
          plain(closed.answer) !== plain(answer)
            ? "Closed " + closed.questionId + ": their own message is the answer, not your wording."
            : "Closed " + closed.questionId + "."),
      };
    }
  }
  const matches = byKey.length > 0 ? byKey : yield* select("text");
  if (matches.length === 0) return yield* closeCard(lead, chatId, selector, answer !== undefined);
  if (matches.length > 1)
    return yield* refuseAsk(
      "More than one ask matches; use one id: " + matches.map((row) => row.askId).join(", ") + ".",
    );
  const row = matches[0]!;
  if (row.ending !== null)
    return yield* refuseAsk("That ask already ended; use an open id from Waiting.");
  let recordedAnswer: string | undefined;
  if (answer === undefined) {
    if ((yield* service.withdraw({ ...lead, askId: row.askId })) !== 1) return yield* missingAsk();
  } else {
    if (row.source !== "agent")
      return yield* refuseAsk("Only a tap answers that card. Leave out answer to take it back.");
    if (row.protected === 1 || row.chatId !== chatId || (yield* turnAsker(lead)) !== row.personId)
      return yield* denied(
        "Use their reply in this ask's own chat, or leave out answer to withdraw it.",
      );
    const answered = yield* service.answer({
      ...lead,
      askId: row.askId,
      personId: row.personId,
      via: "words",
      button: "words",
      words: answer,
    });
    if ("said" in answered && answered.said !== undefined) recordedAnswer = answered.said;
  }
  const inGroup = (yield* personOfChat(lead.orgId, row.chatId)) === undefined;
  return {
    askId: row.askId,
    to: row.personName,
    where: inGroup
      ? row.chatName
      : row.recipient === "owner_level"
        ? "the owners' Home"
        : row.personName + "'s chat with you",
    buttons: [],
    note:
      answer === undefined
        ? "Withdrew " + row.askId + ": its card takes no more answers."
        : recordedAnswer !== undefined
          ? "Closed " +
            row.askId +
            ' with their words as the answer: "' +
            capText(recordedAnswer, 200) +
            '".'
          : "Closed " + row.askId + " with their words as the answer.",
  };
});

type Input = typeof LeadAskInput.Type;
const hasAction = (items: unknown) =>
  Array.isArray(items) && items.some((item: unknown) => Predicate.hasProperty(item, "action"));

const validate = (input: Input) => {
  if ("action" in input || hasAction(input.options) || hasAction(input.answers)) return NO_ACTION;
  if ("default" in input)
    return "There's no default: the ask waits for an answer, and you are woken at its day.";
  if ("options" in input) return "Put your choices in answers, not options.";
  if (input.close !== undefined)
    return Object.keys(input).some((key) => key !== "close" && key !== "answer")
      ? "To close an ask, send only close and, if they replied, answer."
      : undefined;
  if (input.answer !== undefined) return "Use answer only with close.";
  if (input.question === undefined) return "Write the question you want to ask.";
  if (
    Number(input.answers !== undefined) +
      Number(input.draft !== undefined) +
      Number(input.fill !== undefined) >
    1
  )
    return "Choose one: answers, fill, or draft.";
  if (input.other && (input.fill !== undefined || input.draft !== undefined))
    return "Use other only with a question or answers.";
  if (input.files !== undefined && input.draft !== undefined)
    return "Send files with a question, not a draft.";
  if (input.draft !== undefined && input.to === undefined)
    return "Name the owner in to to send a draft up.";
  if (input.answers?.length === 1) return "Give the card two or more answers.";
  if (input.fill?.length === 0) return "Give the card one or more fields.";
  return undefined;
};

export const askQuestion = Effect.fn("AvalonAskTool.ask")(function* (
  lead: Lead,
  chatId: AvalonChatId,
  input: Input,
) {
  const invalid = validate(input);
  if (invalid !== undefined) return yield* refuseAsk(invalid);
  if (input.close !== undefined) return yield* closeAsk(lead, chatId, input.close, input.answer);
  const asks = yield* AvalonAsks;
  const change = askedBuildIn(input.about ?? []);
  if (change !== undefined && "wrong" in change) return yield* refuseAsk(change.wrong);
  const { target, asker, direct } = yield* askRecipient(lead, chatId, input.to, false);
  if (typeof target !== "string") return yield* refuseAsk("Name one person in to.");
  if (input.draft !== undefined) {
    const draft = yield* askDraft(
      lead,
      {
        to: target,
        question: input.question!,
        detail: input.detail,
        by: input.by,
        about: input.about,
        draft: input.draft,
      },
      { chat: yield* AvalonChatService, gate: yield* AvalonLevelGate },
    );
    return {
      askId: draft.questionId,
      to: draft.to,
      where: draft.to + "'s chat with you",
      buttons: DRAFT_OPTIONS.map((one) => one.label),
      note: draft.note,
    };
  }

  const files = input.files?.length
    ? yield* ownFilesNamed(lead, chatId, yield* turnAsker(lead), input.files)
    : [];
  // A photo sent since under the same name makes it another question.
  const sent = files.length === 0 ? input : { ...input, files: files.map((file) => file.id) };
  const request = askRequest(lead, chatId, target, "avalon_ask", sent);
  const previous = yield* asks.retry(request);
  if (previous !== undefined) return askReceipt(previous);
  const taskKeys = target === asker && target === direct ? yield* turnTaskKeys(lead) : [];
  const about = input.about ?? [];
  const wordsOnly = input.fill === undefined && (input.answers?.length ?? 0) === 0;
  const options =
    input.fill !== undefined
      ? [
          {
            label: input.fill.every((field) => field.value !== undefined) ? "Use these" : "Answer",
            kind: "yes" as const,
          },
          { label: "Not now", kind: "no" as const },
        ]
      : wordsOnly
        ? [{ label: "Reply" }]
        : [
            // The words are the answer the agent reads ("Draft without them"), never just a No.
            ...(input.answers ?? []).map(({ label, kind }) => ({
              label,
              kind,
              ...(kind === "no" ? { refusal: "own_words" as const } : {}),
            })),
            ...(input.other ? [{ label: "Something else" }] : []),
          ];
  const fillText = input.fill?.map(
    ({ label, value }) => label + (value === undefined ? "" : ": " + value),
  );
  const detail = [input.detail, ...(fillText ?? [])].filter(Boolean).join("\n\n");
  const card = { question: input.question!, detail, options };
  const state = choiceCardState(card);
  if (new Set(state.options.map((option) => readAs(option.label))).size !== state.options.length)
    return yield* refuseAsk("Give each button a different label.");

  if (target !== direct && !(yield* ownerLevel(lead.orgId, target))) {
    const why = yield* unreadableBy(
      lead.orgId,
      target,
      [card.question, detail, ...about, ...state.options.map(({ label }) => label)].join("\n"),
      asker ?? undefined,
    );
    if (why !== undefined)
      return yield* denied("Ask without information they can't read: " + why + ".");
  }
  const yes = options.findIndex((one) => "kind" in one && one.kind === "yes");
  const main = Math.max(0, yes);
  if (change !== undefined) {
    if (!(yield* ownerLevel(lead.orgId, target)))
      return yield* refuseAsk("Only an owner can say yes to a change to a Space: name one in to.");
    if (yes === -1 || options.filter((one) => "kind" in one && one.kind === "yes").length > 1)
      return yield* refuseAsk('Give it two answers, one of them kind "yes".');
  }
  // Read here: at load it is a cycle.
  const catalogue = yield* Effect.promise(() => import("../widgets/actionCatalogue.ts"));
  const sealed =
    change === undefined
      ? undefined
      : yield* catalogue.prepare(
          "space.build",
          { ...change, button: options[yes]!.label },
          {
            by: "agent",
            lead,
            turn: { drawn: yield* catalogue.drawOf(lead), teammates: [] },
          },
        );
  const buttons = state.options.map(({ optionId: id, label }, index): AvalonAskButton => {
    return {
      id,
      label,
      ...(index === main ? { main: true } : {}),
      does:
        wordsOnly ||
        (input.fill !== undefined && index === 0) ||
        (input.other && index === options.length - 1)
          ? "submit"
          : "answer",
    };
  });
  const blocks: AvalonAskBlocks = {
    v: AVALON_ASK_BLOCKS_VERSION,
    ...(wordsOnly ? { wordsOnly: true as const } : {}),
    show: [
      ...(input.detail?.trim()
        ? [{ type: "text" as const, text: input.detail, fallback: capText(input.detail, 600) }]
        : []),
      ...(sealed === undefined
        ? []
        : [{ type: "text" as const, text: sealed.line, fallback: sealed.line }]),
    ],
    ask:
      input.fill?.map(({ label, value }, index) => ({
        type: "value" as const,
        id: "value-" + (index + 1),
        label,
        ...(value === undefined ? {} : { value }),
        fallback: fillText![index]!,
      })) ??
      (input.other || wordsOnly
        ? [
            {
              type: "words",
              id: "words",
              label: wordsOnly ? "Your answer" : "Something else",
              fallback: "Reply in your own words.",
            },
          ]
        : []),
    buttons,
  };
  let dueAt: number | undefined;
  if (input.by !== undefined) {
    const now = yield* Clock.currentTimeMillis;
    const { zone, work } = yield* personClock(lead.orgId, target);
    const due = namedDue(input.by, now, zone, work);
    if ("refused" in due) return yield* refuseAsk(due.refused);
    dueAt = due.at;
  }
  // Sent in an earlier message, they are outside words this turn passes on all the same.
  yield* markChatAttachments(lead, files);
  const opened = yield* asks.open({
    ...request,
    files,
    question: card.question,
    options,
    detail,
    about,
    taskKeys,
    blocks,
    ...(sealed === undefined
      ? {}
      : {
          plans: options.map((_, index) =>
            index === yes ? { ...sealed, label: sealed.button } : undefined,
          ),
        }),
    ...(dueAt === undefined ? {} : { dueAt }),
  });
  if (!opened.retry)
    yield* reopenAsked({ ...lead, personId: target, about: [...new Set([...about, ...taskKeys])] });
  return askReceipt(opened, files.length);
});
