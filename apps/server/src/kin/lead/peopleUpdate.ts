import {
  KIN_AGENT_INSTRUCTIONS_MAX,
  KinChatError,
  KinPeopleUpdateProfileInput,
  KinPersonId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { KinRefreshObserver } from "../chat/KinRefreshHub.ts";
import { privateTo } from "../connections/privateTurn.ts";
import { mailboxPerson } from "../connections/turnMailbox.ts";
import { ownerLevel } from "../people/KinAccess.ts";
import { personMiss, personNamed } from "../people/personNamed.ts";
import { profileSets } from "../people/profileFields.ts";
import { reholdAfter } from "../triggers/quietHold.ts";
import { turnAsker } from "./Audience.ts";
import { tooLong, writeInstructions } from "./agentInstructions.ts";
import { holdInstructionsCard } from "./characterCard.ts";
import type { resolveLead } from "./LeadMemory.ts";
import { outsideStamp } from "./OutsideContent.ts";

const { displayName, roleTags, skills, timeZone, workHours, talkStyle } =
  KinPeopleUpdateProfileInput.fields;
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

const refused = (message: string) => new KinChatError({ reason: "not_allowed", message });

type Lead = Effect.Success<ReturnType<typeof resolveLead>>;

/**
 * The asker's own instructions for this agent, only from a turn that is theirs alone. After
 * outside text or someone's mail they go to the asker as a card, unwritten until their tap.
 */
const saveInstructions = Effect.fn("KinPeopleUpdate.instructions")(function* (
  lead: Lead,
  asker: KinPersonId,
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
    if (body.trim().length > KIN_AGENT_INSTRUCTIONS_MAX) return yield* tooLong;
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
 * Saves a profile for the one person who asked, with their own rights: anyone their own, the
 * owner anyone's, a co-owner a member's. A change no single person asked for is never saved.
 */
export const updatePeople = Effect.fn("KinPeopleUpdate.update")(function* (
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
    FROM kin_agents WHERE org_id = ${lead.orgId} AND agent_id = ${lead.agentId}`;
  const ownerId = owner === undefined ? null : KinPersonId.make(owner.personId);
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
                    new KinChatError({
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
  if (target.personId !== asker) {
    const level = (person: KinPersonId) => ownerLevel(lead.orgId, person);
    if (!(yield* level(asker))) return yield* refused("A teammate changes only their own profile.");
    if (target.personId === ownerId && asker !== ownerId)
      return yield* refused("Only the owner changes the owner's profile.");
    if (asker !== ownerId && (yield* level(target.personId)))
      return yield* refused("Only the owner changes a co-owner's profile.");
  }
  const { instructions, ...profile } = input;
  const own =
    instructions === undefined ? undefined : yield* saveInstructions(lead, asker, instructions);
  const now = (yield* DateTime.now).epochMilliseconds;
  const set = yield* profileSets(profile, now);
  if (set.length === 1) {
    if (own !== undefined) return { saved: own };
    return yield* refused("Say what to change: nothing was given to save.");
  }
  yield* reholdAfter(
    lead.orgId,
    target.personId,
    sql`UPDATE kin_people SET ${sql.csv(set)}
      WHERE org_id = ${lead.orgId} AND person_id = ${target.personId}`,
  );
  yield* (yield* KinRefreshObserver).touch(lead.orgId, "people");
  const [saved] = yield* sql<{ name: string }>`SELECT display_name AS name FROM kin_people
    WHERE org_id = ${lead.orgId} AND person_id = ${target.personId}`;
  const changed = [
    input.displayName === undefined ? null : "name",
    input.roleTags === undefined ? null : "roles",
    input.skills === undefined ? null : "skills",
    input.timeZone === undefined ? null : "time zone",
    input.workHours === undefined ? null : "working hours",
    input.talkStyle === undefined ? null : "how they like to be spoken to",
  ].filter((part) => part !== null);
  const line = `Saved ${saved?.name ?? "their"}'s ${changed.join(", ")}.`;
  return { saved: own === undefined ? line : `${line} ${own}` };
});
