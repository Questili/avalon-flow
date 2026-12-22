import { describe, expect, it } from "vite-plus/test";

import { avalonGuideTeamRoute } from "./avalonGuideRoutes";

describe("avalonGuideTeamRoute", () => {
  it("opens the phone's own page for every company guide action, as the web does", () => {
    expect(avalonGuideTeamRoute("settings:check-ins", true)).toBe("AvalonScheduled");
    expect(avalonGuideTeamRoute("settings:sections", true)).toBe("AvalonSections");
    expect(avalonGuideTeamRoute("settings:team", true)).toBe("AvalonTeam");
    expect(avalonGuideTeamRoute("place:tasks", true)).toBeNull();
  });

  it("opens the company's connections for the owner level and the person's own mailbox otherwise", () => {
    expect(avalonGuideTeamRoute("settings:connections", true)).toBe("AvalonConnections");
    expect(avalonGuideTeamRoute("settings:connections", false)).toBe("AvalonMyMailbox");
  });
});
