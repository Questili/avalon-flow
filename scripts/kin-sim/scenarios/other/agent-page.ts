import { failedRead, type FaultKind } from "./read-faults.ts";

export const agentOpen = {
  web: "/kin?agent=$financeAgentId",
  phone: "/kin/$environmentId/$orgId/leads/$financeAgentId",
};
const method = "kin.lead.page";

export const agentPageFault = (kind: FaultKind) =>
  failedRead(kind, {
    id: "agent-page",
    screen: "Finance's agent page",
    method,
    what: "Couldn't load this agent",
    open: agentOpen,
    catalogue: "web.agent-page.failed-kin-agent-page-loadfailed",
  });
