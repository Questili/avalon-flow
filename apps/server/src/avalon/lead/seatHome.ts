import type { AvalonAgentId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { seatOf } from "./characterDefaults.ts";
import { isEngineeringDomain } from "./t3Tools.ts";

/**
 * Money tools an engineering or social lead leaves to the seat they belong to, once
 * the company has a lead in it; with none, every lead keeps them.
 */
const SEAT_HOME: Readonly<Record<string, string>> = {
  bills_add: "finance",
  bills_list: "finance",
  bill_set: "finance",
  bill_recut: "finance",
  bill_cut: "finance",
  bill_read: "finance",
};
const LEAVES_TO_HOME: ReadonlySet<string> = new Set(["engineering", "social"]);

export const seatHomeOf = (name: string) =>
  Object.hasOwn(SEAT_HOME, name) ? SEAT_HOME[name] : undefined;

/** Whether a lead in `lead.seat` leaves `name` to the company's lead in its home seat. */
export const leftToHome = (
  name: string,
  lead: { readonly seat: string; readonly others: ReadonlyArray<string> },
) => {
  const home = seatHomeOf(name);
  return home !== undefined && LEAVES_TO_HOME.has(lead.seat) && lead.others.includes(home);
};

/**
 * Whether a lead's own owner-only thread lists `name`, as `visibleOnAvalonEndpoint` decides it: not a
 * tool its seat leaves to another lead.
 */
export const leadListsTool = Effect.fn("AvalonSeatHome.leadListsTool")(
  function* (orgId: AvalonOrgId, agentId: AvalonAgentId, name: string) {
    if (seatHomeOf(name) === undefined) return true;
    const sql = yield* SqlClient.SqlClient;
    const leads = yield* sql<{ domain: string; own: number }>`SELECT l.domain,
        l.agent_id = ${agentId} AS own FROM avalon_leads l
      JOIN avalon_agents a ON a.org_id = l.org_id AND a.agent_id = l.agent_id AND a.retired_at IS NULL
      WHERE l.org_id = ${orgId} ORDER BY own DESC, l.agent_id`;
    const own = leads[0];
    if (own === undefined || own.own !== 1) return false;
    return !leftToHome(name, {
      seat: isEngineeringDomain(own.domain) ? "engineering" : seatOf(own.domain),
      others: leads.slice(1).map((lead) => seatOf(lead.domain)),
    });
  },
  Effect.catchCause((cause) =>
    Effect.logWarning("Avalon seat tool check failed", { cause }).pipe(Effect.as(false)),
  ),
);
