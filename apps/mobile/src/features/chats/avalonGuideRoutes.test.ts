import { describe, expect, it } from "vite-plus/test";

import { avalonConnectionsRoute, avalonGuideTeamRoute } from "./avalonGuideRoutes";

describe("avalonGuideTeamRoute", () => {
  it("opens the phone's own page for every company guide action, as the web does", () => {
    expect(avalonGuideTeamRoute("scheduled", true)).toBe("AvalonScheduled");
    expect(avalonGuideTeamRoute("settings:team", true)).toBe("AvalonTeam");
    expect(avalonGuideTeamRoute("settings:notifications", true)).toBeNull();
  });

  it("opens the company's connections for the owner level and the person's own mailbox otherwise", () => {
    expect(avalonConnectionsRoute(true)).toBe("AvalonConnections");
    expect(avalonConnectionsRoute(false)).toBe("AvalonMyMailbox");
    expect(avalonGuideTeamRoute("settings:connections", true)).toBe("AvalonConnections");
    expect(avalonGuideTeamRoute("settings:connections", false)).toBe("AvalonMyMailbox");
  });
});
