import { KinAgentId, KinChatError, type KinLeadProfile } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  kinAgentGroups,
  kinNextTeamAgentChoices,
  kinRestoreProblem,
  kinRetireOffer,
} from "./kinAgentRetire.ts";

const refusal = (reason: KinChatError["reason"]) =>
  new KinChatError({ reason, message: "The host's own words, never shown." });

describe("retiring an agent", () => {
  it("splits the owner's agents into the ones at work and the retired ones", () => {
    const lead = (agentId: string, retired: boolean) =>
      ({
        agentId,
        ...(retired ? { retired: { at: "2026-11-10T09:00:00.000Z", byPersonId: null } } : {}),
      }) as unknown as KinLeadProfile;
    const groups = kinAgentGroups([lead("tech", false), lead("old", true), lead("growth", false)]);
    expect(groups.active.map((held) => held.agentId)).toEqual(["tech", "growth"]);
    expect(groups.retired.map((held) => held.agentId)).toEqual(["old"]);
    // Only the team agent asks who teammates talk to instead, among the other active ones.
    const leads = [lead("tech", false), lead("old", true), lead("growth", false)];
    expect(
      kinNextTeamAgentChoices({ leads, teamAgentId: KinAgentId.make("growth") }, "tech"),
    ).toBeNull();
    expect(
      kinNextTeamAgentChoices({ leads, teamAgentId: KinAgentId.make("tech") }, "tech")?.map(
        (held) => held.agentId,
      ),
    ).toEqual(["growth"]);
  });

  it("offers Retire only while another active agent stays", () => {
    expect(kinRetireOffer({ name: "Tech lead" }, 2)).toEqual({ offered: true });
    expect(kinRetireOffer({ name: "Tech lead" }, 1)).toEqual({
      offered: false,
      why: "Tech lead is your only active agent, so it can't be retired. Add another agent first.",
    });
  });

  it("says why a restore was refused, and never the host's own message", () => {
    expect(kinRestoreProblem(refusal("conflict"), "Finance")).toBe(
      "An active agent already uses this name. Rename one first.",
    );
    expect(kinRestoreProblem(refusal("not_allowed"), "Finance")).toBe(
      "Only the person who set up this agent can restore it.",
    );
    expect(kinRestoreProblem(new Error("socket closed"), "Finance")).toBe(
      "Couldn't restore Finance. Check your connection to the server and try again.",
    );
  });
});
