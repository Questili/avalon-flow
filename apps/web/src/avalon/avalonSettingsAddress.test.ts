import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, it } from "vite-plus/test";

import { openAvalonProfile, setAvalonProfileHistory } from "./avalonProfileState";
import {
  closeAvalonSettings,
  avalonMovedSettingsSearch,
  openAvalonSettings,
  openAvalonSettingsInstead,
  openAvalonSettingsOver,
} from "./avalonSettingsAddress";

describe("openAvalonSettingsInstead", () => {
  it("opens Avalon's Settings on a section in place of the agent page, and Back brings the page back", () => {
    const history = createMemoryHistory({
      initialEntries: ["/avalon/env/org/chat-1?agent=finance&tab=x"],
    });
    openAvalonSettingsInstead(history, "memory", "agent");
    expect(`${history.location.pathname}${history.location.search}`).toBe(
      "/avalon/env/org/chat-1?tab=x&settings=memory",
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

describe("a subpage of Settings in the address", () => {
  const at = (entry: string) => {
    const history = createMemoryHistory({ initialEntries: ["/avalon/before", entry] });
    return { history, here: () => `${history.location.pathname}${history.location.search}` };
  };

  it("goes back one level at a time: subpage, section, the page Settings was over", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "connections", { open: "mail-rules" });
    expect(here()).toBe("/avalon/chat?settings=connections&open=mail-rules");
    history.back();
    expect(here()).toBe("/avalon/chat?settings=connections");
    history.back();
    expect(here()).toBe("/avalon/chat");
  });

  it("lands a search on the subpage alone, so Back leaves no setting to find on the section", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "connections", { open: "mail-rules", at: "avalon-mail-rules" });
    expect(here()).toBe("/avalon/chat?settings=connections&at=avalon-mail-rules&open=mail-rules");
    history.back();
    expect(here()).toBe("/avalon/chat?settings=connections");
  });

  it("closes past a profile opened over a subpage", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "team", { open: "person:zoya" });
    using _attached = { [Symbol.dispose]: () => setAvalonProfileHistory(null) };
    setAvalonProfileHistory(history);
    openAvalonProfile({
      environmentId: EnvironmentId.make("env-1"),
      orgId: AvalonOrgId.make("org-1"),
      personId: AvalonPersonId.make("zoya"),
    });
    expect(here()).toBe("/avalon/chat?settings=team&open=person%3Azoya&profile=zoya");
    closeAvalonSettings(history);
    expect(here()).toBe("/avalon/chat");
  });

  it("closes past every subpage, and Back then never returns into one", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "team", { open: "person:zoya" });
    closeAvalonSettings(history);
    expect(here()).toBe("/avalon/chat");
    history.back();
    expect(here()).toBe("/avalon/before");
  });

  it("closes a subpage a link or a reload opened, with none of Settings behind it", () => {
    const { history, here } = at("/avalon/chat?tab=x&settings=team&open=person%3Azoya");
    closeAvalonSettings(history);
    expect(here()).toBe("/avalon/chat?tab=x");
  });

  it("closes a subpage opened from a linked section, leaving Settings nowhere behind", () => {
    const { history, here } = at("/avalon/chat?settings=team");
    openAvalonSettings(history, "connections", { open: "github" });
    closeAvalonSettings(history);
    expect(here()).toBe("/avalon/chat");
    history.back();
    expect(here()).toBe("/avalon/before");
  });

  it("opens a section at its top from inside a subpage, still one step from the page underneath", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "connections", { open: "mail-rules" });
    openAvalonSettings(history, "connections");
    expect(here()).toBe("/avalon/chat?settings=connections");
    history.back();
    expect(here()).toBe("/avalon/chat");
  });

  it("remembers the subpage name when another section opens over it, and clears it on section switches", () => {
    const { history, here } = at("/avalon/chat");
    openAvalonSettings(history, "agents", { open: "chief" });
    openAvalonSettingsOver(history, "memory", "Chief of staff", "Chief of staff");
    expect(here()).toBe("/avalon/chat?settings=memory&find=Chief+of+staff");
    expect(history.location.state.avalonSettingsBackTo).toBe("Chief of staff");
    history.back();
    expect(here()).toBe("/avalon/chat?settings=agents&open=chief");
    expect(history.location.state.avalonSettingsBackTo).toBeUndefined();

    openAvalonSettingsOver(history, "memory", "Chief of staff", "Chief of staff");
    openAvalonSettings(history, "team");
    expect(here()).toBe("/avalon/chat?settings=team");
    expect(history.location.state.avalonSettingsBackTo).toBeUndefined();
    history.back();
    expect(here()).toBe("/avalon/chat");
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

  it("opens a setting kept in a subpage on that subpage", () => {
    expect(
      avalonMovedSettingsSearch(
        { ...answeredHost, connected: true },
        "connections",
        "avalon-mail-rules",
      ),
    ).toEqual({ settings: "connections", at: "avalon-mail-rules", open: "mail-rules" });
  });
});
