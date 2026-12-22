import {
  AvalonChatError,
  type AvalonAgentId,
  type AvalonPersonId,
  type AvalonOrgId,
  type AvalonWidgetId,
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
import { cutText } from "../text.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { sealPlans, type CardPlan, type CharacterPlan } from "../widgets/cardPlans.ts";
import * as Docs from "../work/docs.ts";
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

/** The change in a person's terms: the lines it adds and the lines it takes out. */
const characterChange = (before: string, after: string) => {
  const lines = (text: string) =>
    text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
  const old = new Set(lines(before));
  const now = new Set(lines(after));
  const adds = [...now].filter((line) => !old.has(line));
  const drops = [...old].filter((line) => !now.has(line));
  const part = (title: string, list: ReadonlyArray<string>) =>
    list.length === 0 ? [] : [`**${title}**`, ...list.map((line) => `> ${line}`)];
  const text = [...part("Adds", adds), ...part("Takes out", drops)].join("\n\n");
  return cutText(text === "" ? "Only the order of its lines changes." : text, CARD_DRAFT_CHARS);
};

/** The open cards for this doc, or for this person's instructions: a newer change replaces them. */
const openCards = (orgId: AvalonOrgId, recordId: string, forPerson?: string) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      widgetId: AvalonWidgetId;
    }>`SELECT w.widget_id AS "widgetId" FROM avalon_widgets w
      JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
        AND p.chat_id = w.chat_id AND p.option_id = 'option-1'
      WHERE w.org_id = ${orgId} AND w.closed_at IS NULL
        AND json_extract(p.plan_json, '$.kind') = 'character_apply'
        AND json_extract(p.plan_json, '$.recordId') = ${recordId}
        AND json_extract(p.plan_json, '$.forPerson') IS ${forPerson ?? null}
      ORDER BY w.widget_id`,
  );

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
      for (const personId of recipients) {
        const { chatId } = yield* chat.createDirect(
          { _tag: "person", orgId, personId },
          { orgId, agentId: lead.agentId },
        );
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
  lead: Lead,
  written: {
    readonly row: { readonly recordId: string; readonly key: string; readonly originKey: string };
    readonly version: { readonly version: number; readonly body: string };
    readonly held: { readonly after?: string | null; readonly body: string };
  },
  /** Who asked in this turn: a co-owner or Agents holder gets the card in their own chat. */
  asker?: AvalonPersonId,
) {
  const sql = yield* SqlClient.SqlClient;
  const service = yield* Effect.serviceOption(AvalonChatService);
  if (Option.isNone(service))
    return yield* new AvalonChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
  const chat = service.value;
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
      for (const { widgetId } of yield* openCards(orgId, row.recordId))
        yield* chat.closeReplaced({
          orgId,
          widgetId,
          outcome: { title: "Replaced", text: "A newer change to this character came after it." },
        });
      const plans = (["character_apply", "character_keep"] as const).map((kind): CharacterPlan => ({
        kind,
        recordId: row.recordId,
        key: row.key,
        name,
        baseVersion: version.version,
        body: held.body,
      }));
      const actions = plans.map(characterShown);
      const draft = characterChange(version.body, held.body);
      const to =
        asker !== undefined && (yield* holds(orgId, asker, "agents")) ? asker : lead.ownerPersonId;
      return yield* askAgentCard(lead, to, {
        clientMessageId: `${STORED_ID.characterHeld}${row.recordId}:${version.version}:${shortHash(held.body, 16)}`,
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
  lead: {
    readonly orgId: AvalonOrgId;
    readonly agentId: AvalonAgentId;
    readonly ownerPersonId: AvalonPersonId;
    readonly threadId: ThreadId;
  },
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
      for (const { widgetId } of yield* openCards(orgId, agentId, personId))
        yield* chat.closeReplaced({
          orgId,
          widgetId,
          outcome: {
            title: "Replaced",
            text: "A newer change to these instructions came after it.",
          },
        });
      const plans = (["character_apply", "character_keep"] as const).map((kind): CharacterPlan => ({
        kind,
        recordId: agentId,
        key: "",
        name,
        baseVersion: current?.updatedAt ?? 0,
        body: held.body,
        forPerson: personId,
      }));
      const actions = plans.map(characterShown);
      const draft = characterChange(before, held.body);
      const card = yield* chat.ask(
        { _tag: "agent", hostPosted: true, ...lead },
        {
          chatId,
          clientMessageId: `${STORED_ID.instructionsHeld}${agentId}:${personId}:${current?.updatedAt ?? 0}:${shortHash(held.body, 16)}`,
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
  for (const { widgetId } of yield* openCards(tap.orgId, plan.recordId))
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
