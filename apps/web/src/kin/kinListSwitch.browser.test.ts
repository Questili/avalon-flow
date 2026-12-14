import type { KinHost } from "@t3tools/client-runtime/kin/kinHost";
import {
  kinPlaceSpace,
  kinSpaceFolded,
  kinSpaceName,
  type KinDestination,
  type KinNavigationSpace,
} from "@t3tools/client-runtime/kin/kinNavigation";
import {
  EnvironmentId,
  KinOrgId,
  type KeybindingCommand,
  type ResolvedKeybindingsConfig,
} from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import { registerCommands } from "../shortcuts/dispatcher";
import { primaryServerKeybindingsAtom } from "../state/server";
import {
  kinDestinationAt,
  kinDestinationLink,
  registerKinListCommands,
  startKinListTracking,
} from "./kinListSwitch";
import { kinClient } from "./kinClient";
import { kinOwnerLevelHereAtom, kinPlacesAtom } from "./kinPlacesAtom";
import { kinHostAtom } from "./useKinHost";

const KIN_HOST: KinHost = {
  _tag: "host",
  environmentId: EnvironmentId.make("kin-host"),
  connected: true,
  probe: { _tag: "error", message: "offline for a moment", transient: true },
};

const KIN_TARGET = { environmentId: KIN_HOST.environmentId, orgId: KinOrgId.make("org") };
/** The host once it has named the company, so the keys know where Tasks is. */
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

  it.each([
    { name: "whoever may add a task on Tasks", canAdd: true, tasks: true, opens: true },
    { name: "someone the host lets add none", canAdd: false, tasks: true, opens: false },
    { name: "someone without Tasks", canAdd: true, tasks: false, opens: false },
  ])("New over Kin opens a blank new task for $name: $opens", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, KIN_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
          [kinClient.workCreate.permissionAtom(KIN_TARGET.environmentId), row.canAdd],
          [
            kinPlacesAtom(KIN_TARGET),
            { destinations: row.tasks ? ["chats", "tasks"] : ["chats"], answered: true },
          ],
        ],
      }),
      (made) => made.dispose(),
    );
    const t3 = vi.fn();
    const { router, navigate } = fakeRouter("/kin/kin-host/org/chat");
    stack.defer(registerCommands({ "chat.new": t3 }, { keybindings: () => keybindings }));
    stack.defer(registerKinListCommands(router, registry));

    const event = press("k");

    // Either way the key never starts a coding thread behind Kin.
    expect(t3).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
    if (row.opens)
      expect(navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/kin/$environmentId/$orgId/tasks",
        params: KIN_TARGET,
        search: { open: "new" },
      });
    else expect(navigate).not.toHaveBeenCalled();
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
          [kinClient.workCreate.permissionAtom(KIN_TARGET.environmentId), true],
          [kinPlacesAtom(KIN_TARGET), { destinations: ["chats", "tasks"], answered: true }],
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

  it("keeps ⌘1 to ⌘5 on the destinations and nothing on the digit after them", () => {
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
    const nav = stack.adopt(document.body.appendChild(document.createElement("nav")), (made) =>
      made.remove(),
    );
    const clicked: Array<string> = [];
    for (const name of ["chats", "tasks", "money", "clients", "files"]) {
      const link = nav.appendChild(document.createElement("a"));
      link.textContent = name;
      link.setAttribute("data-kin-destination", name);
      link.addEventListener("click", (event) => {
        event.preventDefault();
        clicked.push(name);
      });
    }
    const { router } = fakeRouter("/kin/kin-host/org/tasks");
    stack.defer(registerKinListCommands(router, registry));
    const digit = (n: number) =>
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

    digit(5);
    digit(6);

    expect(clicked).toEqual(["files"]);
  });

  it("opens available primary Spaces from narrow-window ⌘1-⌘5 regardless of customized, with old-host and project-only fallback", () => {
    using stack = new DisposableStack();
    const spacesAtom = kinClient.spacesList({
      environmentId: KIN_TARGET.environmentId,
      input: { orgId: KIN_TARGET.orgId },
    });
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, KIN_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
          [kinOwnerLevelHereAtom(KIN_TARGET.environmentId), true],
          [
            kinPlacesAtom(KIN_TARGET),
            { destinations: ["chats", "tasks", "money", "clients", "files"], answered: true },
          ],
          [
            spacesAtom,
            AsyncResult.success({
              spaces: [
                { id: "tasks", name: "Tasks", dock: true, rev: 0, mine: false },
                { id: "clients", name: "Clients", dock: true, rev: 0, mine: false },
              ],
            }) as never,
          ],
        ],
      }),
      (made) => made.dispose(),
    );
    const { router, navigate } = fakeRouter("/kin/kin-host/org/files");
    stack.defer(registerKinListCommands(router, registry));
    const digit = (n: number) =>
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

    digit(2);
    expect(navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/space/$space",
      params: { ...KIN_TARGET, space: "tasks" },
    });
    // Money not advertised -> falls back to full Money home.
    digit(3);
    expect(navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/money",
      params: KIN_TARGET,
    });
    // Clients advertised and owner-level -> opens Clients Space.
    digit(4);
    expect(navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/space/$space",
      params: { ...KIN_TARGET, space: "clients" },
    });
  });

  it("opens the Projects Space on Clients' digit for a project lead without every client", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({
        initialValues: [
          [kinHostAtom, KIN_HOST_READY],
          [primaryServerKeybindingsAtom, keybindings],
          [kinOwnerLevelHereAtom(KIN_TARGET.environmentId), false],
          [
            kinPlacesAtom(KIN_TARGET),
            { destinations: ["chats", "tasks", "clients", "files"], answered: true },
          ],
          [
            kinClient.spacesList({
              environmentId: KIN_TARGET.environmentId,
              input: { orgId: KIN_TARGET.orgId },
            }),
            AsyncResult.success({
              spaces: [
                { id: "tasks", name: "Tasks", dock: true, rev: 0, mine: false },
                { id: "projects", name: "Projects", dock: true, rev: 0, mine: false },
              ],
            }) as never,
          ],
        ],
      }),
      (made) => made.dispose(),
    );
    const { router, navigate } = fakeRouter("/kin/kin-host/org/files");
    stack.defer(registerKinListCommands(router, registry));
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        code: "Digit3",
        key: "3",
        metaKey: true,
        ctrlKey: true,
        cancelable: true,
        bubbles: true,
      }),
    );
    expect(navigate).toHaveBeenLastCalledWith({
      to: "/kin/$environmentId/$orgId/space/$space",
      params: { ...KIN_TARGET, space: "projects" },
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
  it.each([
    { host: KIN_HOST, opens: "/kin" },
    { host: { _tag: "none" } as const, opens: "/" },
  ])("a launch at / with host $host._tag and none saved opens $opens", (row) => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, row.host]] }),
      (made) => made.dispose(),
    );
    const { router, location } = fakeRouter("/");
    stack.defer(startKinListTracking(router, registry));

    expect(location.pathname).toBe(row.opens);
  });

  it("returns Chats to the chat you left only on the host it is on", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, KIN_HOST]] }),
      (made) => made.dispose(),
    );
    const { router } = fakeRouter("/kin/kin-host/org-ambermill/chat-rhea");
    stack.defer(startKinListTracking(router, registry));
    const on = (host: string) =>
      kinDestinationLink("chats", {
        environmentId: EnvironmentId.make(host),
        orgId: KinOrgId.make("org-ambermill"),
      });

    expect(on("kin-host")).toMatchObject({ params: { chatId: "chat-rhea" } });
    expect(on("other-host")).toEqual({ to: "/kin" });
  });

  it("sends Chats pressed in a chat to the Chats home, and from elsewhere back to that chat", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, KIN_HOST]] }),
      (made) => made.dispose(),
    );
    const target = {
      environmentId: EnvironmentId.make("kin-host"),
      orgId: KinOrgId.make("org-ambermill"),
    };
    const chat = "/kin/kin-host/org-ambermill/chat-rhea";
    stack.defer(startKinListTracking(fakeRouter(chat).router, registry));

    expect(kinDestinationLink("chats", target, false, chat)).toEqual({ to: "/kin" });
    expect(
      kinDestinationLink("chats", target, false, "/kin/kin-host/org-ambermill/money"),
    ).toMatchObject({
      params: { chatId: "chat-rhea" },
    });
    expect(kinDestinationLink("chats", target, false, "/kin")).toMatchObject({
      params: { chatId: "chat-rhea" },
    });
  });

  it("keeps Chats on the chat you left after a visit to Files", () => {
    using stack = new DisposableStack();
    const registry = stack.adopt(
      AtomRegistry.make({ initialValues: [[kinHostAtom, KIN_HOST]] }),
      (made) => made.dispose(),
    );
    const target = {
      environmentId: EnvironmentId.make("kin-host"),
      orgId: KinOrgId.make("org-ambermill"),
    };
    stack.defer(
      startKinListTracking(fakeRouter("/kin/kin-host/org-ambermill/chat-rhea").router, registry),
    );
    stack.defer(
      startKinListTracking(fakeRouter("/kin/kin-host/org-ambermill/files").router, registry),
    );

    expect(kinDestinationLink("chats", target)).toMatchObject({ params: { chatId: "chat-rhea" } });
  });
});

describe("kinDestinationAt", () => {
  it("selects a primary Space on both paths and leaves standalone Spaces to their own sidebar items", () => {
    expect(kinDestinationAt("/kin/env-1/org-1/space/prospects")).toBeNull();
    expect(kinDestinationAt("/kin/env-1/org-1/clients")).toBe("clients");
    expect(kinDestinationAt("/kin/env-1/org-1/space/clients")).toBe("clients");
    expect(kinDestinationAt("/kin/env-1/org-1/space/tasks")).toBe("tasks");
    expect(kinDestinationAt("/kin/env-1/org-1/space/money")).toBe("money");
  });
});

describe("kinDestinationLink", () => {
  const space = (
    id: string,
    extra?: { customized?: true; archived?: true },
  ): KinNavigationSpace => ({
    id,
    name: id === "money" ? "Ledger" : id.charAt(0).toUpperCase() + id.slice(1),
    ...extra,
  });
  const link = (
    destination: "tasks" | "money" | "clients",
    spaces: ReadonlyArray<KinNavigationSpace>,
    seesClients = true,
  ) =>
    kinDestinationLink(
      destination,
      KIN_TARGET,
      false,
      null,
      kinPlaceSpace(spaces, destination, seesClients)?.space ?? null,
    );
  const spaceAt = (id: string) => ({
    to: "/kin/$environmentId/$orgId/space/$space",
    params: { ...KIN_TARGET, space: id },
  });

  it("opens available primary Spaces regardless of customized and falls back to place paths when absent", () => {
    const spaces = [space("tasks"), space("money", { customized: true }), space("projects")];
    expect(link("tasks", spaces)).toEqual(spaceAt("tasks"));
    expect(kinPlaceSpace(spaces, "money", true)).toEqual({ space: "money", name: "Ledger" });
    expect(link("money", spaces)).toEqual(spaceAt("money"));
    expect(link("clients", spaces)).toEqual({
      to: "/kin/$environmentId/$orgId/clients",
      params: KIN_TARGET,
    });
  });

  it("makes Clients the Projects Space for a project lead without every client, as the phone's bar does", () => {
    const spaces = [space("clients"), space("projects"), space("prospects")];
    expect(kinPlaceSpace(spaces, "clients", false)).toEqual({
      space: "projects",
      name: "Projects",
    });
    expect(link("clients", spaces, false)).toEqual(spaceAt("projects"));
    expect(link("clients", spaces, true)).toEqual(spaceAt("clients"));
    // An archived Projects can't stand in: Clients keeps its own page.
    expect(kinPlaceSpace([space("projects", { archived: true })], "clients", false)).toBeNull();

    const own = (
      seesClients: boolean,
      destinations: ReadonlyArray<KinDestination> = ["chats", "clients"],
    ) =>
      spaces.filter((one) => !kinSpaceFolded(one, destinations, seesClients)).map((one) => one.id);
    expect(own(true)).toEqual(["clients", "projects", "prospects"]);
    // The lead's Projects is Clients' row, and Prospects is never theirs.
    expect(own(false)).toEqual(["clients"]);
    expect(own(true, ["chats"])).toEqual(["clients", "projects"]);
  });
});

describe("kinSpaceName", () => {
  it("calls a place's starter, archived or not, by the company's name, and keeps a renamed one's own", () => {
    const shell = { rev: 1, sections: [{ id: "clients", on: true, name: "Patients" }] };
    const starter = { id: "clients", name: "Clients", archived: true as const };
    expect(kinSpaceName(starter, shell)).toBe("Patients");
    expect(kinSpaceName(starter, null)).toBe("Clients");
    expect(kinSpaceName({ ...starter, customized: true }, shell)).toBe("Clients");
    expect(kinSpaceName({ id: "projects", name: "Projects" }, shell)).toBe("Projects");
  });
});
