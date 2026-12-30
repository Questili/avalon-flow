// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import type {
  AvalonAgentId,
  AvalonChatId,
  AvalonChatWorkingResult,
  AvalonMessage,
  AvalonPresence,
  AvalonWakeupId,
  AvalonWidget,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonWorkTrail } from "./react/useAvalonChatWorkTrail.ts";
import { avalonChatWorkingItems, avalonWorkingRereadKey } from "./avalonChatWorking.ts";

const START = Date.parse("2026-11-08T09:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();
const lead = "agent-lead" as AvalonAgentId;
const finance = "agent-finance" as AvalonAgentId;
const agentNames = new Map([
  [lead, "Chief of staff"],
  [finance, "Finance"],
]);

const presence = (overrides: Partial<AvalonPresence> = {}): AvalonPresence => ({
  agentId: lead,
  wakeupId: "w1" as AvalonWakeupId,
  state: "working",
  label: "Reading memory",
  startedAt: iso(0),
  since: iso(0),
  ...overrides,
});
const task = (id: string, status: string, closedAt: string | null = null) =>
  ({
    widgetId: id,
    messageId: `m-${id}`,
    type: "task",
    closedAt,
    state: {
      taskId: id,
      environmentId: "env",
      threadId: null,
      remoteEnvironmentId: null,
      title: "Draft the Ambermill invoice",
      model: "a-model",
      status,
      pullRequests: [],
      lastError: null,
      updatedAt: iso(0),
    },
  }) as unknown as AvalonWidget;
const handoff = (
  overrides: Partial<AvalonChatWorkingResult["handoffs"][number]> = {},
): AvalonChatWorkingResult["handoffs"][number] => ({
  agentId: finance,
  chatId: "chat-finance" as AvalonChatId,
  wakeupId: "w2" as AvalonWakeupId,
  state: "running",
  asked: "Chase the unpaid invoice",
  since: iso(5_000),
  ...overrides,
});

const items = (input: {
  presence?: ReadonlyArray<AvalonPresence>;
  widgets?: ReadonlyArray<AvalonWidget>;
  handoffs?: AvalonChatWorkingResult["handoffs"];
  messages?: ReadonlyArray<AvalonMessage>;
  workingChats?: ReadonlyArray<string>;
}) =>
  avalonChatWorkingItems({
    presence: input.presence ?? [],
    widgets: input.widgets ?? [],
    messages: input.messages ?? [],
    handoffs: input.handoffs ?? [],
    workingChats: input.workingChats ?? ["chat-finance"],
    agentNames,
    now: START + 180_000,
  });

describe("avalonChatWorkingItems", () => {
  it("counts live turns, hand-offs and open workers, nothing else", () => {
    expect(items({})).toEqual([]);
    expect(
      items({
        presence: [presence({ state: "seen" })],
        widgets: [
          task("a", "done"),
          task("b", "working", iso(1)),
          task("c", "failed"),
          task("d", "cancelled"),
          task("e", "blocked", iso(1)),
        ],
      }),
    ).toEqual([]);
    const all = items({
      presence: [presence()],
      handoffs: [handoff()],
      widgets: [task("a", "working")],
      messages: [{ messageId: "m-a", createdAt: iso(2_000) } as AvalonMessage],
    });
    expect(all.map((item) => [item.kind, item.name, item.doing, item.since])).toEqual([
      ["agent", "Chief of staff", "Reading memory", iso(0)],
      ["handoff", "Finance", "Chase the unpaid invoice", iso(5_000)],
      ["worker", "Worker", "Draft the Ambermill invoice", iso(2_000)],
    ]);
    expect(all.map((item) => item.open)).toEqual([
      { kind: "end" },
      { kind: "chat", chatId: "chat-finance" },
      { kind: "message", messageId: "m-a" },
    ]);
    // The chat list hears a turn end before a read of the hand-offs does: its word wins.
    expect(items({ handoffs: [handoff()], workingChats: [] })).toEqual([]);
    expect(
      items({
        handoffs: [handoff({ state: "queued", wakeupId: null }), handoff({ chatId: null })],
        workingChats: [],
      }).map((item) => item.state),
    ).toEqual(["Waiting to start", "Working"]);
  });

  it("leads with moving workers and keeps held workers in order without running their timers", () => {
    const widgets = ["waiting", "working", "needs_decision", "blocked"].map((state) =>
      task(state, state),
    );
    const trail = avalonWorkTrail({
      presence: [],
      widgets,
      messages: widgets.map(
        (widget, i) => ({ messageId: widget.messageId, createdAt: iso(i * 1000) }) as AvalonMessage,
      ),
      handoffs: [],
      workingChats: [],
      agentNames,
      mayStop: () => true,
      stops: new Map(),
      now: START + 10_000,
    });
    expect(trail.steps.map((step) => [step.text, step.held, step.stop])).toEqual([
      ["Working…", false, null],
      ["Waiting", true, null],
      ["Needs your decision", true, null],
      ["Blocked", true, null],
    ]);
    expect(trail.startedAt).toBe(iso(1_000));
  });

  it("marks held turns: paused, waiting for budget, silent, or a hand-off not started", () => {
    const held = items({
      presence: [presence({ state: "stalled", since: iso(0) })],
      handoffs: [handoff({ state: "queued", wakeupId: null, chatId: null })],
    });
    expect(held.map((item) => [item.state, item.held, item.open])).toEqual([
      ["No output for 3 min", true, { kind: "end" }],
      ["Waiting to start", true, null],
    ]);
    expect(items({ presence: [presence({ state: "deferred" })] })[0]?.state).toBe(
      "Waiting for budget",
    );
  });
});

describe("avalonWorkingRereadKey", () => {
  it("moves when a turn here starts or ends, or another chat starts or stops working", () => {
    const base = avalonWorkingRereadKey({ presence: [presence()], workingChats: ["b", "a"] });
    expect(avalonWorkingRereadKey({ presence: [presence()], workingChats: ["a", "b"] })).toBe(base);
    expect(avalonWorkingRereadKey({ presence: [], workingChats: ["a", "b"] })).not.toBe(base);
    expect(avalonWorkingRereadKey({ presence: [presence()], workingChats: ["a"] })).not.toBe(base);
  });
});
