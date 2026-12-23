import { expect, it } from "vite-plus/test";

import { avalonSetUpChief } from "./avalonSetUp.ts";

it("asks the live Chief of staff, the same one on every client", () => {
  const leads = [
    { agentId: "lead-c", domain: "chief-of-staff" },
    { agentId: "lead-a", domain: "chief-of-staff", retired: "2026-11-01" },
    { agentId: "lead-b", domain: "chief-of-staff" },
    { agentId: "lead-0", domain: "finance" },
    { agentId: "lead-d", domain: "chief" },
  ];
  expect(avalonSetUpChief(leads)?.agentId).toBe("lead-b");
  expect(avalonSetUpChief(leads.slice(3, 4))).toBeNull();
  // An area people commonly mean by it is the same seat, as the host reads it.
  expect(avalonSetUpChief(leads.slice(3))?.agentId).toBe("lead-d");
});
