import { AvalonChatError, AvalonPersonId, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonHandoverThing } from "@t3tools/contracts/avalonHandovers";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { Operations, resolve as resolveOperations } from "../operations/Operations.ts";
import type { HandoverPlan, ServiceReachPlan } from "../widgets/cardPlans.ts";
import * as Handovers from "./AvalonHandovers.ts";
import { isOwnerLevelSql } from "./AvalonAccess.ts";

// What Avalon's handover card says, and its tap: the owner level gives or takes back, once.

/** What an access card an agent's turn put up is asked under, and the chat it was asked from. */
export const HANDOVER_CARD = STORED_ID.handover;

/** Each handover as a sentence names it, and what holding it lets someone do. */
export const HANDOVER_WORDS: Record<AvalonHandoverThing, { name: string; lets: string }> = {
  money: { name: "Money", lets: "see Money" },
  books: {
    name: "the books",
    lets: "answer questions about bills and payments, and see money papers",
  },
  clients: { name: "Clients and Deals", lets: "work in Clients and Deals" },
  people: { name: "People", lets: "invite and remove teammates and their devices" },
  agents: {
    name: "Agents",
    lets: "create agents and set their instructions, check-ins and team rules",
  },
  connections: { name: "Connections", lets: "connect services and approve their tools" },
  mailbox: { name: "a shared mailbox", lets: "read and send from it" },
  files: { name: "Files", lets: "organise company files, who reads them, and the trash" },
  company: {
    name: "Company",
    lets: "change company details, time zone and AI limits, and pause and resume the company",
  },
};

export const handoverShown = (plan: Pick<HandoverPlan, "give" | "personName" | "thingName">) =>
  plan.give
    ? {
        label: "Give it",
        line: `Gives ${plan.personName} ${plan.thingName} until an owner takes it back`,
      }
    : { label: "Take it back", line: `Takes ${plan.thingName} back from ${plan.personName}` };

/** Why the card no longer stands: its teammate left or became an owner, or the mailbox went. */
export const handoverGone = Effect.fn("AvalonHandovers.cardGone")(function* (
  orgId: AvalonOrgId,
  plan: HandoverPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [person] = yield* sql<{ removedAt: number | null; top: number }>`SELECT
      p.removed_at AS "removedAt", ${sql.literal(isOwnerLevelSql("p"))} AS top
    FROM avalon_people p WHERE p.org_id = ${orgId} AND p.person_id = ${plan.personId}`;
  if (person === undefined || person.removedAt !== null)
    return `${plan.personName} isn't on the team now`;
  if (person.top === 1) return `${plan.personName} is an owner now and holds everything`;
  if (plan.thing === "mailbox") {
    const [box] = yield* sql`SELECT 1 FROM avalon_connections WHERE org_id = ${orgId}
      AND connection_id = ${plan.scope ?? ""} AND person_id IS NULL AND removed_at IS NULL`;
    if (box === undefined) return `${plan.thingName} was disconnected`;
  }
  return undefined;
});

/** The owner level's tap: applies exactly the card's handover, as that person, once. */
export const runHandover = Effect.fn("AvalonHandovers.runCard")(function* (
  tap: {
    readonly orgId: AvalonOrgId;
    readonly personId: AvalonPersonId;
    readonly widget: { readonly chatId: string };
  },
  plan: HandoverPlan,
) {
  const ops = yield* resolveOperations();
  const service = yield* Handovers.make.pipe(Effect.provideService(Operations, ops));
  const actor = { orgId: tap.orgId, personId: tap.personId, via: "card" } as const;
  const input = {
    orgId: tap.orgId,
    personId: AvalonPersonId.make(plan.personId),
    thing: plan.thing,
    ...(plan.scope === undefined ? {} : { scope: plan.scope }),
  };
  yield* (plan.give ? service.give(actor, input) : service.takeBack(actor, input)).pipe(
    Effect.catchTags({
      EnvironmentAuthorizationError: (error) =>
        Effect.fail(new AvalonChatError({ reason: "not_allowed", message: error.message })),
    }),
  );
  return plan.give
    ? {
        title: "Given",
        text: `${plan.personName} holds ${plan.thingName} until an owner takes it back.`,
      }
    : { title: "Taken back", text: `${plan.personName} no longer holds ${plan.thingName}.` };
});

export const serviceReachShown = (plan: ServiceReachPlan) =>
  plan.open
    ? { button: "Let them", line: `Lets every teammate use ${plan.service}` }
    : { button: "Owners only", line: `Keeps ${plan.service} to the owners` };

/** Why the card no longer stands: the service went, or is that way already. */
export const serviceReachGone = Effect.fn("AvalonHandovers.serviceGone")(function* (
  orgId: AvalonOrgId,
  plan: ServiceReachPlan,
) {
  const sql = yield* SqlClient.SqlClient;
  const [found] = yield* sql<{ teammates: number }>`SELECT teammates_allowed AS teammates
    FROM avalon_connections
    WHERE org_id = ${orgId} AND connection_id = ${plan.connectionId} AND kind = 'remote'
      AND person_id IS NULL AND removed_at IS NULL`;
  if (found === undefined) return `${plan.service} was disconnected`;
  if ((found.teammates !== 0) === plan.open)
    return plan.open
      ? `Teammates can use ${plan.service} already`
      : `${plan.service} is only the owners' already`;
  return undefined;
});

export const HANDOVER_OWNERS_ONLY = new AvalonChatError({
  reason: "not_allowed",
  message: "Only an owner gives or takes back what an owner does.",
});
