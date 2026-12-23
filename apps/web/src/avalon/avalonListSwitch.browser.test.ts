import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import {
  avalonPlaceSpace,
  avalonSpaceFolded,
  avalonSpaceName,
  type AvalonDestination,
  type AvalonNavigationSpace,
} from "@t3tools/client-runtime/avalon/avalonNavigation";
import {
  EnvironmentId,
  AvalonOrgId,
  type KeybindingCommand,
  type AvalonEngineCard,
  type ResolvedKeybindingsConfig,
  STORED_ID,
} from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { registerCommands } from "../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../state/server";
import { avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  setEngineNavPrefs,
} from "./avalonEngineNavPrefs";
import {
  avalonDestinationAt,
  avalonDestinationLink,
  registerAvalonListCommands,
  startAvalonListTracking,
} from "./avalonListSwitch";
import { avalonPlacesAtom } from "./avalonPlacesAtom";
import { avalonHostAtom } from "./useAvalonHost";

const AVALON_HOST: AvalonHost = {
  _tag: "host",
  environmentId: EnvironmentId.make(STORED_ID.hostSubject),
  connected: true,
  probe: { _tag: "error", message: "offline for a moment", transient: true },
};

const AVALON_TARGET = { environmentId: AVALON_HOST.environmentId, orgId: AvalonOrgId.make("org") };
/** The host once it has named the company, so the keys know where Tasks is. */
const AVALON_HOST_READY = {
  ...AVALON_HOST,
  probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId: AVALON_TARGET.orgId }] } },
} as unknown as AvalonHost;

const keybindings: ResolvedKeybindingsConfig = (
  [
    ["k", "chat.new"],
    ["6", "thread.jump.6"],
    ["]", "thread.next"],
    ["[", "thread.previous"],
    ["p", "filePicker.toggle"],
    ["f", "projectSearch.toggle"],
    ["s", "avalon.switchList"],
  ] as const satisfies ReadonlyArray<readonly [string, KeybindingCommand]>
).map(([key, command]) => ({
  command,
  shortcut: { key, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, modKey: false },
}));

function fakeRouter(pathname: string) {
  const location = { pathname, href: pathname, state: {} };
  const navigate = vi.fn(async (to: { readonly to?: string; readonly href?: string }) => {
    location.pathname = to.to ?? to.href ?? location.pathname;
    location.href = location.pathname;
  });
  const router = { state: { location }, navigate, subscribe: () => () => {} };
  return { router: router as unknown as AnyRouter, navigate, location };
}

function press(key: string): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true });
  window.dispatchEvent(event);
  return event;
}

function digit(n: number) {
  window.dispatchEvent(
    new KeyboardEvent("keydown", {
      code: `Digit${n}`,
      key: String(n),
      metaKey: true,
      ctrlKey: true,
      cancelable: true,
      bubbles: true,
    }),
  );
}

function makeSpace(space: string, name: string): AvalonEngineCard {
  return {
    space,
    name,
    version: 1,
    screens: [{ id: "home", label: name }],
    kinds: [{ kind: space, one: name, many: name, stages: [] }],
    paused: false,
  };
}

function renderSwitch(input: {
  readonly destinations: ReadonlyArray<AvalonDestination>;
  readonly spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}) {
  setEngineNavPrefs(engineNavStorageKey(AVALON_TARGET, null), EMPTY_ENGINE_NAV_PREFS);
  const stack = new DisposableStack();
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [
        [avalonHostAtom, AVALON_HOST_READY],
        [primaryServerKeybindingsAtom, keybindings],
        [
          avalonPlacesAtom(AVALON_TARGET),
          { destinations: [...input.destinations], answered: true },
        ],
        [
          avalonEngineShownAtom(AVALON_TARGET),
          {
            spaces: input.spaces.map((one) => makeSpace(one.id, one.name)),
            drafts: [],
          },
        ],
      ],
    }),
    (made) => made.dispose(),
  );
  const { router, navigate } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org/files`);
  stack.defer(registerAvalonListCommands(router, registry));
  return { navigate, [Symbol.dispose]: () => stack.dispose() };
}

describe("registerAvalonListCommands", () => {
  it.each([
    // Avalon offers no coding threads: over Avalon, T3's ways into them do nothing.
    {
      at: `/avalon/${STORED_ID.hostSubject}/org/chat`,
      host: AVALON_HOST,
      key: "k",
      reaches: false,
    },
    {
      at: `/avalon/${STORED_ID.hostSubject}/org/tasks`,
      host: AVALON_HOST,
      key: "6",
      reaches: false,
    },
    { at: "/avalon", host: AVALON_HOST, key: "]", reaches: false },
    {
      at: `/avalon/${STORED_ID.hostSubject}/org/docs`,
      host: AVALON_HOST,
      key: "p",
      reaches: false,
    },
    {
      at: `/avalon/${STORED_ID.hostSubject}/org/docs`,
      host: AVALON_HOST,
      key: "f",
      reaches: false,
    },
    // Over a thread opened from a task, and without Avalon at all, they are T3's as before.
    { at: `/${STORED_ID.hostSubject}/thread-1`, host: AVALON_HOST, key: "k", reaches: true },
    { at: `/${STORED_ID.hostSubject}/thread-1`, host: AVALON_HOST, key: "6", reaches: true },
    { at: `/${STORED_ID.hostSubject}/thread-1`, host: AVALON_HOST, key: "p", reaches: true },
    { at: "/", host: { _tag: "none" } as const, key: "f", reaches: true },
    { at: "/", host: { _tag: "none" } as const, key: "k", reaches: true },
    { at: "/avalon", host: { _tag: "none" } as const, key: "]", reaches: true },
  ])("$key at $at with host $host._tag reaches T3: $reaches", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, row.host],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const t3 = vi.fn();
    const { router } = fakeRouter(row.at);
    stack.defer(
      registerCommands(
        {
          "chat.new": t3,
          "thread.jump.6": t3,
          "thread.next": t3,
          "filePicker.toggle": t3,
          "projectSearch.toggle": t3,
        },
        { keybindings: () => keybindings },
      ),
    );
    stack.defer(registerAvalonListCommands(router, registry));

    press(row.key);

    expect(t3).toHaveBeenCalledTimes(row.reaches ? 1 : 0);
  });

  it("New over Avalon never leaks to coding threads or opens legacy Tasks", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
          [avalonPlacesAtom(AVALON_TARGET), { destinations: ["chats", "files"], answered: true }],
        ],
      }),
      (made) => made.dispose(),
    );
    const t3 = vi.fn();
    const { router, navigate } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org/chat`);
    stack.defer(registerCommands({ "chat.new": t3 }, { keybindings: () => keybindings }));
    stack.defer(registerAvalonListCommands(router, registry));

    const event = press("k");

    expect(t3).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
  });

  it("Next and Previous step through the chats the list shows, around its ends", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const list = stack.adopt(document.body.appendChild(document.createElement("ul")), (made) =>
      made.remove(),
    );
    const opened: Array<string> = [];
    const rows = ["team", "chief", "folded", "finance"].map((name) => {
      const row = list.appendChild(document.createElement("a"));
      row.textContent = name;
      row.setAttribute("data-avalon-chat-row", "");
      // A chat in a folded group isn't on screen, so the keys pass over it.
      if (name === "folded") row.style.display = "none";
      row.addEventListener("click", (event) => {
        event.preventDefault();
        opened.push(name);
        for (const other of rows) other.removeAttribute("aria-current");
        row.setAttribute("aria-current", "page");
      });
      return row;
    });
    const t3 = vi.fn();
    const { router } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org/tasks`);
    stack.defer(
      registerCommands(
        { "thread.next": t3, "thread.previous": t3 },
        { keybindings: () => keybindings },
      ),
    );
    stack.defer(registerAvalonListCommands(router, registry));

    // No chat open yet: Next starts at the top.
    press("]");
    press("]");
    press("]");
    press("]");
    press("[");
    press("[");

    expect(opened).toEqual(["team", "chief", "finance", "team", "finance", "chief"]);
    expect(t3).not.toHaveBeenCalled();
  });

  it.each([
    { name: "a form is open over the page", covered: "dialog" },
    { name: "a confirmation is up", covered: "alertdialog" },
    { name: "Settings is open", covered: "settings" },
  ] as const)("New and the chat steps do nothing while $name", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
          [avalonPlacesAtom(AVALON_TARGET), { destinations: ["chats", "files"], answered: true }],
        ],
      }),
      (made) => made.dispose(),
    );
    const chat = stack.adopt(document.body.appendChild(document.createElement("a")), (made) =>
      made.remove(),
    );
    chat.setAttribute("data-avalon-chat-row", "");
    const opened = vi.fn((event: Event) => event.preventDefault());
    chat.addEventListener("click", opened);
    const t3 = vi.fn();
    const { router, navigate, location } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org/money`);
    if (row.covered === "settings") Object.assign(location, { searchStr: "?settings=company" });
    else {
      // A half-typed New invoice: leaving from behind it would skip its discard prompt.
      const dialog = stack.adopt(document.body.appendChild(document.createElement("div")), (made) =>
        made.remove(),
      );
      dialog.setAttribute("role", row.covered);
    }
    stack.defer(
      registerCommands(
        { "chat.new": t3, "thread.next": t3, "thread.previous": t3 },
        { keybindings: () => keybindings },
      ),
    );
    stack.defer(registerAvalonListCommands(router, registry));

    const events = [press("k"), press("]"), press("[")];

    expect(navigate).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    // The keys still never reach the coding threads hidden behind Avalon.
    expect(t3).not.toHaveBeenCalled();
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it("routes ⌘1..⌘9 to Chats, Files, Waiting on you, and visible engine Spaces in personal order", () => {
    using sw = renderSwitch({
      destinations: ["chats", "files"],
      spaces: [
        { id: "bookings", name: "Bookings" },
        { id: "stock", name: "Stock" },
      ],
    });

    digit(1);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId",
      params: AVALON_TARGET,
    });
    digit(2);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/files",
      params: AVALON_TARGET,
    });
    digit(3);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/waiting",
      params: AVALON_TARGET,
    });
    digit(4);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "bookings" },
    });
    digit(5);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "stock" },
    });

    sw.navigate.mockClear();
    digit(6);
    expect(sw.navigate).not.toHaveBeenCalled();
  });

  it("skips hidden Spaces and follows personal Space order for digit shortcuts", () => {
    using sw = renderSwitch({
      destinations: ["chats"],
      spaces: [
        { id: "bookings", name: "Bookings" },
        { id: "stock", name: "Stock" },
        { id: "clinic", name: "Clinic" },
      ],
    });
    setEngineNavPrefs(engineNavStorageKey(AVALON_TARGET, null), {
      order: ["clinic", "stock"],
      hidden: ["bookings"],
    });

    digit(2);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/waiting",
      params: AVALON_TARGET,
    });
    digit(3);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "clinic" },
    });
    digit(4);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "stock" },
    });
  });

  it("leads from a coding thread back into Avalon, and is no way out of Avalon", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const { router, navigate, location } = fakeRouter(`/${STORED_ID.hostSubject}/thread-1`);
    stack.defer(registerAvalonListCommands(router, registry));

    press("s");
    expect(navigate).toHaveBeenCalledWith({ href: "/avalon" });

    navigate.mockClear();
    expect(location.pathname).toBe("/avalon");
    press("s");
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("startAvalonListTracking", () => {
  it.each([
    { host: AVALON_HOST, opens: "/avalon" },
    { host: { _tag: "none" } as const, opens: "/" },
  ])("a launch at / with host $host._tag and none saved opens $opens", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, row.host]] }),
      (made) => made.dispose(),
    );
    const { router, location } = fakeRouter("/");
    stack.defer(startAvalonListTracking(router, registry));

    expect(location.pathname).toBe(row.opens);
  });

  it("returns Chats to the chat you left only on the host it is on", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, AVALON_HOST]] }),
      (made) => made.dispose(),
    );
    const { router } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org-ambermill/chat-rhea`);
    stack.defer(startAvalonListTracking(router, registry));
    const on = (host: string) =>
      avalonDestinationLink("chats", {
        environmentId: EnvironmentId.make(host),
        orgId: AvalonOrgId.make("org-ambermill"),
      });

    expect(on(STORED_ID.hostSubject)).toMatchObject({ params: { chatId: "chat-rhea" } });
    expect(on("other-host")).toEqual({ to: "/avalon" });
  });

  it("sends Chats pressed in a chat to the Chats home, and from elsewhere back to that chat", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, AVALON_HOST]] }),
      (made) => made.dispose(),
    );
    const target = {
      environmentId: EnvironmentId.make(STORED_ID.hostSubject),
      orgId: AvalonOrgId.make("org-ambermill"),
    };
    const chat = `/avalon/${STORED_ID.hostSubject}/org-ambermill/chat-rhea`;
    stack.defer(startAvalonListTracking(fakeRouter(chat).router, registry));

    expect(avalonDestinationLink("chats", target, false, chat)).toEqual({ to: "/avalon" });
    expect(
      avalonDestinationLink(
        "chats",
        target,
        false,
        `/avalon/${STORED_ID.hostSubject}/org-ambermill/money`,
      ),
    ).toMatchObject({
      params: { chatId: "chat-rhea" },
    });
    expect(avalonDestinationLink("chats", target, false, "/avalon")).toMatchObject({
      params: { chatId: "chat-rhea" },
    });
  });

  it("keeps Avalon behind Settings when the tab reloads onto Settings", async () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, AVALON_HOST]] }),
      (made) => made.dispose(),
    );
    // A reload runs the module afresh, with only what the tab kept.
    const reload = (n: number): Promise<typeof import("./avalonListSwitch")> =>
      import(/* @vite-ignore */ `./avalonListSwitch.ts?reload=${n}`);
    const team = `/avalon/${STORED_ID.hostSubject}/org-ambermill/team`;
    stack.defer(startAvalonListTracking(fakeRouter(team).router, registry));
    const overAvalon = await reload(1);
    expect(overAvalon.avalonListShownAt("/settings/devices")).toBe("avalon");
    stack.defer(overAvalon.startAvalonListTracking(fakeRouter("/projects/p-1").router, registry));
    expect((await reload(2)).avalonListShownAt("/settings/devices")).toBe("threads");
  });

  it("keeps Chats on the chat you left after a visit to Files", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, AVALON_HOST]] }),
      (made) => made.dispose(),
    );
    const target = {
      environmentId: EnvironmentId.make(STORED_ID.hostSubject),
      orgId: AvalonOrgId.make("org-ambermill"),
    };
    stack.defer(
      startAvalonListTracking(
        fakeRouter(`/avalon/${STORED_ID.hostSubject}/org-ambermill/chat-rhea`).router,
        registry,
      ),
    );
    stack.defer(
      startAvalonListTracking(
        fakeRouter(`/avalon/${STORED_ID.hostSubject}/org-ambermill/files`).router,
        registry,
      ),
    );

    expect(avalonDestinationLink("chats", target)).toMatchObject({
      params: { chatId: "chat-rhea" },
    });
  });
});

describe("avalonDestinationAt", () => {
  it("selects a primary Space on both paths and leaves standalone Spaces to their own sidebar items", () => {
    expect(avalonDestinationAt("/avalon/env-1/org-1/space/prospects")).toBeNull();
    expect(avalonDestinationAt("/avalon/env-1/org-1/clients")).toBe("clients");
    expect(avalonDestinationAt("/avalon/env-1/org-1/space/clients")).toBe("clients");
    expect(avalonDestinationAt("/avalon/env-1/org-1/space/tasks")).toBe("tasks");
    expect(avalonDestinationAt("/avalon/env-1/org-1/space/money")).toBe("money");
  });
});

describe("avalonDestinationLink", () => {
  const space = (
    id: string,
    extra?: { customized?: true; archived?: true },
  ): AvalonNavigationSpace => ({
    id,
    name: id === "money" ? "Ledger" : id.charAt(0).toUpperCase() + id.slice(1),
    ...extra,
  });
  const link = (
    destination: "tasks" | "money" | "clients",
    spaces: ReadonlyArray<AvalonNavigationSpace>,
    seesClients = true,
  ) =>
    avalonDestinationLink(
      destination,
      AVALON_TARGET,
      false,
      null,
      avalonPlaceSpace(spaces, destination, seesClients)?.space ?? null,
    );
  const spaceAt = (id: string) => ({
    to: "/avalon/$environmentId/$orgId/space/$space",
    params: { ...AVALON_TARGET, space: id },
  });

  it("opens available primary Spaces regardless of customized and falls back to place paths when absent", () => {
    const spaces = [space("tasks"), space("money", { customized: true }), space("projects")];
    expect(link("tasks", spaces)).toEqual(spaceAt("tasks"));
    expect(avalonPlaceSpace(spaces, "money", true)).toEqual({ space: "money", name: "Ledger" });
    expect(link("money", spaces)).toEqual(spaceAt("money"));
    expect(link("clients", spaces)).toEqual({
      to: "/avalon/$environmentId/$orgId/clients",
      params: AVALON_TARGET,
    });
  });

  it("makes Clients the Projects Space for a project lead without every client, as the phone's bar does", () => {
    const spaces = [space("clients"), space("projects"), space("prospects")];
    expect(avalonPlaceSpace(spaces, "clients", false)).toEqual({
      space: "projects",
      name: "Projects",
    });
    expect(link("clients", spaces, false)).toEqual(spaceAt("projects"));
    expect(link("clients", spaces, true)).toEqual(spaceAt("clients"));
    // An archived Projects can't stand in: Clients keeps its own page.
    expect(avalonPlaceSpace([space("projects", { archived: true })], "clients", false)).toBeNull();

    const own = (
      seesClients: boolean,
      destinations: ReadonlyArray<AvalonDestination> = ["chats", "clients"],
    ) =>
      spaces
        .filter((one) => !avalonSpaceFolded(one, destinations, seesClients))
        .map((one) => one.id);
    expect(own(true)).toEqual(["clients", "projects", "prospects"]);
    // The lead's Projects is Clients' row, and Prospects is never theirs.
    expect(own(false)).toEqual(["clients"]);
    expect(own(true, ["chats"])).toEqual(["clients", "projects"]);
  });
});

describe("avalonSpaceName", () => {
  it("calls a place's starter, archived or not, by the company's name, and keeps a renamed one's own", () => {
    const shell = { rev: 1, sections: [{ id: "clients", on: true, name: "Patients" }] };
    const starter = { id: "clients", name: "Clients", archived: true as const };
    expect(avalonSpaceName(starter, shell)).toBe("Patients");
    expect(avalonSpaceName(starter, null)).toBe("Clients");
    expect(avalonSpaceName({ ...starter, customized: true }, shell)).toBe("Clients");
    expect(avalonSpaceName({ id: "projects", name: "Projects" }, shell)).toBe("Projects");
  });
});
