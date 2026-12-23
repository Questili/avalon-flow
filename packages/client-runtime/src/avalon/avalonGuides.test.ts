import { describe, expect, it } from "@effect/vitest";

import {
  AVALON_GUIDE_CONTEXT_TOPIC,
  AVALON_GUIDE_TOPICS,
  avalonGuideTopicById,
  avalonGuideTopicsForRole,
} from "./avalonGuides.ts";

describe("avalonGuides", () => {
  it("lists five topics in order and resolves fallback safely", () => {
    expect(AVALON_GUIDE_TOPICS.map((topic) => topic.id)).toEqual([
      "getting-started",
      "agents",
      "spaces",
      "automation",
      "support",
    ]);
    expect(avalonGuideTopicById("spaces").id).toBe("spaces");
    expect(avalonGuideTopicById("unknown").id).toBe("getting-started");
    expect(avalonGuideTopicById(undefined).id).toBe("getting-started");
  });

  it("filters owner-only actions and prompts out for teammates", () => {
    const owner = avalonGuideTopicsForRole({ ownerLevel: true, computer: true });
    const member = avalonGuideTopicsForRole({ ownerLevel: false, computer: false });

    const ownerAgents = owner.find((t) => t.id === "agents")!;
    const memberAgents = member.find((t) => t.id === "agents")!;
    expect(ownerAgents.actions.map((a) => a.target)).toEqual([
      "settings:agents",
      "settings:rules",
      "settings:providers",
    ]);
    expect(memberAgents.actions).toEqual([]);
    expect(ownerAgents.prompts.length).toBe(2);
    expect(memberAgents.prompts.length).toBe(1);

    const ownerNoComputer = avalonGuideTopicsForRole({ ownerLevel: true, computer: false });
    expect(ownerNoComputer.find((t) => t.id === "agents")!.actions.map((a) => a.target)).toEqual([
      "settings:agents",
      "settings:rules",
    ]);
  });

  it("sends nobody to a page from before Spaces", () => {
    const targets = AVALON_GUIDE_TOPICS.flatMap((topic) => topic.actions.map((one) => one.target));
    expect(
      targets.filter((target) => target !== "scheduled" && !target.startsWith("settings:")),
    ).toEqual([]);
    expect(targets).not.toContain("settings:sections");
  });

  it("maps every contextual help trigger to an existing topic", () => {
    const ids = new Set(AVALON_GUIDE_TOPICS.map((topic) => topic.id));
    for (const topicId of Object.values(AVALON_GUIDE_CONTEXT_TOPIC)) {
      expect(ids.has(topicId)).toBe(true);
    }
  });
});
