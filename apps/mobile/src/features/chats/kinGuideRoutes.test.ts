import { describe, expect, it } from "vite-plus/test";

import { kinGuideTeamRoute } from "./kinGuideRoutes";

describe("kinGuideTeamRoute", () => {
  it("opens the phone's own page for every company guide action, as the web does", () => {
    expect(kinGuideTeamRoute("settings:check-ins", true)).toBe("KinScheduled");
    expect(kinGuideTeamRoute("settings:sections", true)).toBe("KinSections");
    expect(kinGuideTeamRoute("settings:team", true)).toBe("KinTeam");
    expect(kinGuideTeamRoute("place:tasks", true)).toBeNull();
  });

  it("opens the company's connections for the owner level and the person's own mailbox otherwise", () => {
    expect(kinGuideTeamRoute("settings:connections", true)).toBe("KinConnections");
    expect(kinGuideTeamRoute("settings:connections", false)).toBe("KinMyMailbox");
  });
});
