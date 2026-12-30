import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { tellOwners } from "../../bell/bell.ts";
import { AvalonChatService } from "../../chat/AvalonChatServiceKey.ts";
import { DAY_MS } from "../../durations.ts";
import { CHIEF_OF_STAFF_DOMAIN, liveLead } from "../../lead/orgLeads.ts";
import { ownerLevel } from "../../people/AvalonAccess.ts";
import { cutText } from "../../text.ts";
import type { SpaceOpenPlan } from "../../widgets/cardPlans.ts";
import { NO_SPACES, settledAs } from "../settled.ts";
import { SpaceBuildHost } from "./build.ts";

/*
 * A teammate asks to open a Space that is closed to them. The owners get one card for it, whoever
 * of them answers first, and a No is not asked over again.
 */

/** The longest a host ask may live (`AvalonAsks.open`); asking again after it is a new card. */
const ASK_LIFE_MS = 30 * DAY_MS;
/** Roles an owner can tell apart on one card. With more, they choose on the teammate's own page. */
const MOST_WAYS = 3;
const aboutOf = (space: string, personId: string) => `space-open:${space}:${personId}`;

const buildHost = Effect.gen(function* () {
  const build = yield* SpaceBuildHost;
  return (
    build ??
    (yield* new AvalonChatError({
      reason: "unavailable",
      message: NO_SPACES,
    }))
  );
});

/** Whether asking now would only repeat a card that is open, or one the owners said No to. */
const isSettled = Effect.fn("SpaceAskToOpen.isSettled")(function* (
  orgId: AvalonOrgId,
  space: string,
  personId: string,
) {
  const sql = yield* SqlClient.SqlClient;
  const [last] = yield* sql<{ settled: number }>`SELECT
      a.ending IS NULL OR (a.ending = 'answered' AND json_extract(p.plan_json, '$.open') = 0) AS settled
    FROM avalon_asks a JOIN avalon_card_plans p ON p.org_id = a.org_id AND p.widget_id = a.widget_id
    JOIN avalon_widgets w ON w.org_id = a.org_id AND w.widget_id = a.widget_id
    WHERE a.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'space_open'
      -- The ask stores the label. Only the widget keeps the chosen option id.
      AND (a.ending IS NOT 'answered' OR p.option_id = json_extract(w.state_json, '$.answer.optionId'))
      AND json_extract(p.plan_json, '$.space') = ${space}
      AND json_extract(p.plan_json, '$.personId') = ${personId}
    ORDER BY a.serial DESC LIMIT 1`;
  return last?.settled === 1;
});

/** What a button's own line holds. Longer, and what it gives would be cut right beside the button. */
const LINE_MAX = 200;
const isLine = (says: string) => says.length <= LINE_MAX && !says.includes("\n");
export const spaceOpenShown = ({ open, as, says }: SpaceOpenPlan) => ({
  button: !open ? "No" : as === undefined ? "Let them in" : `As ${as}`,
  line: open && as === undefined && isLine(says) ? says : "",
});

/**
 * Asks the owners to open a Space to this person. What it answers never says whether there is such a
 * Space: the reader of a closed one is told the same as the reader of an address that never was.
 */
export const askToOpen = Effect.fn("SpaceAskToOpen.ask")(
  function* (input: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly space: string;
  }) {
    const { orgId, personId, space } = input;
    const build = yield* buildHost;
    const found = yield* build.waysIn(orgId, space, personId);
    if (found === undefined || (yield* isSettled(orgId, space, personId))) return;
    const { spaceName, personName, ways, isUsual, isOpen, hasRoles } = found;
    if (isOpen && ways.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    const question = cutText(`Let ${personName} open ${spaceName}?`, 240);
    if (lead === undefined || ways.length === 0 || ways.length > MOST_WAYS)
      return yield* tellOwners({
        orgId,
        coOwners: true,
        news: {
          id: aboutOf(space, personId),
          title: `${personName} asks to open ${spaceName}`,
          line: hasRoles ? "Choose their role" : "It has no role to give them",
          to: { _tag: "person", personId },
        },
      });
    const now = yield* Clock.currentTimeMillis;
    const about = { kind: "space_open", space, spaceName, personId, personName } as const;
    const plans: ReadonlyArray<SpaceOpenPlan> = [
      ...ways.map(({ name, gives, says, mark }) => ({
        ...about,
        open: true,
        gives,
        says,
        mark,
        ...(isUsual ? {} : { as: name }),
      })),
      { ...about, open: false, gives: [], says: "", mark: "" },
    ];
    yield* (yield* AvalonChatService).openHostAsk({
      source: "host",
      orgId,
      agentId: AvalonAgentId.make(lead.agentId),
      to: { level: "owner" },
      about: [aboutOf(space, personId)],
      clientId: `${aboutOf(space, personId)}:${now}`,
      expiresAt: now + ASK_LIFE_MS,
      render: () => ({
        question,
        // Said once: on the button itself, else whole above the buttons.
        ...(plans.some((plan) => spaceOpenShown(plan).line !== "")
          ? {}
          : {
              detail: ways
                .map(({ name, says }) => (isUsual ? says : `As ${name}: ${says}`))
                .join("\n\n"),
            }),
        options: plans.map((plan) => ({
          label: spaceOpenShown(plan).button,
          kind: plan.open ? ("yes" as const) : ("no" as const),
        })),
        plans: plans.map((plan) => ({
          plan,
          label: spaceOpenShown(plan).button,
          line: spaceOpenShown(plan).line,
        })),
      }),
    });
  },
  settledAs("Asking to open a Space failed", NO_SPACES),
);

const isSame = (one: SpaceOpenPlan["gives"], other: SpaceOpenPlan["gives"]) =>
  one.length === other.length &&
  one.every((gives, at) => {
    const { space, version, role } = other[at]!;
    return gives.space === space && gives.version === version && gives.role === role;
  });

/**
 * Why the card no longer stands: an owner approved these roles of these versions, giving exactly
 * this. Anything else is a new question, even when its words come out the same.
 */
export const spaceOpenGone = Effect.fn("SpaceAskToOpen.gone")(function* (
  orgId: AvalonOrgId,
  plan: SpaceOpenPlan,
) {
  if (!plan.open) return undefined;
  const now = yield* (yield* buildHost).waysIn(orgId, plan.space, plan.personId);
  if (now === undefined) return `${plan.personName} can't be let into ${plan.spaceName} any more`;
  if (now.isOpen && now.ways.length === 0)
    return `${plan.personName} can open ${plan.spaceName} already`;
  const stands = now.ways.some(
    (way) => isSame(way.gives, plan.gives) && way.says === plan.says && way.mark === plan.mark,
  );
  return stands ? undefined : `what this gives in ${plan.spaceName} changed since it was asked`;
});

/**
 * An owner's tap: gives the sealed roles of the sealed versions, or leaves the Space closed. Read
 * again here, in the tap's transaction, so nothing that moved after the check is given.
 */
export const runSpaceOpen = Effect.fn("SpaceAskToOpen.run")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  plan: SpaceOpenPlan,
) {
  const { orgId, personId } = tap;
  const { spaceName, personName, gives } = plan;
  if (!plan.open)
    return { title: "Not opened", text: `${spaceName} stays closed to ${personName}.` };
  const gone = yield* spaceOpenGone(orgId, plan);
  if (gone !== undefined)
    return yield* new AvalonChatError({
      reason: "invalid_state",
      message: `${cutText(gone.charAt(0).toUpperCase() + gone.slice(1), 300)}, so nothing was given.`,
    });
  yield* (yield* buildHost).setRoles(
    { orgId, personId, owner: yield* ownerLevel(orgId, personId) },
    {
      read: gives.map(({ space, version }) => ({ space, version })),
      changes: gives.map(({ space, role }) => ({ space, role, person: plan.personId, has: true })),
    },
  );
  return { title: "Opened", text: `${personName} can open ${spaceName} now.` };
});

/** Let in another way: a card that still asks for it closes. */
export const askedOpened = Effect.fn("SpaceAskToOpen.opened")(function* (
  orgId: AvalonOrgId,
  given: ReadonlyArray<{
    readonly space: string;
    readonly person: string | null;
    readonly has: boolean;
  }>,
) {
  const chat = yield* AvalonChatService;
  for (const { space, person, has } of given)
    if (has && person !== null)
      yield* chat.mootAsks({
        orgId,
        reason: {
          kind: "record",
          key: aboutOf(space, person),
          state: "opened",
          text: "An owner opened it to them already.",
        },
      });
});
