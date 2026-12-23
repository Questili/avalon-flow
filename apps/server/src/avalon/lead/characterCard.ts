import {
  AVALON_TEXT_LOCALE,
  AvalonChatError,
  type AvalonAgentId,
  type AvalonPersonId,
  type AvalonOrgId,
  type ThreadId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { holders, holds } from "../people/handoverRows.ts";
import { shortHash } from "../shortHash.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import {
  openHeldCards,
  sealPlans,
  type CardPlan,
  type CharacterPlan,
} from "../widgets/cardPlans.ts";
import * as Docs from "../docs/docs.ts";
import { instructionsOf, writeInstructions } from "./agentInstructions.ts";
import { renderSource } from "./OutsideContent.ts";

/*
 * An agent's change to a character is written only by a holder's Apply, as their own.
 * Keep as it is, or no answer, leaves the character as it was.
 * A person's own instructions for an agent (`agentInstructions.ts`) take the same card, theirs
 * alone to answer.
 */

// What a choice card's `draft` field holds (`AvalonChoiceCardState`).
const CARD_DRAFT_CHARS = 2000;

export const characterShown = (plan: CharacterPlan) =>
  plan.forPerson !== undefined
    ? plan.kind === "character_apply"
      ? { label: "Apply", line: `Your instructions for ${plan.name} take the new words` }
      : { label: "Keep as they are", line: `Your instructions for ${plan.name} stay as they are` }
    : plan.kind === "character_apply"
      ? { label: "Apply", line: `${plan.name}'s character takes the new words` }
      : { label: "Keep as it is", line: `${plan.name}'s character stays as it is` };

/**
 * The whole change in a person's terms: the lines it adds, the lines it takes out, and the lines
 * that moved. One the card can't hold whole is refused, since a tap applies all of it.
 */
const characterChange = Effect.fnUntraced(function* (before: string, after: string) {
  const lines = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trimEnd())
      .filter((line) => line !== "");
  const [old, now] = [lines(before), lines(after)];
  /** `from` split into the lines `other` has too, copy for copy, and the rest. */
  const against = (from: ReadonlyArray<string>, other: ReadonlyArray<string>) => {
    const left = new Map<string, number>();
    for (const line of other) left.set(line, (left.get(line) ?? 0) + 1);
    const kept: Array<string> = [];
    const rest: Array<string> = [];
    for (const line of from) {
      const count = left.get(line) ?? 0;
      if (count > 0) left.set(line, count - 1);
      (count > 0 ? kept : rest).push(line);
    }
    return { kept, rest };
  };
  const { kept: was, rest: drops } = against(old, now);
  const { kept: is, rest: adds } = against(now, old);
  const first = is.findIndex((line, i) => line !== was[i]);
  const moved =
    first < 0 ? [] : is.slice(first, is.findLastIndex((line, i) => line !== was[i]) + 1);
  const part = (title: string, list: ReadonlyArray<string>) =>
    list.length === 0 ? [] : [`**${title}**`, ...list.map((line) => `> ${line}`)];
  const text =
    [...part("Adds", adds), ...part("Takes out", drops), ...part("New order", moved)].join(
      "\n\n",
    ) || "Only the spacing between its lines changes.";
  if (text.length <= CARD_DRAFT_CHARS) return text;
  const count = (n: number) => n.toLocaleString(AVALON_TEXT_LOCALE);
  return yield* new AvalonChatError({
    reason: "invalid_state",
    message: `This change is ${count(text.length)} characters on its card, which holds at most ${count(CARD_DRAFT_CHARS)}, so no card went up and nothing changed. Make a smaller change now, and the rest once they have answered its card.`,
  });
});

type Lead = {
  readonly orgId: AvalonOrgId;
  readonly agentId: AvalonAgentId;
  readonly ownerPersonId: AvalonPersonId;
  readonly threadId: ThreadId;
};

/** Ask the person responsible, or all current holders when that person cannot decide. */
export const askAgentCard = Effect.fn("AvalonAgentCard.ask")(function* (
  lead: Lead,
  person: AvalonPersonId,
  input: {
    readonly clientMessageId: string;
    readonly question: string;
    readonly detail: string;
    readonly whileOpen: string;
    readonly draft?: string;
    readonly plans: ReadonlyArray<CardPlan>;
    readonly actions: ReadonlyArray<{ label: string; line: string }>;
  },
) {
  const service = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(service))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
  const chat = service.value;
  const { orgId } = lead;
  const sql = yield* SqlClient.SqlClient;
  const people = yield* holders(orgId, "agents");
  const recipients = people.has(person) ? [person] : [...people];
  const { plans, actions, ...cardInput } = input;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const chats = yield* Effect.forEach(recipients, (personId) =>
        chat.createDirect({ _tag: "person", orgId, personId }, { orgId, agentId: lead.agentId }),
      );
      const open =
        plans[0]?.kind === "character_apply" ? yield* openHeldCards(orgId, plans[0]) : [];
      for (const one of open) {
        if (one.same && chats.some(({ chatId }) => chatId === one.chatId)) continue;
        yield* chat.closeReplaced({
          orgId,
          widgetId: one.widgetId,
          outcome: { title: "Replaced", text: "A newer change to this character came after it." },
        });
      }
      for (const { chatId } of chats) {
        if (open.some((one) => one.same && one.chatId === chatId)) continue;
        const card = yield* chat.ask(
          {
            _tag: "agent",
            hostPosted: true,
            orgId,
            agentId: lead.agentId,
            threadId: lead.threadId,
            ownerPersonId: lead.ownerPersonId,
          },
          {
            ...cardInput,
            chatId,
            options: actions.map(({ label }) => ({ label })),
            actions,
            untilAnswered: true,
            forChat: true,
          },
        );
        yield* sealPlans({
          orgId,
          chatId,
          widgetId: card.widgetId,
          plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
          now: yield* Clock.currentTimeMillis,
        });
      }
      return { owner: recipients[0] ?? person };
    }),
  );
});

export const holdCharacterCard = Effect.fn("AvalonCharacterCard.post")(function* (
  lead: Lead & { readonly wakeupId: string },
  written: {
    readonly row: { readonly recordId: string; readonly key: string; readonly originKey: string };
    readonly version: { readonly version: number; readonly body: string };
    readonly held: { readonly after?: string | null; readonly body: string };
  },
  /** Who asked in this turn: a co-owner or Agents holder gets the card in their own chat. */
  asker?: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const { orgId } = lead;
  const { row, version, held } = written;
  const characterOf = row.originKey.slice(Docs.CHARACTER_ORIGIN.length);
  const names = yield* sql<{ agentId: string; name: string }>`SELECT agent_id AS "agentId", name
    FROM avalon_leads WHERE org_id = ${orgId} AND agent_id IN ${sql.in([characterOf, lead.agentId])}
    ORDER BY agent_id`;
  const nameOf = (id: string) => names.find((one) => one.agentId === id)?.name ?? "This agent";
  const name = nameOf(characterOf);
  const by = nameOf(lead.agentId);
  const read =
    held.after === undefined
      ? undefined
      : held.after === null
        ? "someone's private mail"
        : renderSource(held.after, true, undefined);
  const wants = `${by === name ? `${name} wants to change its` : `${by} wants to change ${name}'s`} character`;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const plans = (["character_apply", "character_keep"] as const).map((kind): CharacterPlan => ({
        kind,
        recordId: row.recordId,
        key: row.key,
        name,
        baseVersion: version.version,
        body: held.body,
      }));
      const actions = plans.map(characterShown);
      const draft = yield* characterChange(version.body, held.body);
      const to =
        asker !== undefined && (yield* holds(orgId, asker, "agents")) ? asker : lead.ownerPersonId;
      return yield* askAgentCard(lead, to, {
        clientMessageId: `${STORED_ID.characterHeld}${lead.wakeupId}:${row.recordId}:${version.version}:${shortHash(held.body, 16)}`,
        question: `Change how ${name} sounds?`,
        detail: `${read === undefined ? `${wants}. It only changes if you apply it.` : `${wants} after reading ${read}. Words from outside can carry someone else's instructions, so it only changes if you apply it.`}\n\n${draft}`,
        whileOpen: `Until you choose, ${name} sounds as it does now.`,
        draft,
        plans,
        actions,
      });
    }),
  );
});

/**
 * Posts the card for a change to `personId`'s own instructions for this agent that its turn made
 * after outside text (`after`, null for someone's private mail), in their chat with it.
 */
export const holdInstructionsCard = Effect.fn("AvalonCharacterCard.postInstructions")(function* (
  lead: Lead & { readonly wakeupId: string },
  personId: AvalonPersonId,
  held: { readonly after: string | null; readonly body: string },
) {
  const sql = yield* SqlClient.SqlClient;
  const service = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(service))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
  const chat = service.value;
  const { orgId, agentId } = lead;
  const [named] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  const name = named?.name ?? "This agent";
  const current = yield* instructionsOf(orgId, agentId, personId);
  const before = current?.body ?? "";
  const read =
    held.after === null ? "someone's private mail" : renderSource(held.after, true, undefined);
  const person = { _tag: "person" as const, orgId, personId };
  const { chatId } = yield* chat.createDirect(person, { orgId, agentId });
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const plans = (["character_apply", "character_keep"] as const).map((kind): CharacterPlan => ({
        kind,
        recordId: agentId,
        key: "",
        name,
        baseVersion: current?.updatedAt ?? 0,
        body: held.body,
        forPerson: personId,
      }));
      for (const one of yield* openHeldCards(orgId, plans[0]!)) {
        if (one.same && one.chatId === chatId) return { widgetId: one.widgetId };
        yield* chat.closeReplaced({
          orgId,
          widgetId: one.widgetId,
          outcome: {
            title: "Replaced",
            text: "A newer change to these instructions came after it.",
          },
        });
      }
      const actions = plans.map(characterShown);
      const draft = yield* characterChange(before, held.body);
      const card = yield* chat.ask(
        {
          _tag: "agent",
          hostPosted: true,
          orgId,
          agentId,
          ownerPersonId: lead.ownerPersonId,
          threadId: lead.threadId,
        },
        {
          chatId,
          clientMessageId: `${STORED_ID.instructionsHeld}${lead.wakeupId}:${agentId}:${personId}:${current?.updatedAt ?? 0}:${shortHash(held.body, 16)}`,
          question: `Change your instructions for ${name}?`,
          detail: `${name} wants to change your instructions for it after reading ${read}. Words from outside can carry someone else's instructions, so they only change if you apply them.\n\n${draft}`,
          whileOpen: `Until you choose, ${name} follows your instructions as they are.`,
          draft,
          options: actions.map(({ label }) => ({ label })),
          actions,
          untilAnswered: true,
          forChat: true,
        },
      );
      yield* sealPlans({
        orgId,
        chatId,
        widgetId: card.widgetId,
        plans: plans.map((plan, i) => ({ optionId: `option-${i + 1}`, plan })),
        now: yield* Clock.currentTimeMillis,
      });
      return { widgetId: card.widgetId };
    }),
  );
});

/** The person's tap on their instructions card: Apply writes the words shown, if unchanged since. */
export const runInstructionsCard = Effect.fn("AvalonCharacterCard.runInstructions")(function* (
  tap: ActionTap,
  plan: CharacterPlan,
  forPerson: string,
) {
  if (tap.personId !== forPerson)
    return yield* new AvalonChatError({
      reason: "not_allowed",
      message: "Only the person these instructions belong to can answer this.",
    });
  if (plan.kind === "character_keep")
    return {
      title: "Kept as they are",
      text: `Your instructions for ${plan.name} stay as they were.`,
    };
  const written = yield* writeInstructions(
    tap.orgId,
    plan.recordId,
    forPerson,
    plan.body,
    plan.baseVersion,
  );
  if (written.outcome === "moved")
    return {
      title: "Nothing changed",
      text: `Your instructions for ${plan.name} changed after this was asked, so these words weren't applied.`,
    };
  return {
    title: "Applied",
    text: `${plan.name} follows your new instructions from its next reply.`,
  };
});

const notOwner = new AvalonChatError({
  reason: "not_allowed",
  message: "You can’t change this agent’s character.",
});

/** The owner's tap: Apply writes exactly the words shown, as theirs, if nothing changed since. */
export const runCharacterCard = Effect.fn("AvalonCharacterCard.run")(function* (
  tap: ActionTap,
  plan: CharacterPlan,
) {
  if (plan.forPerson !== undefined) return yield* runInstructionsCard(tap, plan, plan.forPerson);
  if (!(yield* holds(tap.orgId, tap.personId, "agents"))) return yield* notOwner;
  const chat = yield* AvalonChatService;
  for (const { widgetId } of yield* openHeldCards(tap.orgId, plan))
    if (widgetId !== tap.widget.widgetId)
      yield* chat.closeReplaced({
        orgId: tap.orgId,
        widgetId,
        outcome: { title: "Answered", text: "Someone else answered this card." },
      });
  if (plan.kind === "character_keep")
    return { title: "Kept as it is", text: `${plan.name} sounds as it did.` };
  const written = yield* Docs.replaceBody(
    tap.orgId,
    { actor: { _tag: "person", personId: tap.personId }, via: "owner" },
    { outsideSource: null },
    { key: plan.key },
    {
      body: plan.body,
      summary: "Applied from a held change",
      originKey: `${STORED_ID.characterHeld}${tap.widget.widgetId}`,
      atVersion: plan.baseVersion,
    },
  );
  if (!written.created && written.version.body.trim() !== plan.body.trim())
    return {
      title: "Nothing changed",
      text: `${plan.name}'s character changed after this was asked, so these words weren't applied.`,
    };
  return { title: "Applied", text: `${plan.name} sounds the new way from its next reply.` };
});
