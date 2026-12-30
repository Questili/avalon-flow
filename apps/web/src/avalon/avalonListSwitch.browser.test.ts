import type { AvalonHost } from "@t3tools/client-runtime/avalon/avalonHost";
import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonEngineCard } from "@t3tools/contracts/avalonEngine";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { KeybindingCommand, ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import type { AnyRouter } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it, vi } from "vite-plus/test";

import { environmentCatalog } from "../connection/catalog";
import { registerCommands } from "../shortcuts/dispatcher";
import { environmentPresentations } from "../state/presentation";
import { primaryServerKeybindingsAtom } from "../state/server";
import { avalonClient } from "./avalonClient";
import { avalonEngineShownAtom } from "./engine/avalonEngineHooks";
import {
  EMPTY_ENGINE_NAV_PREFS,
  engineNavStorageKey,
  setEngineNavPrefs,
} from "./avalonEngineNavPrefs";
import {
  avalonCodingOpen,
  registerAvalonListCommands,
  startAvalonListTracking,
} from "./avalonListSwitch";
import { avalonHostAtom } from "./useAvalonHost";

const AVALON_HOST: AvalonHost = {
  _tag: "host",
  environmentId: EnvironmentId.make(STORED_ID.hostSubject),
  connected: true,
  probe: { _tag: "error", message: "offline for a moment", transient: true },
};

const AVALON_TARGET = { environmentId: AVALON_HOST.environmentId, orgId: AvalonOrgId.make("org") };
/** The host once it has named the company, so the keys know where to go. */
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

  it("New over Avalon never leaks to coding threads", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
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

  it("the chat steps work while a closed sidebar stays in the page", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [avalonHostAtom, AVALON_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const add = (tag: string) =>
      stack.adopt(document.body.appendChild(document.createElement(tag)), (made) => made.remove());
    const chat = add("a");
    chat.setAttribute("data-avalon-chat-row", "");
    chat.textContent = "team";
    const opened = vi.fn((event: Event) => event.preventDefault());
    chat.addEventListener("click", opened);
    const sidebar = add("div");
    sidebar.setAttribute("role", "dialog");
    sidebar.hidden = true;
    const { router } = fakeRouter(`/avalon/${STORED_ID.hostSubject}/org/money`);
    stack.defer(registerAvalonListCommands(router, registry));

    press("]");

    expect(opened).toHaveBeenCalledOnce();
  });

  it("routes ⌘1..⌘9 to Notifications, Files, and visible engine Spaces in personal order", () => {
    using sw = renderSwitch({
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
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "bookings" },
    });
    digit(4);
    expect(sw.navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/engine/$space",
      params: { ...AVALON_TARGET, space: "stock" },
    });

    sw.navigate.mockClear();
    digit(5);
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
    setEngineNavPrefs(engineNavStorageKey(AVALON_TARGET, null), {
      order: ["clinic", "stock"],
      hidden: ["bookings"],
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
  it("holds `/` for coding only while a coding page was the last one open", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[avalonHostAtom, AVALON_HOST]] }),
      (made) => made.dispose(),
    );
    stack.defer(startAvalonListTracking(fakeRouter("/draft/d-1").router, registry));
    expect(avalonCodingOpen()).toBe(true);
    stack.defer(
      startAvalonListTracking(fakeRouter("/avalon/avalon-host/org-ambermill").router, registry),
    );
    expect(avalonCodingOpen()).toBe(false);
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

  it("acts in the company the page shows, not the browser's usual one", () => {
    const usual = EnvironmentId.make("host-one");
    const shown = EnvironmentId.make("host-two");
    const orgs = AsyncResult.success({
      orgs: [],
      me: [{ orgId: AVALON_TARGET.orgId, personId: "p-owner" }],
    } as never);
    const connection = { connection: { phase: "connected", error: null } };
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [environmentCatalog.catalogValueAtom, { isReady: true, entries: new Map() } as never],
          [
            environmentPresentations.presentationsAtom,
            new Map([usual, shown].map((id) => [id, connection])) as never,
          ],
          ...[usual, shown].map(
            (environmentId) =>
              [avalonClient.orgs({ environmentId, input: {} }), orgs] as [
                Atom.Atom<unknown>,
                unknown,
              ],
          ),
          ...[usual, shown].map(
            (environmentId) =>
              [
                avalonEngineShownAtom({ ...AVALON_TARGET, environmentId }),
                { spaces: [], drafts: [] },
              ] as [Atom.Atom<unknown>, unknown],
          ),
          [primaryServerKeybindingsAtom, keybindings],
        ],
      }),
      (made) => made.dispose(),
    );
    const { router, navigate } = fakeRouter(`/avalon/${shown}/org/engine/tasks`);
    stack.defer(startAvalonListTracking(router, registry));
    stack.defer(registerAvalonListCommands(router, registry));

    digit(2);

    expect(navigate).toHaveBeenLastCalledWith({
      to: "/avalon/$environmentId/$orgId/files",
      params: { environmentId: shown, orgId: AVALON_TARGET.orgId },
    });

    // Settings over Home stays with the company it was opened for; closed, Home is the usual one's.
    stack.defer(registry.mount(avalonHostAtom));
    const home = fakeRouter("/avalon");
    Object.assign(home.location, { searchStr: "?settings=company" });
    stack.defer(startAvalonListTracking(home.router, registry));
    expect(registry.get(avalonHostAtom)).toMatchObject({ environmentId: shown });
    stack.defer(startAvalonListTracking(fakeRouter("/avalon").router, registry));
    expect(registry.get(avalonHostAtom)).toMatchObject({ environmentId: usual });
  });
});
