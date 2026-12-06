import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import type { KinSettingsPage } from "@t3tools/client-runtime/kin/kinNavigation";
import { EnvironmentId, KinOrgId, KinPersonId } from "@t3tools/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import type { SettingsPath } from "../components/settings/settingsSearch";
import { KIN_SETTINGS_SEARCH_ITEMS, KIN_SETTINGS_SECTION_LABELS } from "./kinSettingsSearch";
import {
  closeKinSettings,
  kinMovedSettingsSearch,
  openKinSettingsInstead,
} from "./kinSettingsAddress";

describe("openKinSettingsInstead", () => {
  it("opens Kin's Settings on a section in place of the agent page, and Back brings the page back", () => {
    const history = createMemoryHistory({
      initialEntries: ["/kin/env/org/chat-1?agent=finance&tab=x"],
    });
    openKinSettingsInstead(history, "check-ins", "agent");
    expect(`${history.location.pathname}${history.location.search}`).toBe(
      "/kin/env/org/chat-1?tab=x&settings=check-ins",
    );
    closeKinSettings(history);
    expect(history.location.search).toBe("?agent=finance&tab=x");
  });
});

const answeredHost = {
  _tag: "host",
  environmentId: EnvironmentId.make("env-1"),
  probe: {
    _tag: "ready",
    orgs: {
      orgs: [],
      me: [{ orgId: KinOrgId.make("org-1"), personId: KinPersonId.make("owner") }],
    },
  },
} as const;

// The page each moved app address hands Kin's Settings, as its route file passes it.
const ROUTE_PAGE: Partial<Record<SettingsPath, KinSettingsPage>> = {
  "/settings/check-ins": "check-ins",
  "/settings/company": "company",
  "/settings/deals": "deals",
  "/settings/sections": "sections",
  "/settings/kin-connections": "connections",
  "/settings/kin-profile": "profile",
};

// The page of Kin's Settings that draws each Kin setting the app's search offers.
const HOLDS: Readonly<Record<string, KinSettingsPage>> = {
  "kin-check-ins": "check-ins",
  "kin-deals": "deals",
  "kin-sections": "sections",
  "company-details": "company",
  "kin-bank-senders": "connections",
  "kin-bill-senders": "connections",
  "kin-time-zone": "company",
  "kin-daily-limit": "company",
  "kin-stop": "agents",
  "kin-agents": "agents",
  "kin-clear-updates": "agents",
  "kin-who-can-message": "team",
  "kin-connections": "connections",
  "kin-mail-rules": "connections",
  "kin-quiet-hours": "profile",
  "kin-working-hours": "profile",
  "kin-away": "profile",
  "kin-github-username": "profile",
  "kin-notifications": "notifications",
  "kin-settle-read-chats": "notifications",
};

describe("kinMovedSettingsSearch", () => {
  it("maps every search target to its owning settings page", () => {
    expect(Object.keys(ROUTE_PAGE).toSorted()).toEqual(
      Object.keys(KIN_SETTINGS_SECTION_LABELS).toSorted(),
    );
    expect(KIN_SETTINGS_SEARCH_ITEMS.map((item) => item.id).toSorted()).toEqual(
      Object.keys(HOLDS).toSorted(),
    );
    for (const item of KIN_SETTINGS_SEARCH_ITEMS) {
      const found = "targetId" in item && item.targetId !== undefined ? item.targetId : item.id;
      expect(
        kinMovedSettingsSearch({ ...answeredHost, connected: true }, ROUTE_PAGE[item.to]!, found),
        item.id,
      ).toEqual({ settings: HOLDS[item.id], at: found });
    }
  });

  it.each([
    ["connected", { ...answeredHost, connected: true }, { settings: "agents", at: "kin-stop" }],
    [
      "offline with a last answer",
      { ...answeredHost, connected: false },
      { settings: "agents", at: "kin-stop" },
    ],
    ["never answered", { ...answeredHost, connected: true, probe: { _tag: "pending" } }, null],
  ] satisfies ReadonlyArray<readonly [string, KinHost, unknown]>)(
    "chooses the Settings destination when the host is %s",
    (_state, host, expected) => {
      expect(kinMovedSettingsSearch(host, "company", "kin-stop")).toEqual(expected);
    },
  );
});
