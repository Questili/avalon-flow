// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import type {
  AvalonAgentId,
  AvalonChatWorkingResult,
  AvalonMessage,
  AvalonPresence,
  AvalonWakeupId,
  AvalonWidget,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonWorkTrail, avalonWorkTrailElapsed } from "./useAvalonChatWorkTrail.ts";

const START = Date.parse("2026-11-26T09:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();
const ada = "agent-ada" as AvalonAgentId;
const finance = "agent-finance" as AvalonAgentId;

const presence = (overrides: Partial<AvalonPresence> = {}): AvalonPresence => ({
  agentId: ada,
  wakeupId: "w1" as AvalonWakeupId,
  state: "working",
  label: "check_email",
  startedAt: iso(0),
  since: iso(0),
  ...overrides,
});

const handoff = (
  overrides: Partial<AvalonChatWorkingResult["handoffs"][number]> = {},
): AvalonChatWorkingResult["handoffs"][number] => ({
  agentId: finance,
  chatId: null,
  wakeupId: null,
  state: "queued",
  asked: "Reconcile the November invoices",
  since: iso(-30_000),
  ...overrides,
});

const base = {
  widgets: [] as ReadonlyArray<AvalonWidget>,
  messages: [] as ReadonlyArray<AvalonMessage>,
  handoffs: [] as AvalonChatWorkingResult["handoffs"],
  workingChats: [] as ReadonlyArray<string>,
  agentNames: new Map([
    [ada, "Ada"],
    [finance, "Finance"],
  ]),
  mayStop: () => true,
  stops: new Map(),
  now: START + 125_000,
};

describe("avalonWorkTrail", () => {
  it("says what each agent is doing in -ing words, with one timer and what Stop can end", () => {
    const trail = avalonWorkTrail({
      ...base,
      presence: [presence()],
      handoffs: [handoff(), handoff({ state: "running", wakeupId: "w9" as AvalonWakeupId })],
    });
    expect(trail.steps.map((step) => [step.name, step.text, step.detail, step.stop])).toEqual([
      ["Ada", "Checking email…", null, "idle"],
      ["Finance", "Waiting to start", "Reconcile the November invoices", null],
      ["Finance", "Working…", "Reconcile the November invoices", null],
    ]);
    // The queued hand-off isn't moving yet, so the running one's start sets the timer.
    expect([trail.startedAt, avalonWorkTrailElapsed(trail.elapsedMs!)]).toEqual([
      iso(-30_000),
      "2:35",
    ]);
    expect(trail.stoppable).toEqual({
      targets: [{ agentId: ada, wakeupId: "w1" }],
      stopping: false,
      several: false,
    });
  });

  it("lets the turn's own progress update speak over its tool label", () => {
    const update = {
      messageId: "m1",
      progress: true,
      sourceWakeupId: "w1",
      status: "posted",
      body: "Read 12 of 40 bills so far.",
    } as AvalonMessage;
    const trail = avalonWorkTrail({ ...base, presence: [presence()], messages: [update] });
    expect(trail.steps[0]?.text).toBe("Read 12 of 40 bills so far.");
  });

  it("offers no Stop to someone who may not stop the run, and is empty when nothing works", () => {
    const trail = avalonWorkTrail({ ...base, presence: [presence()], mayStop: () => false });
    expect([trail.steps[0]?.stop, trail.stoppable]).toEqual([null, null]);
    expect(avalonWorkTrail({ ...base, presence: [] })).toEqual({
      steps: [],
      startedAt: null,
      elapsedMs: null,
      stoppable: null,
    });
  });
});
