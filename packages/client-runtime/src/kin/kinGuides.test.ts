import { describe, expect, it } from "@effect/vitest";

import {
  KIN_GUIDE_CONTEXT_TOPIC,
  KIN_GUIDE_TOPICS,
  kinGuideTopicById,
  kinGuideTopicsForRole,
} from "./kinGuides.ts";

describe("kinGuides", () => {
  it("lists six topics in order and resolves fallback safely", () => {
    expect(KIN_GUIDE_TOPICS.map((topic) => topic.id)).toEqual([
      "getting-started",
      "agents",
      "work-money",
      "spaces",
      "automation",
      "support",
    ]);
    expect(kinGuideTopicById("spaces").id).toBe("spaces");
    expect(kinGuideTopicById("unknown").id).toBe("getting-started");
    expect(kinGuideTopicById(undefined).id).toBe("getting-started");
  });

  it("filters owner-only actions and prompts out for teammates", () => {
    const owner = kinGuideTopicsForRole({ ownerLevel: true, computer: true });
    const member = kinGuideTopicsForRole({ ownerLevel: false, computer: false });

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

    const ownerNoComputer = kinGuideTopicsForRole({ ownerLevel: true, computer: false });
    expect(ownerNoComputer.find((t) => t.id === "agents")!.actions.map((a) => a.target)).toEqual([
      "settings:agents",
      "settings:rules",
    ]);

    const memberNoClients = kinGuideTopicsForRole({
      ownerLevel: false,
      computer: false,
      seesClients: false,
    });
    expect(
      memberNoClients.find((t) => t.id === "work-money")!.actions.map((a) => a.target),
    ).toEqual(["place:tasks"]);
  });

  it("maps every contextual help trigger to an existing topic", () => {
    const ids = new Set(KIN_GUIDE_TOPICS.map((topic) => topic.id));
    for (const topicId of Object.values(KIN_GUIDE_CONTEXT_TOPIC)) {
      expect(ids.has(topicId)).toBe(true);
    }
  });
});
