import "~/index.css";

import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AuthOrchestrationReadScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { expectAvalonScreenAccessible } from "./avalonA11y.testkit";

vi.mock("../components/chat/GlobalVoiceInputIndicator", () => ({
  GlobalVoiceInputIndicator: () => null,
}));

const shown = vi.hoisted(() => ({
  host: "env-1",
  hears: new Set<() => void>(),
  owner: true,
  rules: true,
  me: "p-owner",
}));

// The company's host after its connection dropped: its last answer is still known.
vi.mock(import("./useAvalonHost"), async (importOriginal) => {
  const { useSyncExternalStore } = await import("react");
  const useHost = () =>
    ({
      _tag: "host",
      environmentId: useSyncExternalStore(
        (changed) => {
          shown.hears.add(changed);
          return () => shown.hears.delete(changed);
        },
        () => shown.host,
      ),
      connected: false,
      probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId: "org-1", personId: shown.me }] } },
    }) as never;
  return { ...(await importOriginal()), useAvalonHost: useHost, useAvalonHostAt: useHost };
});

vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const { Atom: A } = await import("effect/reactivity");
  const runsIt = A.make(true);
  const doesNot = A.make(false);
  return {
    ...(await importOriginal()),
    avalonOwnerLevelHereAtom: (() => (shown.owner ? runsIt : doesNot)) as never,
  };
});

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { AsyncResult: R, Atom: A } = await import("effect/reactivity");
  const people = A.make(
    R.success({
      ownerPersonId: "p-rhea",
      profiles: [{ personId: "p-rhea", displayName: "Rhea Kapoor" }],
    }),
  );
  const allowed = A.make(true);
  const denied = A.make(false);
  const granted = A.make("granted" as const);
  const refused = A.make("refused" as const);
  const finance = {
    orgId: "org-1",
    agentId: "ambermill-finance",
    name: "Finance",
    domain: "finance",
    charter: "Invoices and the bank.",
    model: "invented-model",
    ownerChatId: "chat-finance",
    working: false,
    tracking: [],
  };
  const leads = A.make(R.success({ leads: [finance] }));
  const agentPage = A.make(
    R.success({
      profile: finance,
      model: { instanceId: "invented", model: "invented-model" },
      runsOn: { instanceId: "invented", model: "invented-model" },
      modelNote: null,
      character: null,
      teamAgent: false,
      usedThisMonth: { turns: 0, tokens: 0 },
      quietHours: { from: "20:00", to: "08:00" },
      connections: [],
      playbooks: [],
    }),
  );
  const defaults = A.make(R.success({ model: null }));
  const memory = A.make(R.success({ items: [], teamMemoryEnabled: false }));
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      profiles: () => people as never,
      leads: () => leads as never,
      agentPage: () => agentPage as never,
      agentDefaults: () => defaults as never,
      memory: () => memory as never,
      leadCreate: {
        ...real.avalonClient.leadCreate,
        permissionAtom: () => allowed,
      },
      memorySetVisibility: {
        ...real.avalonClient.memorySetVisibility,
        permissionAtom: () => allowed,
        permissionStateAtom: () => granted,
      },
      memorySaveRules: {
        ...real.avalonClient.memorySaveRules,
        permissionAtom: () => (shown.rules ? allowed : denied),
        permissionStateAtom: () => refused,
      },
      inviteCreate: {
        ...real.avalonClient.inviteCreate,
        permissionStateAtom: () => refused,
      },
    },
  };
});

// The page itself has its own tests; here it is only what the owner is typing into.
vi.mock("./settings/AvalonRulesPage", () => ({
  AvalonRulesPage: () => <textarea aria-label="Standing rules" />,
}));

import { act, render } from "../../test/render";
import { SidebarProvider } from "../components/ui/sidebar";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { environmentSession } from "../state/session";
import { startAvalonListTracking } from "./avalonListSwitch";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { avalonHostAtom } from "./useAvalonHost";
import { AvalonSettingsModalHost } from "./settings/AvalonSettingsModalFrame";

const chatOnly = vi.hoisted(() => ({ on: false }));
vi.mock(import("./avalonChatOnlySession"), async (importOriginal) => ({
  ...(await importOriginal()),
  isChatOnlySession: () => chatOnly.on,
}));

describe("Avalon's Settings while its host is offline", () => {
  it("stays open on the page being typed into, with the typing kept", async () => {
    await using _screen = await render(
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>,
      { router: "/avalon?settings=rules" },
    );
    const rules = page.getByRole("textbox", { name: "Standing rules" });
    await expect.element(rules).toBeVisible();
    await userEvent.fill(rules.element(), "Invented rule: mine.");
    await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
    await expect.element(rules).toHaveValue("Invented rule: mine.");
    expectAvalonScreenAccessible();

    // Another host's company takes over, under the same company id: nothing typed goes along.
    using _usual = { [Symbol.dispose]: () => void (shown.host = "env-1") };
    shown.host = "env-2";
    for (const changed of shown.hears) changed();
    await expect.element(rules).toHaveValue("");
  });
});

const session = (scopes: NonNullable<AuthSessionState["scopes"]>) =>
  AsyncResult.success<AuthSessionState>({
    authenticated: true,
    scopes,
    auth: {
      policy: "remote-reachable",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test-session",
    },
  });
const HOLDS_THE_APP = session([AuthOrchestrationReadScope]);
const CHATS_ONLY = session([AuthAvalonChatScope]);
type SessionRead = AsyncResult.AsyncResult<AuthSessionState, never>;

/** What the host has said about this browser's session, as its read stands. */
const sessionReads = (read: SessionRead) =>
  appAtomRegistry
    .ensureNode(environmentSession.sessionStateAtom(EnvironmentId.make("env-1")))
    .setInitialValue(read as never);

const openSettings = async (address: string, width = 1280, read: SessionRead = HOLDS_THE_APP) => {
  sessionReads(read);
  await page.viewport(width, 900);
  return render(
    <AppAtomRegistryProvider>
      <SidebarProvider>
        <AvalonSettingsModalHost />
      </SidebarProvider>
    </AppAtomRegistryProvider>,
    { router: address },
  );
};

describe("Settings' menu", () => {
  it("says who to ask for a page this person can't open, and never opens another", async () => {
    using _usual = { [Symbol.dispose]: () => void (shown.owner = true) };
    shown.owner = false;
    await using _screen = await openSettings("/avalon?settings=team");
    await expect.element(page.getByText("You don't have access to Team")).toBeVisible();
    await expect.element(page.getByText(/Rhea Kapoor runs the company/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Profile" })).toBeVisible();
    expect(page.getByRole("button", { name: "Team" }).elements()).toHaveLength(0);
    expect(document.querySelector("[aria-current=page][data-avalon-settings-section]")).toBeNull();
  });

  it("never sends the owner to an owner for a page this sign-in leaves out", async () => {
    using _usual = {
      [Symbol.dispose]: () => void Object.assign(shown, { rules: true, me: "p-owner" }),
    };
    Object.assign(shown, { rules: false, me: "p-rhea" });
    await using _screen = await openSettings("/avalon?settings=rules");
    await expect.element(page.getByText("This device can't open Standing rules")).toBeVisible();
    expect(page.getByText(/runs the company/).elements()).toHaveLength(0);
  });

  it("opens a setting an older address names on the page that holds it now", async () => {
    await using screen = await openSettings("/avalon?settings=notifications&at=avalon-theme");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("avalon-theme")),
    );
    expect(screen.router!.state.location.searchStr).toBe("?settings=appearance&at=avalon-theme");
  });

  it("puts focus on the name of a page found by name, from the narrow menu and from a subpage", async () => {
    await using screen = await openSettings("/avalon?settings=", 390);
    const search = page.getByRole("combobox", { name: "Search settings" });
    const name = page.getByRole("heading", { name: "Standing rules" });
    await userEvent.fill(search, "standing rules");
    await userEvent.keyboard("{Enter}");
    await expect.element(name).toHaveFocus();
    expect(screen.router!.state.location.searchStr).toBe("?settings=rules");

    await page.viewport(1280, 900);
    openAvalonSettings(screen.router!.history, "rules", { open: "anything" });
    await vi.waitFor(() =>
      expect(screen.router!.state.location.searchStr).toBe("?settings=rules&open=anything"),
    );
    await userEvent.fill(search, "standing rules");
    await userEvent.keyboard("{Enter}");
    await expect.element(name).toHaveFocus();
    expect(screen.router!.state.location.searchStr).toBe("?settings=rules");
  });

  it("finds a setting by typing and lands on it from the keyboard", async () => {
    await using screen = await openSettings("/avalon?settings=guides");
    const search = page.getByRole("combobox", { name: "Search settings" });
    await userEvent.fill(search, "backup nonsense");
    await expect.element(page.getByText("No settings found")).toBeVisible();
    // Escape clears the search and leaves Settings open.
    await userEvent.keyboard("{Escape}");
    await expect.element(search).toHaveValue("");
    await expect.element(page.getByRole("dialog", { name: "Settings" })).toBeVisible();

    await userEvent.fill(search, "dark mode");
    await expect
      .element(page.getByRole("option", { name: /Theme/ }))
      .toHaveAttribute("aria-selected", "true");
    expectAvalonScreenAccessible();
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("avalon-theme")),
    );
    expect(screen.router!.state.location.searchStr).toContain("settings=appearance");
    // The menu is back, on the page that was opened.
    await expect
      .element(page.getByRole("button", { name: /^Appearance & chats/ }))
      .toHaveAttribute("aria-current", "page");

    // Found again from the same page, it is marked again.
    await userEvent.fill(search, "dark mode");
    await userEvent.keyboard("{Enter}");
    await vi.waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById("avalon-theme")),
    );
  });
});

describe("Settings' Devices & sign-in", () => {
  it("holds a person's devices and coding agent keys, which Profile no longer does", async () => {
    await using _screen = await openSettings("/avalon?settings=devices");
    await expect.element(page.getByRole("button", { name: "Link a device" })).toBeVisible();
    await expect.element(page.getByText("Coding agent keys")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Profile" }));
    await expect.element(page.getByRole("heading", { name: "Profile" })).toBeVisible();
    await expect.element(page.getByText("Coding agent keys")).not.toBeInTheDocument();
    expect(document.getElementById("avalon-devices")).toBeNull();
  });
});

describe("This computer in Avalon's Settings", () => {
  const heading = (name: string) => page.getByRole("heading", { name, exact: true });
  const address = (screen: Awaited<ReturnType<typeof openSettings>>) => {
    const { pathname, searchStr } = screen.router!.state.location;
    return `${pathname}${searchStr}`;
  };
  // The app's own tracking, which turns its addresses for these pages into Settings'.
  const track = (screen: Awaited<ReturnType<typeof openSettings>>) => {
    const registry = AtomRegistry.make({
      initialValues: [
        [
          avalonHostAtom,
          {
            _tag: "host",
            environmentId: "env-1",
            connected: false,
            probe: { _tag: "ready", orgs: { orgs: [], me: [{ orgId: "org-1" }] } },
          } as never,
        ],
      ],
    });
    const stop = startAvalonListTracking(screen.router!, registry);
    return {
      [Symbol.dispose]() {
        stop();
        registry.dispose();
      },
    };
  };

  // Each panel's code is fetched when first opened, which a busy machine can take seconds over.
  const panelDrawn = (what: string) =>
    vi.waitFor(
      () =>
        expect(
          document.querySelector(
            "[data-avalon-panel] [data-settings-page-scroll], [data-avalon-panel] header",
          ),
          what,
        ).not.toBeNull(),
      { timeout: 10_000 },
    );

  it("opens each of its pages in Settings, with none of the menu a link out", async () => {
    await using screen = await openSettings("/avalon?settings=profile");
    for (const [name, section] of [
      ["AI accounts", "providers"],
      ["Sharing & access", "access"],
      ["Maintenance", "maintenance"],
      ["About", "about"],
      ["Usage", "usage"],
    ] as const) {
      await userEvent.click(page.getByRole("button", { name, exact: true }));
      await vi.waitFor(() => expect(address(screen)).toBe(`/avalon?settings=${section}`));
      await expect.element(heading(name)).toBeVisible();
      await panelDrawn(section);
      // Only the panel scrolls, never the page around it as well.
      const panel = document.querySelector<HTMLElement>("[data-avalon-panel]")!;
      expect(getComputedStyle(panel.parentElement!).overflowY).toBe("hidden");
      expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
      // One name and one close button, whatever the panel draws on its own page.
      expect(
        heading(name)
          .elements()
          .filter((one) => one.checkVisibility()),
      ).toHaveLength(1);
      expect(page.getByRole("button", { name: "Close" }).elements()).toHaveLength(1);
    }
    for (const link of document.querySelectorAll("nav a"))
      expect(link.getAttribute("href")).toBeNull();
    for (const name of ["Keyboard shortcuts", "Environments", "All app settings"])
      expect(page.getByRole("button", { name }).elements()).toHaveLength(0);
  });

  it("finds its pages by what people call them", async () => {
    await using screen = await openSettings("/avalon?settings=profile");
    const search = page.getByRole("combobox", { name: "Search settings" });
    for (const [words, section] of [
      ["providers", "providers"],
      ["tailscale", "access"],
      ["pairing", "access"],
      ["diagnostics", "maintenance"],
      ["licenses", "about"],
      ["tokens", "usage"],
    ] as const) {
      await userEvent.fill(search, words);
      await userEvent.keyboard("{Enter}");
      await vi.waitFor(() => expect(address(screen)).toBe(`/avalon?settings=${section}`));
    }
  });

  it("keeps the app's own addresses inside Settings, one step back at a time", async () => {
    await using screen = await openSettings("/avalon");
    using _tracking = track(screen);
    const { history } = screen.router!;
    history.push("/usage");
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon?settings=usage"));
    await expect.element(heading("Usage")).toBeVisible();
    history.push("/settings/diagnostics");
    await vi.waitFor(() =>
      expect(address(screen)).toBe("/avalon?settings=maintenance&open=diagnostics"),
    );
    await expect.element(page.getByRole("button", { name: "Back to Maintenance" })).toBeVisible();
    history.back();
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon?settings=usage"));
    history.forward();
    await vi.waitFor(() => expect(address(screen)).toContain("open=diagnostics"));
    await userEvent.click(page.getByRole("button", { name: "Close" }));
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon"));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    // A page Settings doesn't hold is still the app's.
    history.push("/settings/keybindings");
    await vi.waitFor(() => expect(address(screen)).toBe("/settings/keybindings"));
    // Opened from a coding thread, so are the ones it does.
    history.push("/env-1/a-coding-thread");
    await vi.waitFor(() => expect(address(screen)).toBe("/env-1/a-coding-thread"));
    history.push("/usage");
    await vi.waitFor(() => expect(address(screen)).toBe("/usage"));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });

  it("reopens in Settings when one of the app's addresses is loaded cold", async () => {
    // The tab was on Avalon before the reload.
    {
      await using before = await openSettings("/avalon");
      using _before = track(before);
    }
    await using screen = await openSettings("/settings/open-source-licenses");
    using _tracking = track(screen);
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon?settings=about&open=licenses"));
    await userEvent.click(page.getByRole("button", { name: "Back to About" }));
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon?settings=about"));
  });

  it("waits for a remote session's own answer before showing any of it", async () => {
    const waiting = AsyncResult.initial<AuthSessionState>(true);
    const failedAfter = (last: SessionRead) =>
      AsyncResult.failureWithPrevious(Cause.die("offline"), {
        previous: Option.some(last),
      }) as SessionRead;
    const panel = () => document.querySelector("[data-avalon-panel]");
    for (const section of ["providers", "access"]) {
      await using _screen = await openSettings(`/avalon?settings=${section}`, 1280, waiting);
      const menu = page.getByText("This computer", { exact: true });
      await expect.element(page.getByText(mSource(AVALON_OFFLINE_PAGE.title))).toBeVisible();
      expect(menu.elements()).toHaveLength(0);
      expect(panel()).toBeNull();
      // Nothing answered yet is no answer, however the read ended.
      await act(() => sessionReads(AsyncResult.fail("offline") as never));
      await expect.element(page.getByText(mSource(AVALON_OFFLINE_PAGE.title))).toBeVisible();
      expect(panel()).toBeNull();

      await act(() => sessionReads(HOLDS_THE_APP));
      await expect.element(menu).toBeVisible();
      await vi.waitFor(() => expect(panel()).not.toBeNull());
      // Dropped after answering, the page stays as it was.
      await act(() => sessionReads(failedAfter(HOLDS_THE_APP)));
      await expect.element(menu).toBeVisible();
      expect(panel()).not.toBeNull();

      await act(() => sessionReads(CHATS_ONLY));
      await expect.element(page.getByText(/You don't have access to/)).toBeVisible();
      // And a teammate's stays closed, never opened by a dropped connection.
      await act(() => sessionReads(failedAfter(CHATS_ONLY)));
      await expect.element(page.getByText(/You don't have access to/)).toBeVisible();
      expect(menu.elements()).toHaveLength(0);
      expect(panel()).toBeNull();
    }
  });

  it("opens its pages from an address that names no real account or computer", async () => {
    for (const address of [
      "settings=providers&find=foo/bar",
      "settings=providers&find=%20&instanceId=foo/bar",
      "settings=access&find=%20",
      "settings=access&machine=%20",
      "settings=maintenance&find=%20",
      "settings=usage&find=%20",
    ]) {
      await using _screen = await openSettings(`/avalon?${address}`);
      await panelDrawn(address);
    }
  });

  it("tells a teammate and a co-owner who to ask, and lists none of it", async () => {
    chatOnly.on = true;
    using _usual = {
      [Symbol.dispose]() {
        shown.owner = true;
        chatOnly.on = false;
      },
    };
    for (const owner of [false, true]) {
      shown.owner = owner;
      await using _screen = await openSettings("/avalon?settings=access");
      await expect
        .element(page.getByText("You don't have access to Sharing & access"))
        .toBeVisible();
      await expect.element(page.getByText(/Rhea Kapoor runs the company/)).toBeVisible();
      expect(page.getByRole("button", { name: "Sharing & access" }).elements()).toHaveLength(0);
      expect(page.getByText("This computer").elements()).toHaveLength(0);
    }
  });

  it("shows a Back arrow to the agent when opening Memory from its Settings subpage", async () => {
    await using screen = await openSettings("/avalon?settings=agents");
    const agent = "/avalon?settings=agents&open=ambermill-finance";
    await userEvent.click(page.getByRole("button", { name: "Open Finance" }));
    await expect.element(page.getByText("Invoices and the bank.")).toBeVisible();
    expect(address(screen)).toBe(agent);

    // Second Memory button is the row on the agent's subpage; the first is the Settings menu item.
    await userEvent.click(page.getByRole("button", { name: "Memory" }).nth(1));
    await vi.waitFor(() => expect(address(screen)).toBe("/avalon?settings=memory&find=Finance"));
    const back = page.getByRole("button", { name: "Back to Finance" });
    await expect.element(back).toBeVisible();

    await userEvent.click(back);
    await vi.waitFor(() => expect(address(screen)).toBe(agent));
    await expect.element(page.getByText("Invoices and the bank.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Back to Agents" })).toBeVisible();
  });
});
