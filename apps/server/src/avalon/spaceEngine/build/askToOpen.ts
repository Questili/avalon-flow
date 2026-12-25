import {
  AvalonAgentId,
  AvalonChatError,
  type AvalonOrgId,
  AvalonPersonId,
} from "@t3tools/contracts";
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
      a.ending IS NULL OR (a.ending = 'answered' AND NOT EXISTS (SELECT 1 FROM avalon_card_plans y
        WHERE y.org_id = a.org_id AND y.widget_id = a.widget_id
          AND y.option_id = json_extract(a.answer_json, '$.button')
          AND json_extract(y.plan_json, '$.open') = 1)) AS settled
    FROM avalon_asks a JOIN avalon_card_plans p ON p.org_id = a.org_id AND p.widget_id = a.widget_id
    WHERE a.org_id = ${orgId} AND json_extract(p.plan_json, '$.kind') = 'space_open'
      AND json_extract(p.plan_json, '$.space') = ${space}
      AND json_extract(p.plan_json, '$.personId') = ${personId}
    ORDER BY a.serial DESC LIMIT 1`;
  return last?.settled === 1;
});

export const spaceOpenShown = ({ open }: SpaceOpenPlan) => ({
  button: open ? "Let them in" : "No",
  line: "",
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
    const way = yield* build.wayIn(orgId, space, personId);
    if (way === undefined || (yield* isSettled(orgId, space, personId))) return;
    const { spaceName, personName, gives, says } = way;
    const sql = yield* SqlClient.SqlClient;
    const lead = yield* liveLead(sql, orgId, { prefer: CHIEF_OF_STAFF_DOMAIN });
    const question = cutText(`Let ${personName} open ${spaceName}?`, 240);
    if (lead === undefined || gives.length === 0)
      return yield* tellOwners({
        orgId,
        coOwners: true,
        news: {
          id: aboutOf(space, personId),
          title: `${personName} asks to open ${spaceName}`,
          line: gives.length === 0 ? "It has no role to give them" : "Choose their role",
          to: { _tag: "person", personId },
        },
      });
    const now = yield* Clock.currentTimeMillis;
    const plans = [true, false].map((open): SpaceOpenPlan => ({
      kind: "space_open",
      open,
      space,
      spaceName,
      personId,
      personName,
      gives,
      says,
    }));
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
        detail: says,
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

/** Why the card no longer stands. An update that leaves what it says as it was is no reason. */
export const spaceOpenGone = Effect.fn("SpaceAskToOpen.gone")(function* (
  orgId: AvalonOrgId,
  plan: SpaceOpenPlan,
) {
  if (!plan.open) return undefined;
  const way = yield* (yield* buildHost).wayIn(orgId, plan.space, plan.personId);
  if (way === undefined) return `${plan.personName} can't be let into ${plan.spaceName} any more`;
  if (way.gives.length === 0) return `${plan.personName} can open ${plan.spaceName} already`;
  return way.says === plan.says ? undefined : `what this gives in ${plan.spaceName} changed`;
});

/** An owner's tap: gives exactly the roles the card spoke of, once, or leaves the Space closed. */
export const runSpaceOpen = Effect.fn("SpaceAskToOpen.run")(function* (
  tap: { readonly orgId: AvalonOrgId; readonly personId: AvalonPersonId },
  plan: SpaceOpenPlan,
) {
  const { orgId, personId } = tap;
  const { spaceName, personName } = plan;
  if (!plan.open)
    return { title: "Not opened", text: `${spaceName} stays closed to ${personName}.` };
  const build = yield* buildHost;
  const way = yield* build.wayIn(orgId, plan.space, plan.personId);
  const gives = way?.gives ?? [];
  yield* build.setRoles(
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
