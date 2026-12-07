import { expect, it } from "vite-plus/test";
import { listScenarios } from "../core/scenarios.ts";
import { planPhone } from "./plan.ts";

it("uses the fixture resolver's placeholders for client, host, and scheduled links", async () => {
  const checks = [
    ["clients", "clients.client-vendor-empty", "clients/C-1"],
    ["clients", "clients.deal-page-open", "deals/DL-501"],
    ["dev-host", "dev-host.memory-one", "memory"],
    ["dev-host", "dev-host.card-host-trouble", "chats/{chiefChat}"],
    ["scheduled", "scheduled.list-one", "scheduled"],
  ] as const;
  for (const [area, id, route] of checks) {
    const scenarios = await listScenarios(`scripts/kin-sim/scenarios/${area}`);
    const match = scenarios.find(({ scenario }) => scenario.id === id);
    expect(match, id).toBeDefined();
    expect(planPhone(match!.scenario, "kin-dev").link, id).toBe(
      `kin-dev://kin/{environmentId}/{orgId}/${route}`,
    );
  }
});
