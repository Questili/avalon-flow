import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonCanReplaceConnectionKey,
  avalonConnectionsRoute,
  avalonGuideTeamRoute,
} from "./avalonGuideRoutes";

const read = (file: string) =>
  NodeFS.readFileSync(NodeURL.fileURLToPath(new URL(file, import.meta.url)), "utf8");

describe("avalonGuideTeamRoute", () => {
  it("opens the phone's own page for every company guide action, as the web does", () => {
    expect(avalonGuideTeamRoute("scheduled", true)).toBe("AvalonScheduled");
    expect(avalonGuideTeamRoute("settings:team", true)).toBe("AvalonTeam");
    expect(avalonGuideTeamRoute("settings:notifications", true)).toBeNull();
  });

  it("opens company connections for owners and teammates handed connectionAdd, and My Mailbox otherwise", () => {
    for (const [ownerLevel, connectionAdd, route] of [
      [true, false, "AvalonConnections"],
      [false, true, "AvalonConnections"],
      [true, true, "AvalonConnections"],
      [false, false, "AvalonMyMailbox"],
    ] as const) {
      expect(avalonConnectionsRoute(ownerLevel || connectionAdd)).toBe(route);
      expect(avalonGuideTeamRoute("settings:connections", ownerLevel || connectionAdd)).toBe(route);
    }

    // Both mobile entry points wire connectionAdd handover alongside ownerLevel, and so does the
    // screen itself, which a link opens without them.
    const screenSource = read("./connections/AvalonConnectionsScreen.tsx");
    expect(screenSource).toMatch(/avalonClient\.connectionAdd\.permissionAtom/);
    expect(screenSource).toMatch(
      /manages \|\| ownerLevel \? \(?\s*<ConnectionsList \{\.\.\.props\} \/>\s*\)? : \(?\s*<AvalonMyMailboxPage/,
    );
    const settingsSource = read("./AvalonSettings.tsx");
    const guidesSource = read("./AvalonGuidesScreen.tsx");
    expect(settingsSource).toMatch(/avalonClient\.connectionAdd\.permissionAtom/);
    expect(settingsSource).toMatch(/avalonConnectionsRoute\(ownerLevel \|\| managesConnections\)/);
    expect(guidesSource).toMatch(/avalonClient\.connectionAdd\.permissionAtom/);
    expect(guidesSource).toMatch(
      /avalonGuideTeamRoute\(actionTarget, ownerLevel \|\| managesConnections\)/,
    );
  });

  it("gates Replace key on connections.setKey permission for key-authenticated connections", () => {
    expect(avalonCanReplaceConnectionKey({ auth: "key", canSetKey: true })).toBe(true);
    expect(avalonCanReplaceConnectionKey({ auth: "key", canSetKey: false })).toBe(false);
    expect(avalonCanReplaceConnectionKey({ auth: "oauth", canSetKey: true })).toBe(false);

    const connectionScreenSource = read("./connections/AvalonConnectionScreen.tsx");
    expect(connectionScreenSource).toMatch(/avalonClient\.connectionSetKey\.permissionAtom/);
    expect(connectionScreenSource).toMatch(
      /avalonCanReplaceConnectionKey\(\{ auth: connection\.auth, canSetKey \}\)/,
    );
  });
});
