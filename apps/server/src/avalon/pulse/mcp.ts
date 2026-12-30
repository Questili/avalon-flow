import {
  AvalonChatError,
  AvalonPersonId,
  AvalonRecordName,
  AvalonWakeupId,
} from "@t3tools/contracts/avalonChat";
import { AvalonDay } from "@t3tools/contracts/avalonMoney";
import {
  AvalonPulseFact,
  AvalonPulseFamily,
  AvalonPulseAside,
  AvalonPulseHandleAction,
  AvalonPulseRead,
} from "@t3tools/contracts/avalonPulse";
import { formatAvalonWhen, AVALON_TEXT_LOCALE } from "@t3tools/contracts/avalonWhen";
import { TrimmedNonEmptyString } from "@t3tools/contracts/baseSchemas";
import { OrchestratorMcpFailure } from "@t3tools/contracts/orchestratorMcp";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as McpSchema from "effect/ai/McpSchema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import { McpInvocationContext } from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { readBell } from "../bell/bell.ts";
import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonIdentity } from "../chat/AvalonIdentity.ts";
import { mailboxPerson } from "../connections/turnMailbox.ts";
import { AvalonServer } from "../AvalonServer.ts";
import { agentServices } from "../mcp/AvalonChatToolkit.ts";
import { isHeld } from "../lead/LevelGate.ts";
import { theirTime } from "../triggers/quietHold.ts";
import {
  SHARED_REFUSAL,
  effectiveAudience,
  peopleBehind,
  turnAsker,
  turnPeople,
} from "../lead/Audience.ts";
import { AvalonChatRepository } from "../chat/AvalonChatRepository.ts";
import { accessOf, accessSql, isOwnerLevelSql } from "../people/AvalonAccess.ts";
import { type Lead, leadTool } from "../work/leadWork.ts";
import { declineLine, liftDecline, recordDecline } from "./declines.ts";
import { textLocale } from "../work/companyProfile.ts";
import { ownerZone, startOfDay } from "../work/recordRows.ts";
import { dayIn } from "../work/money.ts";
import { leadNamer } from "../work/toolNames.ts";
import { markShown } from "../spaceEngine/build/outside.ts";
import { whoFor } from "../spaceEngine/service/chatRefs.ts";
import { spaceStore } from "../spaceEngine/service/SpaceRecords.ts";
import { outsideStamp, plainWords } from "../lead/OutsideContent.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { quoteLine } from "../text.ts";
import { holdAsked, ON_THEIR_CARD } from "../widgets/askedCard.ts";
import { asideLine, holdRecord, subjectText, titlesFor, wordOf } from "./holds.ts";
import * as AvalonPulse from "./AvalonPulse.ts";
import { nudge } from "./nudge.ts";

export const PulseReadInput = Schema.Struct({
  family: Schema.optional(AvalonPulseFamily).annotate({
    description: "work (what waits on someone) or system (stuck tasks, held work, missed mail).",
  }),
  includeHandled: Schema.optional(Schema.Boolean).annotate({
    description: "Also facts someone has in hand.",
  }),
});
export const PulseHandleInput = Schema.Struct({
  factKey: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(300))).annotate({
    description: "Exactly as given.",
  }),
  record: Schema.optional(AvalonRecordName).annotate({
    description: "Instead of factKey: a record's id (tasks:4).",
  }),
  action: Schema.optional(
    Schema.Literals([...AvalonPulseHandleAction.literals, "declined"]),
  ).annotate({
    description:
      "got_it (default): in hand; back after until, or 3 days. not_a_problem: dropped until it changes. set_aside: a person said to leave it. undo: takes any back. declined: they turned down a nudge about it; no more until it changes or they raise it.",
  }),
  until: Schema.optional(
    Schema.Union([
      AvalonDay,
      Schema.String.check(
        Schema.isPattern(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/,
        ),
      ),
    ]),
  ).annotate({
    description:
      "The day it comes back. set_aside: the day the person named; leave it out for until they say.",
  }),
  note: Schema.optional(Schema.String.check(Schema.isMaxLength(500))),
});

export const PulseReadResult = Schema.Struct({
  ...AvalonPulseRead.fields,
  held: Schema.optional(Schema.Array(Schema.String)),
  waitsFor: Schema.optional(
    Schema.Struct({
      person: Schema.String,
      note: Schema.String,
      items: Schema.Array(Schema.String),
    }),
  ),
  bell: Schema.optional(
    Schema.Array(
      Schema.Struct({
        at: Schema.String,
        told: Schema.String,
        record: Schema.optional(Schema.String),
      }),
    ),
  ),
});
export const PulseAsideResult = Schema.Struct({
  setAside: Schema.NullOr(AvalonPulseAside),
  said: Schema.String,
});

export const PulseNudgeInput = Schema.Struct({
  person: TrimmedNonEmptyString.check(Schema.isMaxLength(200)).pipe(
    Schema.annotateEncoded({
      description: "The teammate, by name as people_read gives it.",
    }),
  ),
  factKey: TrimmedNonEmptyString.check(Schema.isMaxLength(300)).pipe(
    Schema.annotateEncoded({
      description: "Exactly as given.",
    }),
  ),
  text: TrimmedNonEmptyString.check(
    Schema.isMaxLength(280),
    Schema.makeFilter((value) => !value.includes("\n"), { expected: "one line" }),
  ).pipe(
    Schema.annotateEncoded({
      description:
        'One line, with the concrete consequence: "The Lumen deck was due Friday; the demo on Tuesday waits on it. Still on for Monday?"',
    }),
  ),
});
export const PulseNudgeResult = Schema.Struct({
  person: Schema.String,
  day: Schema.String,
  note: Schema.String,
});

/** The owner in their own turn; in a turn others read, the people behind it, or a refusal. */
const viewerOf = Effect.fn("AvalonPulseTools.viewer")(function* (
  lead: Pick<Lead, "orgId" | "agentId" | "wakeupId">,
) {
  const personId = yield* mailboxPerson(lead);
  if ((yield* effectiveAudience(lead)) === "owner_only")
    return { viewer: { _tag: "owner" }, personId } as const;
  const behind = yield* turnPeople(lead);
  if (behind === undefined || behind.people.length === 0)
    return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
  return {
    viewer: {
      _tag: "people",
      people: behind.people,
      excludeOwnMail: behind.people.length !== 1 || personId !== behind.people[0],
    },
    personId,
  } as const;
});

const WAITS_KIND: Record<string, string> = {
  mail: "Mail ready to send",
  draft: "Draft sent up for a yes",
  approval: "Approval",
  decision: "Decision",
  question: "Question",
  suggestion: "Suggestion",
};

/**
 * In an owner's or co-owner's own turn, what waits on another owner-level person alone (the rows
 * of `listOwnersOpenWaiting` with `waitsFor`): so the agent says whom it waits for, and that only
 * they answer it. An owner-level ask is theirs too (`openAskLines`). Undefined for anyone else.
 */
const waitsForOwner = Effect.fnUntraced(function* (lead: Lead) {
  if ((yield* effectiveAudience(lead)) !== "owner_only") return undefined;
  const asker = yield* turnAsker(lead);
  const access =
    asker === null ? undefined : yield* accessOf(lead.orgId, AvalonPersonId.make(asker));
  if (asker === null || (access !== "owner" && access !== "co_owner")) return undefined;
  const avalon = yield* AvalonServer;
  if (Option.isNone(avalon.services)) return undefined;
  const repo = Context.get(avalon.services.value, AvalonChatRepository);
  const identity = {
    _tag: "person" as const,
    orgId: lead.orgId,
    personId: AvalonPersonId.make(asker),
  };
  const theirs = (yield* repo.listOwnersOpenWaiting(identity)).filter(
    (item) => item.waitsFor !== undefined,
  );
  const sql = yield* SqlClient.SqlClient;
  const [named] = yield* sql<{ name: string }>`SELECT p.display_name AS name FROM avalon_people p
    WHERE p.org_id = ${lead.orgId} AND p.removed_at IS NULL AND p.person_id <> ${asker}
      AND ${sql.literal(isOwnerLevelSql("p"))}
    ORDER BY ${sql.literal(accessSql("p"))} = 'owner' DESC, p.person_id LIMIT 1`;
  // The owner hears only what waits on a co-owner; a co-owner also hears that nothing does.
  if (theirs.length === 0 && (access === "owner" || named === undefined)) return undefined;
  const names = [...new Set(theirs.flatMap((item) => item.waitsFor?.name ?? []))];
  const person = names.join(" and ") || (named?.name ?? "the other owners");
  const [me] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${lead.orgId} AND person_id = ${asker}`;
  const asking = me?.name ?? "the co-owner";
  return {
    person,
    note:
      theirs.length === 0
        ? `Nothing waits for ${person} alone now.`
        : `These wait for ${person}, not for ${asking}: only ${person} answers, approves or sends these. Say they wait for ${person}; never say nothing is waiting, and don't offer to answer, approve or send these for ${asking}. What waits for ${asking}, and ${asking}'s own work, is unaffected.${names.length > 1 ? " Each item starts with the one person it waits for." : ""}`,
    items: theirs.slice(0, 20).map((item) => {
      const kind = WAITS_KIND[item.card ?? item.reason] ?? "Question";
      const from = item.ask === undefined ? "" : ` from ${item.ask.agent}`;
      const whose = names.length > 1 ? `${item.waitsFor?.name}: ` : "";
      return `${whose}${kind}${from}${item.question == null ? "" : `: ${item.question}`}`;
    }),
  };
});

/** How many rows of a bell an agent reads: the newest, which a "done" may answer. */
const BELL_SHOWN = 10;

/** What the bell last told the one person this turn answers. In a turn others read, nothing. */
const bellOfAsker = Effect.fnUntraced(function* (lead: Lead, viewer: AvalonPulse.Viewer) {
  const asker = yield* turnAsker(lead);
  if (asker === null) return [];
  if (viewer._tag === "people" && viewer.people.join() !== asker) return [];
  const { items } = yield* readBell(lead.orgId, AvalonPersonId.make(asker));
  // A follow-up's words may come from outside; the agent holds what it follows up on itself.
  const theirs = items.filter((item) => item.to?._tag !== "chat");
  return theirs.slice(0, BELL_SHOWN).map((item) => ({
    at: item.at,
    told: [item.title, item.space, item.line].filter(Boolean).join(" · "),
    ...(item.to?._tag === "record" ? { record: item.to.key } : {}),
  }));
});

const runRead = Effect.fnUntraced(function* (lead: Lead, input: typeof PulseReadInput.Type) {
  const viewed = yield* viewerOf(lead);
  const { setAside, ...read } = yield* AvalonPulse.read({
    orgId: lead.orgId,
    at: yield* Clock.currentTimeMillis,
    ...viewed,
    scope: { family: input.family },
    includeHandled: input.includeHandled,
    withAside: true,
  });
  const store = yield* spaceStore();
  const bell = yield* bellOfAsker(lead, viewed.viewer);
  const recordIds = [
    ...read.facts.flatMap((fact) => fact.subject.recordId ?? []),
    ...bell.flatMap((row) => row.record ?? []),
  ];
  const readers = viewed.viewer._tag === "people" ? viewed.viewer.people : [viewed.personId];
  for (const reader of readers)
    if (reader != null) yield* markShown(lead, store, yield* whoFor(lead.orgId, reader), recordIds);
  const waits = yield* waitsForOwner(lead);
  const told = {
    ...read,
    ...(bell.length === 0 ? {} : { bell }),
    ...(waits === undefined ? {} : { waitsFor: waits }),
  };
  if (setAside === undefined || setAside.length === 0) return told;
  const name = yield* leadNamer(lead.orgId, lead.agentId);
  const zone = yield* ownerZone(lead.orgId);
  return { ...told, held: setAside.map((aside) => asideLine(aside, name, zone)) };
});

/** An agent sets or lifts a hold only on a person's own word in this turn, never on its own. */
const NOT_ON_WORD =
  "Only a person can set something aside or lift it: in their own message to you, or from Needs attention. This turn was not woken by a person's own message, so nothing changed.";

/** A request to snooze belongs to the person who made it, regardless of role. */
const holdingOf = Effect.fn("AvalonPulseTools.holding")(function* (
  lead: Pick<Lead, "orgId" | "agentId" | "wakeupId">,
) {
  const word = yield* wordOf({
    orgId: lead.orgId,
    agentId: lead.agentId,
    wakeupId: lead.wakeupId,
  });
  return word === null
    ? ({ _tag: "refused", message: NOT_ON_WORD } satisfies AvalonPulse.Holding)
    : ({
        _tag: "may",
        forPersonId: word.personId,
        onWordOf: word.personId,
      } satisfies AvalonPulse.Holding);
});

/** What the server now guarantees about a hold, in the words the agent may pass on. */
const saidOf = (aside: AvalonPulseAside | null, recordKey: string, zone: string) => {
  if (aside === null)
    return `${recordKey} is not set aside now: what is open about it comes back once at the next check-in.`;
  const day = aside.until === null ? null : dayIn(DateTime.toEpochMillis(aside.until), zone);
  return `Set aside: ${subjectText(aside)}, ${day === null ? "until someone lifts it" : `until ${day}`}${aside.mine ? ", for that person only" : ""}. Before then Avalon Flow tells nothing about it and no question card can be raised about it; ${day === null ? "once lifted" : `on ${day}`} it comes back once at the check-in.`;
};

const untilOf = Effect.fnUntraced(function* (orgId: Lead["orgId"], until: string | undefined) {
  if (until === undefined) return undefined;
  if (until.length === 10) return startOfDay(until, yield* ownerZone(orgId));
  return Option.match(DateTime.make(until), {
    onNone: () => undefined,
    onSome: DateTime.toEpochMillis,
  });
});

/** After outside text, a hold their own message asks for waits on their card; undefined otherwise. */
export const holdOnCard = Effect.fnUntraced(function* (
  lead: Lead,
  input: typeof PulseHandleInput.Type,
) {
  const stamp = yield* outsideStamp(lead);
  if (stamp === undefined || (input.action !== "set_aside" && input.action !== "undo"))
    return undefined;
  const word = yield* wordOf(lead, true);
  if (word === null) return undefined;
  const at = yield* Clock.currentTimeMillis;
  const until = yield* untilOf(lead.orgId, input.until);
  const { facts } =
    input.factKey === undefined
      ? { facts: [] }
      : yield* AvalonPulse.read({
          orgId: lead.orgId,
          at,
          ...(yield* viewerOf(lead)),
          includeHandled: true,
          factKeys: new Set([input.factKey]),
        });
  const fact = facts[0];
  // What the agent itself marked as in hand is its own to take back.
  if (input.action === "undo" && fact !== undefined && fact.aside === undefined) return undefined;
  const subject =
    input.factKey === undefined
      ? input.record === undefined
        ? undefined
        : yield* shownRecord(lead.orgId, word, input.record)
      : fact?.subject.kind === "record"
        ? { recordKey: fact.subject.key, title: fact.subject.title }
        : fact === undefined
          ? undefined
          : { factKey: fact.key, title: fact.subject.title };
  if (subject === undefined)
    return yield* new AvalonChatError({
      reason: "not_found",
      message: "Nothing here matches that.",
    });
  const { title, ...key } = subject;
  const set = input.action === "set_aside";
  if (set && until !== undefined && until <= at)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: "until must be in the future.",
    });
  if ("factKey" in key && set && until === undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `${title} needs a day: give until, or mark it got_it.`,
    });
  const name = quoteLine(title, 120);
  const day =
    until === undefined
      ? "until you lift it"
      : `until ${formatAvalonWhen(until, "day", { zone: yield* ownerZone(lead.orgId), locale: yield* textLocale(lead.orgId) })}`;
  const note = input.note === undefined ? null : plainWords(input.note);
  yield* holdAsked(lead, {
    personId: word.personId,
    subject: `hold:${"recordKey" in key ? key.recordKey : key.factKey}`,
    question: set ? `Leave ${name} ${day}?` : `Bring ${name} back?`,
    lines: [
      set ? "You won't be reminded of it before then. Only you." : "You are reminded of it again.",
      ...(note === null ? [] : [`Note: ${note}`]),
    ],
    yes: set
      ? { label: "Leave it", line: `No reminders ${day}` }
      : { label: "Bring it back", line: "Reminders start again" },
    no: { label: "Not now", line: "Leave it as it is" },
    does: { do: "hold", ...key, set, until: until ?? null, note },
    done: set
      ? { title: "Set aside", text: `${name} ${day}.` }
      : { title: "Back", text: `You are reminded of ${name} again.` },
    kept: { title: "Left as it is", text: "Nothing changed." },
  });
  return { setAside: null, said: ON_THEIR_CARD };
});

/** A record's name as that person may see it. */
const shownRecord = Effect.fnUntraced(function* (
  orgId: Lead["orgId"],
  word: { readonly personId: AvalonPersonId; readonly ownerLevel: boolean },
  key: string,
) {
  const record = yield* holdRecord(orgId, key);
  const title = word.ownerLevel
    ? record.title
    : (yield* titlesFor(orgId, [word.personId], [record.recordId])).get(record.recordId);
  return title === undefined ? undefined : { recordKey: record.key, title };
});

export const runHandle = Effect.fnUntraced(function* (
  lead: Pick<Lead, "orgId" | "agentId" | "wakeupId">,
  input: typeof PulseHandleInput.Type,
) {
  const at = yield* Clock.currentTimeMillis;
  const { viewer, personId } = yield* viewerOf(lead);
  const action = input.action ?? "got_it";
  let undoFact: AvalonPulseFact | undefined;
  if (action === "declined" || action === "undo") {
    const { orgId } = lead;
    const current =
      action === "undo" && input.factKey === undefined
        ? []
        : (yield* AvalonPulse.read({
            orgId,
            at,
            viewer,
            personId,
            includeHandled: true,
            limit: 200,
            ...(input.factKey === undefined ? {} : { factKeys: new Set([input.factKey]) }),
          })).facts;
    const target = {
      ...lead,
      at,
      people: viewer._tag === "people" ? viewer.people : undefined,
      recordKey: input.record,
      factKey: input.factKey,
      current,
    };
    if (action === "declined") {
      const decline = yield* recordDecline(target);
      return {
        setAside: null,
        said: decline === null ? "That nudge decline has already ended." : declineLine(decline),
      };
    }
    const lifted = yield* liftDecline(target);
    if (lifted !== null)
      return {
        setAside: null,
        said: `${lifted.name} can be nudged about ${lifted.recordKey} again.`,
      };
    if (viewer._tag !== "owner")
      return yield* new AvalonChatError({ reason: "not_allowed", message: SHARED_REFUSAL });
    undoFact = current.find((fact) => fact.key === input.factKey);
  }
  const by = { _tag: "agent" as const, agentId: lead.agentId };
  const until = yield* untilOf(lead.orgId, input.until);
  const holding = yield* holdingOf(lead);
  const zone = yield* ownerZone(lead.orgId);
  if (input.factKey === undefined) {
    if (input.record === undefined || action === "not_a_problem")
      return yield* new AvalonChatError({
        reason: "invalid_state",
        message: "Give factKey, or record with set_aside (or got_it) or undo.",
      });
    const aside = yield* AvalonPulse.aside({
      orgId: lead.orgId,
      at,
      viewer,
      by,
      recordKey: input.record,
      action: action === "undo" ? "lift" : "set",
      until: until ?? null,
      note: input.note ?? null,
      holding,
    });
    return { setAside: aside, said: saidOf(aside, input.record, zone) };
  }
  // A day on a person's word sets the fact's record aside: the whole promise, not three days.
  const aside =
    action === "set_aside" ||
    (action === "got_it" && until !== undefined && holding._tag === "may");
  const fact = yield* AvalonPulse.handle({
    orgId: lead.orgId,
    wakeupId: AvalonWakeupId.make(lead.wakeupId),
    at,
    viewer,
    by,
    factKey: input.factKey,
    action: aside ? "set_aside" : action,
    undoHandled: undoFact?.handled ?? undefined,
    until,
    note: input.note,
    holding,
    ...(action === "got_it" ? { orPlain: true } : {}),
  });
  if (fact.aside !== undefined && (aside || action === "undo"))
    return { setAside: fact.aside, said: saidOf(fact.aside, fact.aside.record.key, zone) };
  if (action === "undo" && !fact.handled && fact.subject.kind === "record")
    return { setAside: null, said: saidOf(null, fact.subject.key, zone) };
  return fact;
});

const runNudge = Effect.fnUntraced(function* (lead: Lead, input: typeof PulseNudgeInput.Type) {
  // In a turn others read, only about a fact every person behind it sees as well.
  const { viewer } = yield* viewerOf(lead);
  const avalon = yield* AvalonServer;
  if (Option.isNone(avalon.services))
    return yield* new AvalonChatError({
      reason: "disabled",
      message: "Avalon Flow is not running here.",
    });
  const chat = Context.get(avalon.services.value, AvalonChatService);
  const { agent, postTo } = yield* agentServices;
  // From a turn others read, the colleague sees who asked, as a relay shows it: every one of them.
  const sql = yield* SqlClient.SqlClient;
  const askers = viewer._tag === "people" ? [...((yield* peopleBehind(lead))?.askers ?? [])] : [];
  const asked =
    askers.length === 0
      ? []
      : yield* sql<{ personId: AvalonPersonId; name: string }>`SELECT person_id AS "personId",
          display_name AS name FROM avalon_people
          WHERE org_id = ${lead.orgId} AND person_id IN ${sql.in(askers)} ORDER BY display_name`;
  const names = asked.map((one) => one.name);
  const askedBy =
    names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  const mine = yield* privateTo(lead);
  const sent = yield* nudge({
    orgId: lead.orgId,
    agentId: lead.agentId,
    at: yield* Clock.currentTimeMillis,
    person: input.person,
    factKey: input.factKey,
    text: input.text,
    ...(mine === null ? {} : { privateTo: mine }),
    ...(viewer._tag === "people" ? { alsoSeenBy: viewer.people } : {}),
    chatFor: (personId) =>
      chat
        .createDirect(
          { _tag: "person", orgId: lead.orgId, personId },
          {
            orgId: lead.orgId,
            agentId: lead.agentId,
          },
        )
        .pipe(
          Effect.map((direct) => direct.chatId),
          Effect.mapError(
            () =>
              // oxlint-disable-next-line t3code/require-error-cause -- a nudge refusal must not reveal another person’s membership to the requesting agent.
              new AvalonChatError({
                reason: "not_allowed",
                message: `${input.person} can't message you, so you can't nudge them. Ask the owner, or the team agent.`,
              }),
          ),
        ),
    post: (chatId, clientMessageId, personId) =>
      postTo(agent, personId, {
        chatId,
        body: input.text,
        intent: "question",
        clientMessageId,
        // From a turn others read, to the colleague's own chat: `nudge` checked the route.
        ...(viewer._tag === "people" ? { sharedBy: viewer.people } : {}),
        ...(asked.length === 0
          ? {}
          : {
              relay: {
                kind: "sent_by" as const,
                agentId: lead.agentId,
                // One asker is named by id too; two or more, by their names together.
                ...(asked.length === 1 ? { personId: asked[0]!.personId } : {}),
                personName: askedBy.slice(0, 80),
              },
            }),
      }).pipe(
        Effect.map((posted) => (isHeld(posted) ? posted : undefined)),
        Effect.mapError(failure),
      ),
  });
  return {
    person: sent.person,
    day: sent.day,
    note: `${sent.held === undefined ? "Sent" : `Held until they start: Avalon Flow delivers it at ${theirTime(sent.held.at, sent.held.zone, AVALON_TEXT_LOCALE)},`} in ${sent.person}'s chat with you. Their answer arrives there; if none comes, replan or tell the owner rather than nudging again.`,
  };
});

const read = leadTool("AvalonPulseTools.read", runRead);
const nudgeTool = leadTool("AvalonPulseTools.nudge", runNudge);
const handle = leadTool(
  "AvalonPulseTools.handle",
  Effect.fnUntraced(function* (lead: Lead, input: typeof PulseHandleInput.Type) {
    return (yield* holdOnCard(lead, input)) ?? (yield* runHandle(lead, input));
  }),
);

// tools/list runs this before handler services are provided; the Avalon MCP endpoint provides `AvalonIdentity`.
const enabled = McpToolAccess.threadBoundGate(() => {
  const fiber = Fiber.getCurrent();
  if (!fiber) return false;
  const scope = Context.getOrUndefined(fiber.context, McpInvocationContext);
  const identity = Context.getOrUndefined(fiber.context, AvalonIdentity);
  return (
    scope?.thread !== undefined &&
    scope.thread.subagent !== true &&
    identity?.isLeadThread(scope.thread.threadId) === true
  );
});
const shared = {
  failure: Schema.Union([AvalonChatError, OrchestratorMcpFailure]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext,
    ThreadManagementService,
    AvalonIdentity,
    AvalonServer,
    SqlClient.SqlClient,
  ],
};

export const AvalonPulseToolkit = Toolkit.make(
  Tool.make("pulse_read", {
    ...shared,
    description:
      'What needs attention now: what waits on someone in Spaces and is late, due or open, stuck tasks, held work, missed mail; each fact with a key, its consequence and who should act. Use it, not memory, for anything late or due. bell: what Avalon Flow last told whoever asks; a bare "done" may mean one.',
    parameters: PulseReadInput,
    success: PulseReadResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("pulse_handle", {
    ...shared,
    description:
      "Once a pulse fact is dealt with, or a person said to leave it: got_it (optionally until a day) or not_a_problem stops it coming back; undo takes either back. Asked to clear the list: got_it each, reread, say what stayed. When a person's own message or tap this turn says to leave something until a day or until they say (\"leave that invoice for a month\"), set_aside its fact or record, with until for a day and without for until lifted. Do it yourself, also for a record another agent looks after: a hand-off can't carry their word. It covers only that person's reminders and that record. If refused, say it is not set aside and they can do it from Needs attention.",
    parameters: PulseHandleInput,
    success: Schema.Union([AvalonPulseFact, PulseAsideResult]),
  }).annotate(McpSchema.EnabledWhen, enabled),
  Tool.make("pulse_nudge", {
    ...shared,
    description:
      "Nudge a teammate about something that waits on them: your one line is posted in their chat with you. Only with a concrete consequence (a date missed, someone blocked, a client waiting). At most one nudge per person per day.",
    parameters: PulseNudgeInput,
    success: PulseNudgeResult,
  }).annotate(McpSchema.EnabledWhen, enabled),
);

const isAvalonChatError = Schema.is(AvalonChatError);
const failure = (error: unknown) =>
  isAvalonChatError(error)
    ? error
    : new AvalonChatError({
        reason: "unavailable",
        message: "The pulse is unavailable right now.",
      });

export const handlers = McpToolAccess.toLayer(AvalonPulseToolkit, {
  pulse_read: McpToolAccess.reads(
    Effect.fn("AvalonPulseToolkit.read")(function* (input) {
      return yield* read(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  pulse_handle: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonPulseToolkit.handle")(function* (input) {
      return yield* handle(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
  pulse_nudge: McpToolAccess.actsAsCaller(
    Effect.fn("AvalonPulseToolkit.nudge")(function* (input) {
      return yield* nudgeTool(yield* McpInvocationContext, input);
    }, Effect.mapError(failure)),
  ),
});
