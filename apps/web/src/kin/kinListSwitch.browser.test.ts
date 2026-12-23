import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import {
  EnvironmentId,
  KinOrgId,
  type KeybindingCommand,
  type KinEngineCard,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { registerCommands } from "../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../state/server";
import { kinEngineShownAtom } from "./engine/kinEngineHooks";
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  setEngineNavPrefs,
} from "./kinEngineNavPrefs";
import { kinCodingOpen, registerKinListCommands, startKinListTracking } from "./kinListSwitch";
import { kinHostAtom } from "./useKinHost";

const KIN_HOST: KinHost = {
  _tag: "host",
  environmentId: EnvironmentId.make("kin-host"),
  connected: true,
  probe: { _tag: "error", message: "offline for a moment", transient: true },
};

const KIN_TARGET = { environmentId: KIN_HOST.environmentId, orgId: KinOrgId.make("org") };
/** The host once it has named the company, so the keys know where to go. */
const KIN_HOST_READY = {
  ...KIN_HOST,
  probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId: KIN_TARGET.orgId }] } },
} as unknown as KinHost;

const keybindings: ResolvedKeybindingsConfig = (
  [
    ["k", "chat.new"],
    ["6", "thread.jump.6"],
    ["]", "thread.next"],
    ["[", "thread.previous"],
    ["p", "filePicker.toggle"],
    ["f", "projectSearch.toggle"],
    ["s", "kin.switchList"],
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

function makeSpace(space: string, name: string): KinEngineCard {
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
  readonly spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}) {
  setEngineNavPrefs(engineNavStorageKey(KIN_TARGET, null), EMPTY_ENGINE_NAV_PREFS);
  const stack = new DisposableStack();
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [
        [kinHostAtom, KIN_HOST_READY],
        [primaryServerKeybindingsAtom, keybindings],
        [
          kinEngineShownAtom(KIN_TARGET),
          {
            spaces: input.spaces.map((one) => makeSpace(one.id, one.name)),
            drafts: [],
          },
        ],
      ],
    }),
    (made) => made.dispose(),
  );
  const { router, navigate } = fakeRouter("/kin/kin-host/org/files");
  stack.defer(registerKinListCommands(router, registry));
  return { navigate, [Symbol.dispose]: () => stack.dispose() };
}

describe("registerKinListCommands", () => {
  it.each([
    // Kin offers no coding threads: over Kin, T3's ways into them do nothing.
    { at: "/kin/kin-host/org/chat", host: KIN_HOST, key: "k", reaches: false },
    { at: "/kin/kin-host/org/tasks", host: KIN_HOST, key: "6", reaches: false },
    { at: "/kin", host: KIN_HOST, key: "]", reaches: false },
    { at: "/kin/kin-host/org/docs", host: KIN_HOST, key: "p", reaches: false },
    { at: "/kin/kin-host/org/docs", host: KIN_HOST, key: "f", reaches: false },
    // Over a thread opened from a task, and without Kin at all, they are T3's as before.
    { at: "/kin-host/thread-1", host: KIN_HOST, key: "k", reaches: true },
    { at: "/kin-host/thread-1", host: KIN_HOST, key: "6", reaches: true },
    { at: "/kin-host/thread-1", host: KIN_HOST, key: "p", reaches: true },
    { at: "/", host: { _tag: "none" } as const, key: "f", reaches: true },
    { at: "/", host: { _tag: "none" } as const, key: "k", reaches: true },
    { at: "/kin", host: { _tag: "none" } as const, key: "]", reaches: true },
  ])("$key at $at with host $host._tag reaches T3: $reaches", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, row.host],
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
    stack.defer(registerKinListCommands(router, registry));

    press(row.key);

    expect(t3).toHaveBeenCalledTimes(row.reaches ? 1 : 0);
  });

  it("New over Kin never leaks to coding threads", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, KIN_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const t3 = vi.fn();
    const { router, navigate } = fakeRouter("/kin/kin-host/org/chat");
    stack.defer(registerCommands({ "chat.new": t3 }, { keybindings: () => keybindings }));
    stack.defer(registerKinListCommands(router, registry));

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
          [kinHostAtom, KIN_HOST],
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
      row.setAttribute("data-kin-chat-row", "");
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
    const { router } = fakeRouter("/kin/kin-host/org/tasks");
    stack.defer(
      registerCommands(
        { "thread.next": t3, "thread.previous": t3 },
        { keybindings: () => keybindings },
      ),
    );
    stack.defer(registerKinListCommands(router, registry));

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
          [kinHostAtom, KIN_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const chat = stack.adopt(document.body.appendChild(document.createElement("a")), (made) =>
      made.remove(),
    );
    chat.setAttribute("data-kin-chat-row", "");
    const opened = vi.fn((event: Event) => event.preventDefault());
    chat.addEventListener("click", opened);
    const t3 = vi.fn();
    const { router, navigate, location } = fakeRouter("/kin/kin-host/org/money");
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
    stack.defer(registerKinListCommands(router, registry));

    const events = [press("k"), press("]"), press("[")];

    expect(navigate).not.toHaveBeenCalled();
    expect(opened).not.toHaveBeenCalled();
    // The keys still never reach the coding threads hidden behind Kin.
    expect(t3).not.toHaveBeenCalled();
    expect(events.every((event) => event.defaultPrevented)).toBe(true);
  });

  it("routes ⌘1..⌘9 to Chats, Files, Waiting on you, and visible engine Spaces in personal order", () => {
    using sw = renderSwitch({
      spaces: [
        { id: "bookings", name: "Bookings" },
        { id: "stock", name: "Stock" },
      ],
    });

    digit(1);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId",
      params: KIN_TARGET,
    });
    digit(2);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/files",
      params: KIN_TARGET,
    });
    digit(3);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/waiting",
      params: KIN_TARGET,
    });
    digit(4);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { ...KIN_TARGET, space: "bookings" },
    });
    digit(5);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { ...KIN_TARGET, space: "stock" },
    });

    sw.navigate.mockClear();
    digit(6);
    expect(sw.navigate).not.toHaveBeenCalled();
  });

  it("skips hidden Spaces and follows personal Space order for digit shortcuts", () => {
    using sw = renderSwitch({
      spaces: [
        { id: "bookings", name: "Bookings" },
        { id: "stock", name: "Stock" },
        { id: "clinic", name: "Clinic" },
      ],
    });
    setEngineNavPrefs(engineNavStorageKey(KIN_TARGET, null), {
      order: ["clinic", "stock"],
      hidden: ["bookings"],
    });

    digit(3);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/waiting",
      params: KIN_TARGET,
    });
    digit(4);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { ...KIN_TARGET, space: "clinic" },
    });
    digit(5);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/engine/$space",
      params: { ...KIN_TARGET, space: "stock" },
    });
  });

  it("leads from a coding thread back into Kin, and is no way out of Kin", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, KIN_HOST],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const { router, navigate, location } = fakeRouter("/kin-host/thread-1");
    stack.defer(registerKinListCommands(router, registry));

    press("s");
    expect(navigate).toHaveBeenCalledWith({ href: "/kin" });

    navigate.mockClear();
    expect(location.pathname).toBe("/kin");
    press("s");
    expect(navigate).not.toHaveBeenCalled();
  });
});

describe("startKinListTracking", () => {
  it("holds `/` for coding only while a coding page was the last one open", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, KIN_HOST]] }),
      (made) => made.dispose(),
    );
    stack.defer(startKinListTracking(fakeRouter("/draft/d-1").router, registry));
    expect(kinCodingOpen()).toBe(true);
    stack.defer(startKinListTracking(fakeRouter("/kin/kin-host/org-ambermill").router, registry));
    expect(kinCodingOpen()).toBe(false);
  });

  it("keeps Kin behind Settings when the tab reloads onto Settings", async () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, KIN_HOST]] }),
      (made) => made.dispose(),
    );
    // A reload runs the module afresh, with only what the tab kept.
    const reload = (n: number): Promise<typeof import("./kinListSwitch")> =>
      import(/* @vite-ignore */ `./kinListSwitch.ts?reload=${n}`);
    const team = "/kin/kin-host/org-ambermill/team";
    stack.defer(startKinListTracking(fakeRouter(team).router, registry));
    const overKin = await reload(1);
    expect(overKin.kinListShownAt("/settings/devices")).toBe("kin");
    stack.defer(overKin.startKinListTracking(fakeRouter("/projects/p-1").router, registry));
    expect((await reload(2)).kinListShownAt("/settings/devices")).toBe("threads");
  });
});
