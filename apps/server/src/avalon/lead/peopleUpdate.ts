import {
  AVALON_AGENT_INSTRUCTIONS_MAX,
  AvalonChatError,
  AvalonPeopleUpdateProfileInput,
  AvalonPersonId,
  type AvalonWidgetId,
  STORED_ID,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { AvalonChatService } from "../chat/AvalonChatServiceKey.ts";
import { AvalonRefreshObserver } from "../chat/AvalonRefreshHub.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { mailboxPerson } from "../connections/turnMailbox.ts";
import { ownerLevel } from "../people/AvalonAccess.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { profileSets } from "../people/profileFields.ts";
import { shortHash } from "../shortHash.ts";
import { cutText } from "../text.ts";
import { reholdAfter } from "../triggers/quietHold.ts";
import type { ActionTap } from "../widgets/cardActions.ts";
import { sealPlans, type ProfilePlan } from "../widgets/cardPlans.ts";
import { turnAsker } from "./Audience.ts";
import { tooLong, writeInstructions } from "./agentInstructions.ts";
import { holdInstructionsCard } from "./characterCard.ts";
import type { resolveLead } from "./LeadMemory.ts";
import { outsideStamp, renderSource } from "./OutsideContent.ts";

const { displayName, roleTags, skills, timeZone, workHours, talkStyle } =
  AvalonPeopleUpdateProfileInput.fields;
export const PeopleUpdateInput = Schema.Struct({
  person: Schema.optional(Schema.String).annotate({
    description:
      'Whose profile: "me" (the default) for the person who asked, "owner", or a name exactly as people_read lists it.',
  }),
  displayName,
  roleTags,
  skills,
  timeZone,
  workHours,
  talkStyle,
  instructions: Schema.optional(Schema.String).annotate({
    description:
      'What they want from you alone from now on ("answer me in Hindi"), said in their own chat: the whole text, kept lines included; "" forgets them. Never your character.',
  }),
});
export type PeopleUpdateInput = typeof PeopleUpdateInput.Type;
export const PeopleUpdateResult = Schema.Struct({ saved: Schema.String });

const refused = (message: string) => new AvalonChatError({ reason: "not_allowed", message });

type Lead = Effect.Success<ReturnType<typeof resolveLead>>;

const profileSubject = (plan: Pick<ProfilePlan, "personId" | "asker" | "name" | "summary">) =>
  plan.asker !== undefined && plan.asker !== plan.personId
    ? `${plan.name}'s ${plan.summary}`
    : `your ${plan.summary}`;

export const profileShown = (plan: ProfilePlan) => {
  const subject = profileSubject(plan);
  return plan.kind === "profile_apply"
    ? { label: "Apply", line: `Save ${subject}` }
    : { label: "Keep as it is", line: `${subject} stays as it is` };
};

const openProfileCards = (
  orgId: Lead["orgId"],
  personId: AvalonPersonId,
  slot: ProfilePlan["slot"],
) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql<{
      widgetId: AvalonWidgetId;
    }>`SELECT w.widget_id AS "widgetId" FROM avalon_widgets w
      JOIN avalon_card_plans p ON p.org_id = w.org_id AND p.widget_id = w.widget_id
        AND p.chat_id = w.chat_id AND p.option_id = 'option-1'
      WHERE w.org_id = ${orgId} AND w.closed_at IS NULL
        AND json_extract(p.plan_json, '$.kind') = 'profile_apply'
        AND json_extract(p.plan_json, '$.personId') = ${personId}
        AND json_extract(p.plan_json, '$.slot') = ${slot} ORDER BY w.widget_id`,
  );

/** Posts one Apply card for a profile or away-date change after outside text, in that person's chat. */
export const holdProfileCard = Effect.fn("AvalonPeopleUpdate.holdProfileCard")(function* (
  lead: Lead,
  input: Omit<ProfilePlan, "kind"> & {
    readonly lines: ReadonlyArray<string>;
    readonly after: string | null;
  },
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
  const other = input.asker !== undefined && input.asker !== input.personId;
  const recipient = other ? input.asker : input.personId;
  const subject = profileSubject(input);
  const [named] = yield* sql<{ name: string }>`SELECT name FROM avalon_leads
    WHERE org_id = ${orgId} AND agent_id = ${agentId}`;
  const read =
    input.after === null
      ? "someone's private mail"
      : renderSource(input.after, yield* ownerLevel(orgId, recipient), recipient);
  const { chatId } = yield* chat.createDirect(
    { _tag: "person", orgId, personId: recipient },
    { orgId, agentId },
  );
  const { lines, after: _after, ...base } = input;
  const plans = (["profile_apply", "profile_keep"] as const).map((kind): ProfilePlan => ({
    kind,
    ...base,
  }));
  const actions = plans.map(profileShown);
  const draft = cutText(lines.join("\n"), 2000);
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      for (const { widgetId } of yield* openProfileCards(orgId, input.personId, input.slot))
        yield* chat.closeReplaced({
          orgId,
          widgetId,
          outcome: {
            title: "Replaced",
            text: `A newer change to ${subject} came after it.`,
          },
        });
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
          clientMessageId: `${STORED_ID.profileHeld}${input.slot}:${input.personId}:${recipient}:${input.baseUpdatedAt ?? 0}:${shortHash(draft, 16)}`,
          question:
            input.slot === "away" && !other ? "Update your away date?" : `Update ${subject}?`,
          detail: `${named?.name ?? "This agent"} wants to update ${subject} after reading ${read}. Words from outside can carry someone else's instructions, so nothing changes until you tap Apply.\n\n${draft}`,
          whileOpen: `Until you choose, ${subject} stays as it is.`,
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

/** Only the owner who asked (for another's profile) or the profile's own person may tap Apply. */
export const runProfileCard = Effect.fn("AvalonPeopleUpdate.runProfileCard")(function* (
  tap: ActionTap,
  plan: ProfilePlan,
) {
  const other = plan.asker !== undefined && plan.asker !== plan.personId;
  if (other) {
    if (tap.personId !== plan.asker || !(yield* ownerLevel(tap.orgId, tap.personId)))
      return yield* refused("Only the owner who asked for this change can apply it.");
    if (plan.patch.talkStyle !== undefined)
      return yield* refused("Only they can say how they like to be spoken to.");
  } else if (tap.personId !== plan.personId) {
    return yield* refused("Only the person this profile belongs to can answer this.");
  }
  const subject = profileSubject(plan);
  if (plan.kind === "profile_keep")
    return { title: "Kept as it is", text: `${subject} stays as it was.` };
  const sql = yield* SqlClient.SqlClient;
  const [current] = yield* sql<{
    updatedAt: number | null;
    awayUntil: string | null;
  }>`SELECT profile_updated_at AS "updatedAt", away_until AS "awayUntil"
    FROM avalon_people WHERE org_id = ${tap.orgId} AND person_id = ${plan.personId} AND removed_at IS NULL`;
  const stale =
    current === undefined ||
    (plan.slot === "away" && plan.baseAway !== undefined
      ? current.awayUntil !== plan.baseAway
      : current.updatedAt !== plan.baseUpdatedAt);
  if (stale)
    return {
      title: "Nothing changed",
      text: `${subject} changed after this was asked, so this wasn't applied.`,
    };
  if (plan.slot === "away" && plan.baseAway !== undefined) {
    yield* reholdAfter(
      tap.orgId,
      plan.personId,
      sql`UPDATE avalon_people SET away_until = ${plan.patch.awayUntil ?? null}
        WHERE org_id = ${tap.orgId} AND person_id = ${plan.personId}`,
    );
    yield* (yield* AvalonRefreshObserver).touch(tap.orgId, "people");
  } else {
    const set = yield* profileSets(plan.patch, (yield* DateTime.now).epochMilliseconds);
    if (set.length > 1) {
      yield* reholdAfter(
        tap.orgId,
        plan.personId,
        sql`UPDATE avalon_people SET ${sql.csv(set)} WHERE org_id = ${tap.orgId} AND person_id = ${plan.personId}`,
      );
      yield* (yield* AvalonRefreshObserver).touch(tap.orgId, "people");
    }
  }
  return { title: "Applied", text: `Saved ${subject}.` };
});

/**
 * The asker's own instructions for this agent, only from a turn that is theirs alone. After
 * outside text or someone's mail they go to the asker as a card, unwritten until their tap.
 */
const saveInstructions = Effect.fn("AvalonPeopleUpdate.instructions")(function* (
  lead: Lead,
  asker: AvalonPersonId,
  body: string,
) {
  const turn = { orgId: lead.orgId, agentId: lead.agentId, wakeupId: lead.wakeupId };
  if ((yield* mailboxPerson(turn)) !== asker)
    return yield* refused(
      "Someone's own instructions for you are saved only in their own chat with you, so nothing was saved. Ask them to say it there.",
    );
  const stamp = yield* outsideStamp(turn);
  const mail = stamp === undefined ? yield* privateTo(turn) : null;
  if (stamp !== undefined || mail !== null) {
    if (body.trim().length > AVALON_AGENT_INSTRUCTIONS_MAX) return yield* tooLong;
    yield* holdInstructionsCard(lead, asker, { after: stamp ?? null, body: body.trim() });
    return "Not saved yet: this turn read outside text, so they have a card showing the new words, and nothing changes until they tap it. Say in one line it waits for them; don't say it's done.";
  }
  const written = yield* writeInstructions(lead.orgId, lead.agentId, asker, body);
  return written.outcome === "cleared"
    ? "Forgot their own instructions for you."
    : written.outcome === "unchanged"
      ? "Their own instructions for you already say this."
      : "Saved their own instructions for you, used in your turns with them alone.";
});

/**
 * Use the rights of the single person who asked. A group or an agent cannot supply consent.
 */
export const updatePeople = Effect.fn("AvalonPeopleUpdate.update")(function* (
  lead: Lead,
  input: PeopleUpdateInput,
) {
  const sql = yield* SqlClient.SqlClient;
  const asker = yield* turnAsker(lead);
  if (asker === null)
    return yield* refused(
      "Avalon Flow can't tell which one person asked for this, so nothing was saved. Ask them to say it in a message.",
    );
  const [owner] = yield* sql<{ personId: string }>`SELECT owner_person_id AS "personId"
    FROM avalon_agents WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`;
  const ownerId = owner === undefined ? null : AvalonPersonId.make(owner.personId);
  const named = (input.person ?? "me").trim();
  const lower = named.toLowerCase();
  const target =
    lower === "me" || lower === ""
      ? { personId: asker }
      : lower === "owner" && ownerId !== null
        ? { personId: ownerId }
        : yield* personNamed(lead.orgId, named).pipe(
            Effect.flatMap((found) =>
              found._tag === "found"
                ? Effect.succeed({ personId: found.item.id })
                : Effect.fail(
                    new AvalonChatError({
                      reason: found._tag === "none" ? "not_found" : "invalid_state",
                      message: `${personMiss(named, found)} Nothing was saved.`,
                    }),
                  ),
            ),
          );
  if (target.personId !== asker && input.talkStyle !== undefined)
    return yield* refused("Only they can say how they like to be spoken to.");
  if (target.personId !== asker && input.instructions !== undefined)
    return yield* refused("Only they can give their own instructions for you.");
  if (target.personId !== asker && !(yield* ownerLevel(lead.orgId, asker)))
    return yield* refused("A teammate changes only their own profile.");
  const { instructions, ...profile } = input;
  const own =
    instructions === undefined ? undefined : yield* saveInstructions(lead, asker, instructions);
  const now = (yield* DateTime.now).epochMilliseconds;
  const set = yield* profileSets(profile, now);
  if (set.length === 1) {
    if (own !== undefined) return { saved: own };
    return yield* refused("Say what to change: nothing was given to save.");
  }
  const changed = [
    input.displayName === undefined ? null : "name",
    input.roleTags === undefined ? null : "roles",
    input.skills === undefined ? null : "skills",
    input.timeZone === undefined ? null : "time zone",
    input.workHours === undefined ? null : "working hours",
    input.talkStyle === undefined ? null : "how they like to be spoken to",
  ].filter((part) => part !== null);
  const turn = { orgId: lead.orgId, agentId: lead.agentId, wakeupId: lead.wakeupId };
  const stamp = yield* outsideStamp(turn);
  const mail = stamp === undefined ? yield* privateTo(turn) : null;
  if (stamp !== undefined || mail !== null) {
    const [current] = yield* sql<{ name: string; updatedAt: number | null }>`SELECT
        display_name AS name, profile_updated_at AS "updatedAt" FROM avalon_people
      WHERE org_id = ${lead.orgId} AND person_id = ${target.personId}`;
    const patch: ProfilePlan["patch"] = {
      ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
      ...(input.roleTags === undefined ? {} : { roleTags: input.roleTags }),
      ...(input.skills === undefined ? {} : { skills: input.skills }),
      ...(input.timeZone === undefined ? {} : { timeZone: input.timeZone }),
      ...(input.workHours === undefined ? {} : { workHours: input.workHours }),
      ...(input.talkStyle === undefined ? {} : { talkStyle: input.talkStyle }),
    };
    const lines = [
      input.displayName === undefined ? null : `Name: ${input.displayName}`,
      input.roleTags === undefined ? null : `Roles: ${input.roleTags.join(", ") || "none"}`,
      input.skills === undefined ? null : `Skills: ${input.skills.trim() || "none"}`,
      input.timeZone === undefined ? null : `Time zone: ${input.timeZone ?? "cleared"}`,
      input.workHours === undefined
        ? null
        : `Working hours: ${input.workHours === null ? "cleared" : `${input.workHours.start}–${input.workHours.end}`}`,
      input.talkStyle === undefined
        ? null
        : `How to speak to them: ${input.talkStyle.trim() || "cleared"}`,
    ].filter((part) => part !== null);
    yield* holdProfileCard(lead, {
      personId: target.personId,
      ...(target.personId === asker ? {} : { asker }),
      name: current?.name ?? "their",
      slot: "profile",
      baseUpdatedAt: current?.updatedAt ?? null,
      patch,
      summary: changed.join(", "),
      lines,
      after: stamp ?? null,
    });
    const who = target.personId === asker ? (current?.name ?? "they") : "the asker";
    const waiting = `Not saved yet: this turn read outside text, so ${who} has a card showing the ${changed.join(", ")} change, and nothing changes until they tap Apply. Say in one line it waits for their tap; don't say it's saved.`;
    return { saved: own === undefined ? waiting : `${waiting} ${own}` };
  }
  yield* reholdAfter(
    lead.orgId,
    target.personId,
    sql`UPDATE avalon_people SET ${sql.csv(set)}
      WHERE org_id = ${lead.orgId} AND person_id = ${target.personId}`,
  );
  yield* (yield* AvalonRefreshObserver).touch(lead.orgId, "people");
  const [saved] = yield* sql<{ name: string }>`SELECT display_name AS name FROM avalon_people
    WHERE org_id = ${lead.orgId} AND person_id = ${target.personId}`;
  const line = `Saved ${saved?.name ?? "their"}'s ${changed.join(", ")}.`;
  return { saved: own === undefined ? line : `${line} ${own}` };
});
