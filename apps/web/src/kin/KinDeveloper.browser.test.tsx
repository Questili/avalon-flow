import {
  EnvironmentId,
  KinAgentId,
  KinChatId,
  KinMessageId,
  KinOrgId,
  KinPersonId,
  KinWakeupId,
  type KinBlock,
  type KinBlockGroup,
  type KinWhyEntry,
  type KinWhyHealthEntry,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { AsyncResult, Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { act, fakeTimers, render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import {
  KinDeveloperHost,
  KinDeveloperRowHint,
  KinDeveloperSetting,
  useKinDeveloperHints,
} from "./KinDeveloper";
import {
  kinDeveloperEnvironmentAtom,
  kinDeveloperMarkerHiddenAtom,
  kinDeveloperOnAtom,
  kinDeveloperPanelAtom,
  openKinDeveloperPanel,
  setKinDeveloperOn,
  toggleKinDeveloperPanel,
} from "./kinDeveloperState";

const environmentId = EnvironmentId.make("env-1");
const orgId = KinOrgId.make("org-1");
const chatId = KinChatId.make("chat-1");

const host = vi.hoisted(() => ({
  permitted: true,
  connected: true,
  groups: [] as ReadonlyArray<KinBlockGroup>,
  blocks: [] as ReadonlyArray<KinBlock>,
  why: {} as Record<string, ReadonlyArray<KinWhyEntry>>,
  health: [] as ReadonlyArray<KinWhyHealthEntry>,
  asked: [] as Array<{ readonly read: string; readonly input: unknown }>,
  whyNext: {} as Record<string, unknown>,
  topReads: 0,
  permissionReads: 0,
}));

vi.mock(import("../state/use-atom-command"), () => ({ useAtomCommand: () => vi.fn() }) as never);
vi.mock(import("@tanstack/react-router"), async (importOriginal) => ({
  ...(await importOriginal()),
  useParams: (() => ({ environmentId: "env-1", orgId: "org-1", chatId: "chat-1" })) as never,
  Link: ((props: { readonly children: unknown }) => (
    <a href="#chat">{props.children as never}</a>
  )) as never,
}));
vi.mock(import("./useKinHost"), async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    useKinHost: () => ({ _tag: "host", environmentId: "env-1" }),
    kinRouteHostAtom: () =>
      Atom.make(() => ({
        _tag: "host",
        environmentId: "env-1",
        connected: host.connected,
        probe: { _tag: "ready", orgs: { me: [{ orgId: "org-1" }] } },
      })),
  } as never;
});
vi.mock(import("./kinClient"), () => {
  const answer = (read: string, input: unknown, value: unknown) => {
    host.asked.push({ read, input });
    return Atom.make(AsyncResult.success(value));
  };
  const why = (read: string) => (request: { input: { chatId?: string } }) =>
    answer(read, request.input, {
      entries: host.why[read] ?? [],
      next: host.whyNext[read] ?? null,
    });
  return {
    kinClient: {
      blocksTopRead: {
        permissionAtom: () => {
          host.permissionReads++;
          return Atom.make(host.permitted);
        },
      },
      blocksTop: ({ input }: { input: unknown }) => {
        host.asked.push({ read: "top", input });
        // Read again on every refresh, so a test can count how often the marker asks.
        return Atom.make(() => {
          host.topReads++;
          return AsyncResult.success({ groups: host.groups });
        });
      },
      blocksRecent: ({ input }: { input: unknown }) =>
        answer("recent", input, { blocks: host.blocks, next: null }),
      blocksRecentRead: {},
      whyTurns: why("turns"),
      whyTurnsRead: {},
      whyPush: why("push"),
      whyPushRead: {},
      whyTriggers: why("triggers"),
      whyTriggersRead: {},
      whyHeld: why("held"),
      whyHeldRead: {},
      whyChat: why("chat"),
      whyChatRead: {},
      whyHealth: ({ input }: { input: unknown }) =>
        answer("health", input, { entries: host.health, next: null }),
      whyHealthRead: {},
      inbox: () =>
        Atom.make(
          AsyncResult.success({ value: { chats: [{ chatId: "chat-1", title: "Launch plan" }] } }),
        ),
    },
  } as never;
});

// Invented people, agents and records.
const at = (minute: number) => DateTime.makeUnsafe(Date.UTC(2026, 11, 5, 9, minute));
const growth = { agentId: KinAgentId.make("growth"), name: "Growth" };
const zoya = { personId: KinPersonId.make("zoya"), name: "Zoya" };
const block = (seq: number, rule: string, attempted: string, extra: Partial<KinBlock> = {}) =>
  ({
    seq,
    at: at(seq),
    rule,
    attempted,
    place: "shared",
    agent: growth,
    person: zoya,
    wakeupId: KinWakeupId.make("w-2"),
    ...extra,
  }) as KinBlock;
const row = (id: string, fields: Partial<KinWhyEntry>): KinWhyEntry => ({
  kind: "turn",
  id: id as KinWhyEntry["id"],
  code: "unknown",
  subject: null,
  platform: null,
  pushOutcome: null,
  httpStatus: null,
  at: at(10),
  until: null,
  chatId: null,
  messageId: null,
  eventId: null,
  wakeupId: null,
  agentId: null,
  agentName: null,
  targetAgentId: null,
  targetAgentName: null,
  personId: null,
  personName: null,
  attempts: null,
  startedAt: null,
  endedAt: null,
  ...fields,
});

function seed(permitted = true) {
  host.permitted = permitted;
  host.connected = true;
  host.asked = [];
  host.whyNext = {};
  host.topReads = 0;
  host.permissionReads = 0;
  host.groups = [
    { rule: "session.outside", attempted: "shell", place: "shared", count: 2 },
    { rule: "tool.later", attempted: "kin_memory_write", place: "owner", count: 1 },
  ];
  host.blocks = [
    block(5, "hold.quiet", "notice", {
      wakeupId: null,
      chatId,
      detail: "silent",
      releaseAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 6, 7)),
    }),
    block(4, "cap.daily", "turn", { detail: "silent", releaseAt: null }),
    block(3, "memory.claim", "memory_write", { chatId }),
  ];
  host.why = {
    turns: [
      row("t-1", { kind: "turn", code: "timed_out", agentName: "Growth", chatId, attempts: 2 }),
      row("m-1", { kind: "message", code: "reach_restricted", personName: "Zoya", chatId }),
    ],
    push: [
      row("p-1", {
        kind: "push",
        code: "no_device",
        pushOutcome: "skipped",
        personName: "Zoya",
        chatId,
      }),
      row("p-2", {
        kind: "push",
        code: "gateway_error",
        pushOutcome: "failed",
        platform: "android",
        httpStatus: 503,
      }),
    ],
    triggers: [row("s-1", { kind: "trigger", code: "nothing_new", subject: "check_in" })],
    held: [
      row("h-1", {
        kind: "held_post",
        code: "quiet_hours",
        until: DateTime.makeUnsafe(Date.UTC(2026, 11, 6, 7)),
      }),
    ],
    chat: [row("c-1", { kind: "turn", code: "skipped_reply", chatId })],
  };
  host.health = [
    {
      kind: "scheduled_runs",
      id: "zoya" as KinWhyHealthEntry["id"],
      code: "allowance",
      used: 20,
      limit: 20,
      resetsAt: DateTime.makeUnsafe(Date.UTC(2026, 11, 6, 0)),
      at: null,
      personId: zoya.personId,
      personName: "Zoya",
      providerId: null,
    },
  ];
  return resetOnDispose();
}

/** Developer mode back off on this device when the test ends. */
const resetOnDispose = (): Disposable => ({
  [Symbol.dispose]: () => {
    appAtomRegistry.set(kinDeveloperOnAtom, false);
    appAtomRegistry.set(kinDeveloperPanelAtom, null);
    appAtomRegistry.set(kinDeveloperMarkerHiddenAtom, false);
    appAtomRegistry.set(kinDeveloperEnvironmentAtom, null);
    window.localStorage.clear();
  },
});

const asked = (read: string) =>
  host.asked.filter((one) => one.read === read).map((one) => one.input);

function HintProbe() {
  return <span>{useKinDeveloperHints(environmentId) ? "hints on" : "hints off"}</span>;
}

// The test page is phone-narrow, where the sections are a select rather than a row of toggles.
async function pickSection(label: string) {
  await userEvent.click(page.getByRole("combobox", { name: "Section" }));
  await userEvent.click(page.getByRole("option", { name: label, exact: true }));
}

describe("the developer panel", () => {
  it("costs nothing while developer mode is off", async () => {
    using _reset = seed();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
        <HintProbe />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("hints off")).toBeVisible();
    expect(screen.container.textContent).toBe("hints off");
    expect(host.asked).toEqual([]);
    expect(host.permissionReads).toBe(0);
  });

  it("counts blocks, keeps claims apart, and turns off", async () => {
    using _reset = seed();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    setKinDeveloperOn(true);
    expect(window.localStorage.getItem("t3code:kin:developer")).toBe("1");
    await userEvent.click(page.getByRole("button", { name: "3 blocks in the last 24 hours" }));

    const blocks = page.getByRole("region", { name: "Blocks" });
    await expect.element(blocks.getByText("Read outside content")).toBeVisible();
    await expect.element(blocks.getByText("tool.later", { exact: true })).toBeVisible();
    await expect.element(page.getByText(/kept seven days and hold no message text/)).toBeVisible();

    await pickSection("This chat");
    const chat = page.getByRole("region", { name: "This chat" });
    await expect.element(chat.getByText("Reply skipped")).toBeVisible();
    await expect.element(chat.getByText("Quiet hours", { exact: true })).toBeVisible();
    await expect.element(chat.getByText(/^Releases at /)).toBeVisible();
    await expect.element(chat.getByText("No set time")).toBeVisible();
    await expect.element(chat.getByText("Not a refusal")).toBeVisible();
    await expect.element(chat.getByText("Launch plan").first()).toBeVisible();
    expect(asked("chat")).toContainEqual({ orgId, chatId });
    expect(asked("recent")).toContainEqual({ orgId, days: 7, chatId });
    expect(window.localStorage.getItem("t3code:kin:developer-section")).toBe("chat");

    await userEvent.click(page.getByRole("button", { name: "Turn off developer mode" }));
    await expect.element(chat).not.toBeInTheDocument();
    expect(window.localStorage.getItem("t3code:kin:developer")).toBeNull();
  });

  it("answers why: turns, messages, notifications, scheduled runs, holds and allowances", async () => {
    using _reset = seed();
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    toggleKinDeveloperPanel();
    const open = async (label: string) => {
      await pickSection(label);
      return page.getByRole("region", { name: label });
    };
    const turns = await open("Turns");
    await expect.element(turns.getByText("Timed out")).toBeVisible();
    await expect.element(turns.getByText(/2 attempts/)).toBeVisible();
    await expect.element(turns.getByText("Agent not reachable")).not.toBeInTheDocument();

    const messages = await open("No turn");
    await expect.element(messages.getByText("Agent not reachable")).toBeVisible();

    const push = await open("Notifications");
    await expect.element(push.getByText("No registered device")).toBeVisible();
    await expect
      .element(push.getByText(/Send refused · Android · Gateway answered 503/))
      .toBeVisible();

    const scheduled = await open("Scheduled");
    await expect.element(scheduled.getByText("Nothing new")).toBeVisible();
    await expect.element(scheduled.getByText("Check-in")).toBeVisible();

    const held = await open("Held");
    await expect.element(held.getByText(/^Held until /)).toBeVisible();

    const allowances = await open("Allowances");
    await expect.element(allowances.getByText("Scheduled runs today")).toBeVisible();
    await expect.element(allowances.getByText("20 of 20")).toBeVisible();
    expect(window.localStorage.getItem("t3code:kin:developer-section")).toBe("allowances");

    toggleKinDeveloperPanel();
    await expect.element(allowances).not.toBeInTheDocument();
    toggleKinDeveloperPanel();
    await expect.element(page.getByRole("region", { name: "Allowances" })).toBeVisible();
  });

  it("reads No turn on its own, and says so honestly when a busy page holds none", async () => {
    using _reset = seed();
    host.why.turns = Array.from({ length: 200 }, (_, index) =>
      row(`t-${index}`, { kind: "turn", code: "no_reply", agentName: "Growth" }),
    );
    host.whyNext.turns = { at: 1, kind: "turn", id: "t-199" };
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    openKinDeveloperPanel({ section: "messages" });
    const messages = page.getByRole("region", { name: "No turn" });
    await expect
      .element(
        messages.getByText(
          "None in the newest 200 records read so far. Show more to look further back.",
        ),
      )
      .toBeVisible();
    await expect.element(messages.getByRole("button", { name: "Show more" })).toBeVisible();
    expect(asked("turns")).toContainEqual({ orgId, noTurn: true });

    await pickSection("Turns");
    const turns = page.getByRole("region", { name: "Turns" });
    await expect.element(turns.getByText(/^Showing the newest 200\./)).toBeVisible();
    expect(asked("turns")).toContainEqual({ orgId });
  });

  it("reads the marker's count every five minutes, only while the tab is visible", async () => {
    using _reset = seed();
    setKinDeveloperOn(true);
    using _timers = fakeTimers();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    await expect
      .element(page.getByRole("button", { name: "3 blocks in the last 24 hours" }))
      .toBeVisible();
    const before = host.topReads;
    await act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(host.topReads).toBe(before + 1);

    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    using _shown = {
      [Symbol.dispose]: () => void Reflect.deleteProperty(document, "visibilityState"),
    };
    document.dispatchEvent(new Event("visibilitychange"));
    await act(() => vi.advanceTimersByTime(15 * 60_000));
    expect(host.topReads).toBe(before + 1);
  });

  it("opens on one reply or one unanswered message from its hint", async () => {
    using _reset = seed();
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
        <KinDeveloperRowHint
          environmentId={environmentId}
          chatId={chatId}
          wakeupId={KinWakeupId.make("w-2")}
          messageId={KinMessageId.make("m-9")}
        />
        <KinDeveloperRowHint
          environmentId={environmentId}
          chatId={chatId}
          wakeupId={null}
          messageId={KinMessageId.make("m-7")}
        />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: "What happened in this reply" }));
    const chat = page.getByRole("region", { name: "This chat" });
    await expect
      .element(chat.getByRole("button", { name: "This reply" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(asked("chat")).toContainEqual({ orgId, chatId, wakeupId: "w-2" });
    expect(asked("recent")).toContainEqual({ orgId, days: 7, wakeupId: "w-2" });
    await userEvent.keyboard("{Escape}");

    await userEvent.click(page.getByRole("button", { name: "Why no reply" }));
    await expect
      .element(page.getByRole("button", { name: "This message" }))
      .toHaveAttribute("aria-pressed", "true");
    expect(asked("chat")).toContainEqual({ orgId, chatId, messageId: "m-7" });
  });

  it("says it is reconnecting instead of passing old rows off as current", async () => {
    using _reset = seed();
    host.connected = false;
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    toggleKinDeveloperPanel();
    await expect
      .element(page.getByText(/^Reconnecting\. Rows below are from before/))
      .toBeVisible();
  });

  it("is invisible to a teammate, even with the switch left on", async () => {
    using _reset = seed(false);
    setKinDeveloperOn(true);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
        <KinDeveloperSetting environmentId={environmentId} />
        <HintProbe />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText("hints off")).toBeVisible();
    expect(screen.container.textContent).toBe("hints off");
    expect(host.asked).toEqual([]);
  });

  it("offers the switch in Settings for the owner level", async () => {
    using _reset = seed();
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperSetting environmentId={environmentId} />
      </AppAtomRegistryProvider>,
    );
    const toggle = page.getByRole("switch", { name: "Developer mode" });
    await expect.element(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await expect.element(toggle).toBeChecked();
    expect(appAtomRegistry.get(kinDeveloperOnAtom)).toBe(true);
  });
});

describe("the developer panel at desktop width", () => {
  it("puts Refresh first and keeps the eight sections in one row", async () => {
    using _reset = seed();
    await page.viewport(1440, 900);
    setKinDeveloperOn(true);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <KinDeveloperHost />
      </AppAtomRegistryProvider>,
    );
    openKinDeveloperPanel({ section: "turns" });
    const tabs = page.getByRole("group", { name: "Section" });
    await expect.element(tabs).toBeVisible();
    const buttons = [...tabs.element().querySelectorAll("button")];
    expect(buttons).toHaveLength(8);
    const tops = new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top)));
    expect(tops.size).toBe(1);
    const refresh = page.getByRole("button", { name: "Refresh" }).element();
    expect(refresh.getBoundingClientRect().right).toBeLessThanOrEqual(
      tabs.element().getBoundingClientRect().left,
    );
  });

  it("describes the switch in at most two lines", async () => {
    using _reset = seed();
    await page.viewport(1440, 900);
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <div className="w-[560px]">
          <KinDeveloperSetting environmentId={environmentId} />
        </div>
      </AppAtomRegistryProvider>,
    );
    const detail = page.getByText(/^On this device only/);
    await expect.element(detail).toBeVisible();
    const element = detail.element() as HTMLElement;
    const lineHeight = parseFloat(getComputedStyle(element).lineHeight);
    expect(element.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight * 2 + 1);
  });
});
