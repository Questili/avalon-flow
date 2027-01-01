import { AvalonAgentId, AvalonChatError } from "@t3tools/contracts/avalonChat";
import type { AvalonLeadProfile } from "@t3tools/contracts/avalonLead";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonAgentGroups,
  avalonNextTeamAgentChoices,
  avalonRestoreProblem,
  avalonRetireOffer,
  avalonRetireProblem,
  avalonRetiredDirectAgentId,
  avalonRetiredWhen,
} from "./avalonAgentRetire.ts";

const refusal = (reason: AvalonChatError["reason"]) =>
  new AvalonChatError({ reason, message: "The host's own words, never shown." });

describe("retiring an agent", () => {
  it("splits the owner's agents into the ones at work and the retired ones", () => {
    const lead = (agentId: string, retired: boolean) =>
      ({
        agentId,
        ...(retired ? { retired: { at: "2026-11-10T09:00:00.000Z", byPersonId: null } } : {}),
      }) as unknown as AvalonLeadProfile;
    const groups = avalonAgentGroups([
      lead("tech", false),
      lead("old", true),
      lead("growth", false),
    ]);
    expect(groups.active.map((held) => held.agentId)).toEqual(["tech", "growth"]);
    expect(groups.retired.map((held) => held.agentId)).toEqual(["old"]);
    // Only the team agent asks who teammates talk to instead, among the other active ones.
    const leads = [lead("tech", false), lead("old", true), lead("growth", false)];
    expect(
      avalonNextTeamAgentChoices({ leads, teamAgentId: AvalonAgentId.make("growth") }, "tech"),
    ).toBeNull();
    expect(
      avalonNextTeamAgentChoices({ leads, teamAgentId: AvalonAgentId.make("tech") }, "tech")?.map(
        (held) => held.agentId,
      ),
    ).toEqual(["growth"]);
  });

  it("offers Retire only while another active agent stays", () => {
    expect(avalonRetireOffer({ name: "Tech lead" }, 2)).toEqual({ offered: true });
    expect(avalonRetireOffer({ name: "Tech lead" }, 1)).toEqual({
      offered: false,
      why: "Tech lead is your only active agent, so it can't be retired. Add another agent first.",
    });
  });

  it.each([
    ["invalid_state", "Tech lead is your only active agent"],
    ["not_allowed", "Only the person who set up this agent can retire it."],
    ["not_found", "This agent is no longer here."],
    ["unavailable", "Agents aren't running right now."],
  ] as const)("says why a retire was refused as %s", (reason, text) => {
    expect(avalonRetireProblem(refusal(reason), "Tech lead")).toContain(text);
  });

  it("says why a restore was refused, and never the host's own message", () => {
    expect(avalonRestoreProblem(refusal("conflict"), "Finance")).toBe(
      "An active agent already uses this name. Rename one first.",
    );
    expect(avalonRestoreProblem(refusal("not_allowed"), "Finance")).toBe(
      "Only the person who set up this agent can restore it.",
    );
    expect(avalonRestoreProblem(new Error("socket closed"), "Finance")).toBe(
      "Couldn't restore Finance. Couldn't reach Avalon Flow. If other websites open, ask whoever runs its computer to check it. If they don't, check your internet connection.",
    );
  });

  it("names the day an agent was retired", () => {
    const now = Date.parse("2026-11-11T12:00:00");
    expect(avalonRetiredWhen("2026-11-11T08:00:00", now)).toBe("Retired today");
    expect(avalonRetiredWhen("2026-11-02T08:00:00", now)).toMatch(/^Retired .*2\b/);
    expect(avalonRetiredWhen("2025-03-02T08:00:00", now)).toContain("2025");
    expect(avalonRetiredWhen(undefined, now)).toBe("Retired");
  });

  it("finds a direct chat's retired agent, and none in a group", () => {
    const members = [
      { leftAt: null, principal: { _tag: "person", personId: "owner" } },
      { leftAt: null, principal: { _tag: "agent", agentId: "old" } },
    ] as never;
    const retired = new Set(["old"]);
    expect(avalonRetiredDirectAgentId({ kind: "direct", members }, retired)).toBe("old");
    expect(avalonRetiredDirectAgentId({ kind: "team_group", members }, retired)).toBeNull();
    expect(avalonRetiredDirectAgentId({ kind: "direct", members }, new Set())).toBeNull();
  });
});
