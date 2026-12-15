import {
  KinChatError,
  KinPersonId,
  type KinHandoverThing,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";

import { Operations } from "../operations/Operations.ts";
import type { HandoverPlan } from "../widgets/cardPlans.ts";
import * as Handovers from "./KinHandovers.ts";
import { isOwnerLevelSql } from "./KinAccess.ts";

// What Kin's handover card says, and its tap: the owner level gives or takes back, once.

/** Each handover as a sentence names it, and what holding it lets someone do. */
export const HANDOVER_WORDS: Record<KinHandoverThing, { name: string; lets: string }> = {
  money: { name: "Money", lets: "see Money" },
  books: { name: "the books", lets: "record and confirm money" },
  clients: { name: "Clients and Deals", lets: "work in Clients and Deals" },
  people: { name: "People", lets: "invite and remove teammates and their devices" },
  agents: { name: "Agents", lets: "create agents and set their instructions and team rules" },
  connections: { name: "Connections", lets: "connect services and approve their tools" },
  mailbox: { name: "a shared mailbox", lets: "read and send from it" },
  files: { name: "Files", lets: "organise company files, who reads them, and the trash" },
  company: { name: "Company", lets: "change company details, check-ins, updates and limits" },
};

export const handoverShown = (plan: Pick<HandoverPlan, "give" | "personName" | "thingName">) =>
  plan.give
    ? {
        label: "Give it",
        line: `${plan.personName} holds ${plan.thingName} until an owner takes it back`,
      }
    : { label: "Take it back", line: `${plan.personName} no longer holds ${plan.thingName}` };

/** Why the card no longer stands: its teammate left or became an owner, or the mailbox went. */
export const handoverGone = Effect.fn("KinHandovers.cardGone")(function* (
  orgId: KinOrgId,
  plan: HandoverPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ removedAt: number | null; top: number }>`SELECT
      p.removed_at AS "removedAt", ${sql.literal(isOwnerLevelSql("p"))} AS top
    FROM kin_people p WHERE p.org_id = ${orgId} AND p.person_id = ${plan.personId}`;
  if (person === undefined || person.removedAt !== null)
    return `${plan.personName} isn't on the team now`;
  if (person.top === 1) return `${plan.personName} is an owner now and holds everything`;
  if (plan.thing === "mailbox") {
    const [box] = yield* sql`SELECT 1 FROM kin_connections WHERE org_id = ${orgId}
      AND connection_id = ${plan.scope ?? ""} AND person_id IS NULL AND removed_at IS NULL`;
    if (box === undefined) return `${plan.thingName} was disconnected`;
  }
  return undefined;
});

/** The owner level's tap: applies exactly the card's handover, as that person, once. */
export const runHandover = Effect.fn("KinHandovers.runCard")(function* (
  tap: {
    readonly orgId: KinOrgId;
    readonly personId: KinPersonId;
    readonly widget: { readonly chatId: string };
  },
  plan: HandoverPlan,
) {
  // The host's services hold the ledger; the tap's own context doesn't name it.
  const ops = yield* Effect.serviceOption(Operations);
  if (Option.isNone(ops))
    return yield* new KinChatError({
      reason: "unavailable",
      message: "Avalon Flow is unavailable.",
    });
  const service = yield* Handovers.make.pipe(Effect.provideService(Operations, ops.value));
  const actor = { orgId: tap.orgId, personId: tap.personId, via: "card" } as const;
  const input = {
    orgId: tap.orgId,
    personId: KinPersonId.make(plan.personId),
    thing: plan.thing,
    ...(plan.scope === undefined ? {} : { scope: plan.scope }),
  };
  yield* (plan.give ? service.give(actor, input) : service.takeBack(actor, input)).pipe(
    Effect.catchTags({
      EnvironmentAuthorizationError: (error) =>
        Effect.fail(new KinChatError({ reason: "not_allowed", message: error.message })),
    }),
  );
  return plan.give
    ? {
        title: "Given",
        text: `${plan.personName} holds ${plan.thingName} until an owner takes it back.`,
      }
    : { title: "Taken back", text: `${plan.personName} no longer holds ${plan.thingName}.` };
});

export const HANDOVER_OWNERS_ONLY = new KinChatError({
  reason: "not_allowed",
  message: "Only an owner gives or takes back what an owner does.",
});
