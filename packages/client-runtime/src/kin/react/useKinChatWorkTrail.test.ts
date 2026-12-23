// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import type {
  KinAgentId,
  KinChatWorkingResult,
  KinMessage,
  KinPresence,
  KinWakeupId,
  KinWidget,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinWorkTrail, kinWorkTrailElapsed } from "./useKinChatWorkTrail.ts";

const START = Date.parse("2026-11-26T09:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();
const ada = "agent-ada" as KinAgentId;
const finance = "agent-finance" as KinAgentId;

const presence = (overrides: Partial<KinPresence> = {}): KinPresence => ({
  agentId: ada,
  wakeupId: "w1" as KinWakeupId,
  state: "working",
  label: "check_email",
  startedAt: iso(0),
  since: iso(0),
  ...overrides,
});

const handoff = (
  overrides: Partial<KinChatWorkingResult["handoffs"][number]> = {},
): KinChatWorkingResult["handoffs"][number] => ({
  agentId: finance,
  chatId: null,
  wakeupId: null,
  state: "queued",
  asked: "Reconcile the November invoices",
  since: iso(-30_000),
  ...overrides,
});

const base = {
  widgets: [] as ReadonlyArray<KinWidget>,
  messages: [] as ReadonlyArray<KinMessage>,
  handoffs: [] as KinChatWorkingResult["handoffs"],
  workingChats: [] as ReadonlyArray<string>,
  agentNames: new Map([
    [ada, "Ada"],
    [finance, "Finance"],
  ]),
  mayStop: () => true,
  stops: new Map(),
  now: START + 125_000,
};

describe("kinWorkTrail", () => {
  it("says what each agent is doing in -ing words, with one timer and what Stop can end", () => {
    const trail = kinWorkTrail({
      ...base,
      presence: [presence()],
      handoffs: [handoff(), handoff({ state: "running", wakeupId: "w9" as KinWakeupId })],
    });
    expect(trail.steps.map((step) => [step.name, step.text, step.detail, step.stop])).toEqual([
      ["Ada", "Checking email…", null, "idle"],
      ["Finance", "Waiting to start", "Reconcile the November invoices", null],
      ["Finance", "Working…", "Reconcile the November invoices", null],
    ]);
    // The queued hand-off isn't moving yet, so the running one's start sets the timer.
    expect([trail.startedAt, kinWorkTrailElapsed(trail.elapsedMs!)]).toEqual([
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
    } as KinMessage;
    const trail = kinWorkTrail({ ...base, presence: [presence()], messages: [update] });
    expect(trail.steps[0]?.text).toBe("Read 12 of 40 bills so far.");
    // One agent on its tool label is what the line under the feed says already.
    const plain = kinWorkTrail({ ...base, presence: [presence()] });
    expect([trail.saysMore, plain.saysMore]).toEqual([true, false]);
  });

  it("offers no Stop to someone who may not stop the run, and is empty when nothing works", () => {
    const trail = kinWorkTrail({ ...base, presence: [presence()], mayStop: () => false });
    expect([trail.steps[0]?.stop, trail.stoppable]).toEqual([null, null]);
    expect(kinWorkTrail({ ...base, presence: [] })).toEqual({
      saysMore: false,
      steps: [],
      startedAt: null,
      elapsedMs: null,
      stoppable: null,
    });
  });
});
