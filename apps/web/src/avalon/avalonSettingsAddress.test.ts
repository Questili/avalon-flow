import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { EnvironmentId, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import {
  closeAvalonSettings,
  avalonMovedSettingsSearch,
  openAvalonSettingsInstead,
} from "./avalonSettingsAddress";

describe("openAvalonSettingsInstead", () => {
  it("opens Avalon's Settings on a section in place of the agent page, and Back brings the page back", () => {
    const history = createMemoryHistory({
      initialEntries: ["/avalon/env/org/chat-1?agent=finance&tab=x"],
    });
    openAvalonSettingsInstead(history, "check-ins", "agent");
    expect(`${history.location.pathname}${history.location.search}`).toBe(
      "/avalon/env/org/chat-1?tab=x&settings=check-ins",
    );
    closeAvalonSettings(history);
    expect(history.location.search).toBe("?agent=finance&tab=x");
  });

  it("opens Memory filtered to the agent's name from its page, and Back brings the page back", () => {
    const history = createMemoryHistory({
      initialEntries: ["/avalon/env/org/chat-1?agent=finance"],
    });
    openAvalonSettingsInstead(history, "memory", "agent", "Finance lead");
    expect(`${history.location.pathname}${history.location.search}`).toBe(
      "/avalon/env/org/chat-1?settings=memory&find=Finance+lead",
    );
    closeAvalonSettings(history);
    expect(history.location.search).toBe("?agent=finance");
  });
});

const answeredHost = {
  _tag: "host",
  environmentId: EnvironmentId.make("env-1"),
  probe: {
    _tag: "ready",
    orgs: {
      orgs: [],
      me: [{ orgId: AvalonOrgId.make("org-1"), personId: AvalonPersonId.make("owner") }],
    },
  },
} as const;

describe("avalonMovedSettingsSearch", () => {
  it.each([
    ["connected", { ...answeredHost, connected: true }, { settings: "agents", at: "avalon-stop" }],
    [
      "offline with a last answer",
      { ...answeredHost, connected: false },
      { settings: "agents", at: "avalon-stop" },
    ],
    ["never answered", { ...answeredHost, connected: true, probe: { _tag: "pending" } }, null],
  ] satisfies ReadonlyArray<readonly [string, AvalonHost, unknown]>)(
    "chooses the Settings destination when the host is %s",
    (_state, host, expected) => {
      expect(avalonMovedSettingsSearch(host, "company", "avalon-stop")).toEqual(expected);
    },
  );

  it("opens a page found by its own name with no row to wait for", () => {
    expect(
      avalonMovedSettingsSearch({ ...answeredHost, connected: true }, "company", "avalon-memory"),
    ).toEqual({ settings: "memory" });
  });
});
