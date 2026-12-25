// oxlint-disable effecttsgo/global-date -- Fixtures build ISO times relative to a fixed clock.
import { AvalonPersonId } from "@t3tools/contracts";
import type {
  AvalonAgentId,
  AvalonPresence,
  AvalonWakeupId,
  AvalonWaitingItem,
} from "@t3tools/contracts";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  AVALON_LABEL_HOLD_MS,
  AVALON_SEND_HOLD_MS,
  applyAvalonPresence,
  createAvalonLabelHold,
  avalonComposerAction,
  avalonComposerStopTargets,
  avalonMayStopAgent,
  avalonStopPending,
  avalonStopsNow,
  AVALON_STOP_PENDING_MAX_MS,
  avalonWorkGerund,
  avalonWorkingLines,
  avalonWorkTrailText,
  avalonWaitingAskHeld,
} from "./avalonLive.ts";

const START = Date.parse("2026-11-26T09:00:00.000Z");
const iso = (ms: number) => new Date(START + ms).toISOString();
const ada = "agent-ada" as AvalonAgentId;
const finance = "agent-finance" as AvalonAgentId;

const presence = (overrides: Partial<AvalonPresence> = {}): AvalonPresence => ({
  agentId: ada,
  wakeupId: "w1" as AvalonWakeupId,
  state: "thinking",
  label: "Thinking",
  startedAt: iso(0),
  since: iso(0),
  ...overrides,
});

const owner = avalonMayStopAgent({
  canInterrupt: true,
  direct: true,
  ownedAgentId: ada,
  retired: false,
  ownerLevel: true,
});
const lines = (entries: ReadonlyArray<AvalonPresence>, mayStop = owner) =>
  avalonWorkingLines(entries, START + 13_000, mayStop).map((row) => [
    row.presence.agentId,
    row.line.text,
    row.stop,
  ]);

describe("avalonWaitingAskHeld", () => {
  const turn = { agentId: ada, wakeupId: "w1" as AvalonWakeupId };
  const ask = { ordinaryTurnAsk: turn } as AvalonWaitingItem;
  const unmarked = {} as AvalonWaitingItem;

  it.each([
    ["same wake-up", ask, [turn], true],
    ["ended", ask, [], false],
    ["moved on", ask, [{ ...turn, wakeupId: "w2" as AvalonWakeupId }], false],
    ["another agent", ask, [{ ...turn, agentId: finance }], false],
    ["unknown presence", ask, undefined, false],
    ["unmarked", unmarked, [turn], false],
  ] as const)("%s", (_name, item, active, held) => {
    expect(avalonWaitingAskHeld(item, active)).toBe(held);
  });
});

describe("avalonWorkingLines", () => {
  it.each([
    ["thinking", presence(), [[ada, "Thinking", "offer"]]],
    [
      "a tool's kind",
      presence({ state: "working", label: "Reading records" }),
      [[ada, "Reading records", "offer"]],
    ],
    [
      "writing a held reply",
      presence({ state: "writing", label: "Writing a reply" }),
      [[ada, "Writing a reply", "offer"]],
    ],
    [
      "catching up once its wake-up is claimed",
      presence({ state: "starting", label: "Catching up" }),
      [[ada, "Catching up", "offer"]],
    ],
    [
      "a queued message, before any wake-up",
      presence({ state: "starting", label: "Catching up", wakeupId: null }),
      [[ada, "Catching up", "none"]],
    ],
    [
      "stalled keeps its urgent Stop",
      presence({ state: "stalled", label: null }),
      [[ada, "No output for 2 min", "urgent"]],
    ],
    [
      "paused, which a Stop cannot end",
      presence({ state: "paused", label: null }),
      [[ada, "Paused", "none"]],
    ],
    ["stopped or ended: the line is gone", null, []],
  ] as const)("%s", (_name, entry, expected) => {
    expect(lines(entry === null ? [] : [entry])).toEqual(expected);
  });

  it("offers Stop for a teammate only on the turn they started", () => {
    const personId = AvalonPersonId.make("invented-member");
    const zoya = avalonMayStopAgent({
      canInterrupt: true,
      direct: true,
      ownedAgentId: null,
      retired: false,
      ownerLevel: false,
      personId,
    });
    const retired = avalonMayStopAgent({
      canInterrupt: true,
      direct: true,
      ownedAgentId: ada,
      retired: true,
      ownerLevel: true,
    });
    expect(lines([presence()], zoya)).toEqual([[ada, "Thinking", "none"]]);
    const own = presence({ startedByPersonId: personId });
    const another = presence({ startedByPersonId: AvalonPersonId.make("invented-peer") });
    expect(lines([own], zoya)).toEqual([[ada, "Thinking", "offer"]]);
    expect(lines([another], zoya)).toEqual([[ada, "Thinking", "none"]]);
    expect(lines([presence()], retired)).toEqual([[ada, "Thinking", "none"]]);
  });

  it("gives each working agent in a group its own line and Stop, in start order", () => {
    const group = avalonMayStopAgent({
      canInterrupt: true,
      direct: false,
      ownedAgentId: null,
      retired: false,
      ownerLevel: true,
    });
    const entries = [
      presence({ agentId: finance, wakeupId: "w2" as AvalonWakeupId, startedAt: iso(4_000) }),
      presence({ state: "working", label: "Making a doc" }),
    ];
    expect(lines(entries, group)).toEqual([
      [ada, "Making a doc", "offer"],
      [finance, "Thinking", "offer"],
    ]);
    const member = avalonMayStopAgent({
      canInterrupt: true,
      direct: false,
      ownedAgentId: null,
      retired: false,
      ownerLevel: false,
    });
    expect(lines(entries, member).map((row) => row[2])).toEqual(["none", "none"]);
  });
});

describe("avalonComposerAction", () => {
  const group = avalonMayStopAgent({
    canInterrupt: true,
    direct: false,
    ownedAgentId: null,
    retired: false,
    ownerLevel: true,
  });
  const member = avalonMayStopAgent({
    canInterrupt: true,
    direct: false,
    ownedAgentId: null,
    retired: false,
    ownerLevel: false,
  });
  const two = [
    presence({ agentId: finance, wakeupId: "w2" as AvalonWakeupId, startedAt: iso(4_000) }),
    presence(),
  ];
  const action = (
    entries: ReadonlyArray<AvalonPresence>,
    mayStop: (agentId: string) => boolean,
    hasContent = false,
    stops: ReadonlyMap<string, "idle" | "stopping" | "failed"> = new Map(),
    sinceSend: number | null = null,
  ) =>
    avalonComposerAction({
      presence: entries,
      mayStop,
      hasContent,
      stops,
      sentAt: sinceSend === null ? null : START,
      now: START + (sinceSend ?? 0),
    });

  it.each([
    ["an empty composer while an agent works", [presence()], owner, false, "stop"],
    ["words or a file in the composer", [presence()], owner, true, "send"],
    ["an agent this person may not stop", two, member, false, "send"],
    ["a queued message, before any wake-up", [presence({ wakeupId: null })], owner, false, "send"],
    ["paused, which a Stop cannot end", [presence({ state: "paused" })], owner, false, "send"],
    ["nothing working", [], owner, false, "send"],
  ] as const)("%s", (_name, entries, mayStop, hasContent, kind) => {
    expect(action(entries, mayStop, hasContent).kind).toBe(kind);
  });

  // A double click or tap on Send must not stop the run it just started, nor one already going.
  it.each([
    [0, "send"],
    [AVALON_SEND_HOLD_MS - 1, "send"],
    [AVALON_SEND_HOLD_MS, "stop"],
  ] as const)("%i ms after this person's own send: %s", (sinceSend, kind) => {
    expect(action([presence()], owner, false, new Map(), sinceSend).kind).toBe(kind);
    expect(action(two, group, false, new Map(), sinceSend).kind).toBe(kind);
  });

  it("names each agent it can stop, in start order, and holds while every one is stopping", () => {
    expect(action(two, group)).toEqual({
      kind: "stop",
      targets: [
        { agentId: ada, wakeupId: "w1" },
        { agentId: finance, wakeupId: "w2" },
      ],
      stopping: false,
      several: true,
    });
    // One already stopping: the other is still asked for by name, never stopped by a bare tap.
    expect(action(two, group, false, new Map([["w1", "stopping"]]))).toMatchObject({
      targets: [{ agentId: finance }],
      stopping: false,
      several: true,
    });
    expect(action([presence()], group)).toMatchObject({ several: false });
    expect(
      action(
        two,
        group,
        false,
        new Map([
          ["w1", "stopping"],
          ["w2", "stopping"],
        ]),
      ),
    ).toEqual({ kind: "stop", targets: [], stopping: true, several: true });
    expect(action(two, group, false, new Map([["w1", "failed"]]))).toMatchObject({
      targets: [{ agentId: ada }, { agentId: finance }],
    });
  });
});

// As on a T3 thread: a Stop the run never answers reads "Stopping…" for 10 s, then is usable again.
describe("a Stop that never lands", () => {
  const pressed = START;
  const stopping = new Map([["w1", "stopping" as const]]);
  const pressedAt = new Map([["w1", pressed]]);
  const composer = (entries: ReadonlyArray<AvalonPresence>, sincePress: number) =>
    avalonComposerAction({
      presence: entries,
      mayStop: owner,
      hasContent: false,
      stops: avalonStopsNow(stopping, pressedAt, pressed + sincePress).stops,
      sentAt: null,
      now: pressed + sincePress,
    });

  it("is the same limit as T3's composer", () => {
    expect(AVALON_STOP_PENDING_MAX_MS).toBe(10_000);
  });

  it.each([
    [0, true],
    [9_999, true],
    [10_000, false],
    [60_000, false],
  ] as const)("%i ms after the press, pending: %s", (sincePress, pending) => {
    expect(avalonStopPending(pressed, pressed + sincePress)).toBe(pending);
    expect(composer([presence()], sincePress)).toEqual({
      kind: "stop",
      targets: pending ? [] : [{ agentId: ada, wakeupId: "w1" }],
      stopping: pending,
      several: false,
    });
  });

  it("is Send once the run has cleared, before or after the limit", () => {
    expect(composer([], 5_000)).toEqual({ kind: "send" });
    expect(composer([], 10_000)).toEqual({ kind: "send" });
  });

  it("names when the next pending Stop runs out, and keeps other states", () => {
    const stops = new Map([
      ["w1", "stopping" as const],
      ["w2", "stopping" as const],
      ["w3", "failed" as const],
    ]);
    const at = new Map([
      ["w1", pressed],
      ["w2", pressed + 4_000],
    ]);
    expect(avalonStopsNow(stops, at, pressed + 1_000)).toEqual({ stops, ends: pressed + 10_000 });
    expect(avalonStopsNow(stops, at, pressed + 10_000)).toEqual({
      stops: new Map([
        ["w1", "idle"],
        ["w2", "stopping"],
        ["w3", "failed"],
      ]),
      ends: pressed + 14_000,
    });
    expect(avalonStopsNow(stops, at, pressed + 14_000).ends).toBeNull();
  });
});

describe("avalonWorkingLines label hold", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const group = avalonMayStopAgent({
    canInterrupt: true,
    direct: false,
    ownedAgentId: null,
    retired: false,
    ownerLevel: true,
  });

  const heldTexts = (
    entries: ReadonlyArray<AvalonPresence>,
    hold: ReturnType<typeof createAvalonLabelHold>,
    mayStop = owner,
  ) =>
    avalonWorkingLines(entries, START + 13_000, mayStop, hold.snapshot()).map((row) => [
      row.presence.agentId,
      row.line.text,
      row.stop,
    ]);

  it("holds a non-Thinking label for 1.5 s before a following Thinking replaces it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const hold = createAvalonLabelHold();
    const expired = vi.fn();
    hold.subscribe(expired);

    const reading = [presence({ state: "working", label: "Reading records", since: iso(0) })];
    hold.sync(reading);
    expect(heldTexts(reading, hold)).toEqual([[ada, "Reading records", "offer"]]);

    vi.advanceTimersByTime(200);
    const thinking = [presence({ state: "thinking", label: "Thinking", since: iso(200) })];
    hold.sync(thinking);
    expect(heldTexts(thinking, hold)).toEqual([[ada, "Reading records", "offer"]]);

    vi.advanceTimersByTime(AVALON_LABEL_HOLD_MS - 201);
    expect(heldTexts(thinking, hold)).toEqual([[ada, "Reading records", "offer"]]);
    expect(expired).toHaveBeenCalledTimes(0);

    vi.advanceTimersByTime(1);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(heldTexts(thinking, hold)).toEqual([[ada, "Thinking", "offer"]]);
    hold.dispose();
  });

  it("catches a fast tool-to-Thinking burst via applyAvalonPresence before sync runs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const hold = createAvalonLabelHold();
    const expired = vi.fn();
    hold.subscribe(expired);

    let live = applyAvalonPresence([], {
      _tag: "presence",
      agentId: ada,
      presence: presence({ state: "working", label: "Reading records", since: iso(0) }),
    });
    vi.advanceTimersByTime(10);
    live = applyAvalonPresence(live, {
      _tag: "presence",
      agentId: ada,
      presence: presence({ state: "thinking", label: "Thinking", since: iso(10) }),
    });

    // Even before hold.sync runs, the carried hold keeps the tool label visible.
    expect(heldTexts(live, hold)).toEqual([[ada, "Reading records", "offer"]]);
    hold.sync(live);
    vi.advanceTimersByTime(AVALON_LABEL_HOLD_MS - 11);
    expect(heldTexts(live, hold)).toEqual([[ada, "Reading records", "offer"]]);
    vi.advanceTimersByTime(1);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(heldTexts(live, hold)).toEqual([[ada, "Thinking", "offer"]]);
    hold.dispose();
  });

  it("replaces a held label immediately on a new non-Thinking label and clears immediately on end", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const hold = createAvalonLabelHold();
    const expired = vi.fn();
    hold.subscribe(expired);

    const reading = [presence({ state: "working", label: "Reading records", since: iso(0) })];
    hold.sync(reading);
    vi.advanceTimersByTime(200);
    const thinking = [presence({ state: "thinking", label: "Thinking", since: iso(200) })];
    hold.sync(thinking);
    expect(heldTexts(thinking, hold)).toEqual([[ada, "Reading records", "offer"]]);

    // A new non-Thinking label replaces at once and cancels the earlier timer.
    vi.advanceTimersByTime(300);
    const doc = [presence({ state: "working", label: "Making a doc", since: iso(500) })];
    expect(heldTexts(doc, hold)).toEqual([[ada, "Making a doc", "offer"]]);
    hold.sync(doc);
    vi.advanceTimersByTime(1_000);
    expect(expired).toHaveBeenCalledTimes(0);

    // Run ends or is stopped: clears at once, no pending timer fires later.
    expect(heldTexts([], hold)).toEqual([]);
    hold.sync([]);
    vi.advanceTimersByTime(AVALON_LABEL_HOLD_MS * 2);
    expect(expired).toHaveBeenCalledTimes(0);
    hold.dispose();
  });

  it("does not notify when a tool stays active past 1.5 s, and keeps lines independent per agent", () => {
    vi.useFakeTimers();
    vi.setSystemTime(START);
    const hold = createAvalonLabelHold();
    const expired = vi.fn();
    hold.subscribe(expired);

    const longTool = [presence({ state: "working", label: "Reading a web page", since: iso(0) })];
    hold.sync(longTool);
    vi.advanceTimersByTime(AVALON_LABEL_HOLD_MS + 500);
    expect(expired).toHaveBeenCalledTimes(0);
    const afterLong = [presence({ state: "thinking", label: "Thinking", since: iso(2_000) })];
    hold.sync(afterLong);
    expect(heldTexts(afterLong, hold)).toEqual([[ada, "Thinking", "offer"]]);

    // Independent per-agent holds in a group; new wakeupId never inherits an older run's hold.
    const t0 = 3_000;
    vi.setSystemTime(START + t0);
    const both = [
      presence({
        agentId: ada,
        wakeupId: "w2" as AvalonWakeupId,
        state: "working",
        label: "Reading records",
        startedAt: iso(t0),
        since: iso(t0),
      }),
      presence({
        agentId: finance,
        wakeupId: "w3" as AvalonWakeupId,
        state: "working",
        label: "Checking the money",
        startedAt: iso(t0 + 100),
        since: iso(t0 + 100),
      }),
    ];
    hold.sync(both);
    vi.advanceTimersByTime(400);
    const bothThinking = [
      presence({
        agentId: ada,
        wakeupId: "w2" as AvalonWakeupId,
        state: "thinking",
        label: "Thinking",
        startedAt: iso(t0),
        since: iso(t0 + 400),
      }),
      presence({
        agentId: finance,
        wakeupId: "w4" as AvalonWakeupId,
        state: "thinking",
        label: "Thinking",
        startedAt: iso(t0 + 400),
        since: iso(t0 + 400),
      }),
    ];
    hold.sync(bothThinking);
    expect(heldTexts(bothThinking, hold, group)).toEqual([
      [ada, "Reading records", "offer"],
      [finance, "Thinking", "offer"],
    ]);
    vi.advanceTimersByTime(AVALON_LABEL_HOLD_MS);
    expect(expired).toHaveBeenCalledTimes(1);
    expect(heldTexts(bothThinking, hold, group)).toEqual([
      [ada, "Thinking", "offer"],
      [finance, "Thinking", "offer"],
    ]);
    hold.dispose();
  });
});

describe("avalonComposerStopTargets", () => {
  const two = [
    presence({ agentId: finance, wakeupId: "w2" as AvalonWakeupId, startedAt: iso(5) }),
    presence(),
  ];
  const anyone = () => true;

  it("keeps Stop in reach while the box has words, where the old swap shows Send", () => {
    const input = { presence: two, mayStop: anyone, stops: new Map(), sentAt: null, now: START };
    expect(avalonComposerAction({ ...input, hasContent: true })).toEqual({ kind: "send" });
    expect(avalonComposerStopTargets(input)).toEqual({
      targets: [
        { agentId: ada, wakeupId: "w1" },
        { agentId: finance, wakeupId: "w2" },
      ],
      stopping: false,
      several: true,
    });
  });

  it("says stopping once every run is stopping, and nothing where none may be stopped", () => {
    const stops = new Map([["w1", "stopping" as const]]);
    expect(avalonComposerStopTargets({ presence: [presence()], mayStop: anyone, stops })).toEqual({
      targets: [],
      stopping: true,
      several: false,
    });
    expect(
      avalonComposerStopTargets({ presence: two, mayStop: () => false, stops: new Map() }),
    ).toBeNull();
  });
});

describe("avalonWorkGerund", () => {
  it.each([
    ["check_email", "Checking email…"],
    ["Update tasks", "Updating tasks…"],
    ["mcp__avalon__run_report", "Running report…"],
    ["avalon_create_task", "Creating task…"],
    ["Reading bills", "Reading bills…"],
    ["Making a doc.", "Making a doc…"],
    ["Can you look at this", "Can you look at this…"],
    ["", "Working…"],
  ])("%j reads %j", (label, text) => {
    expect(avalonWorkGerund(label)).toBe(text);
  });
});

describe("avalonWorkTrailText", () => {
  it("puts a working label in -ing words and leaves held and stalled lines as they read", () => {
    expect(avalonWorkTrailText(presence({ state: "working", label: "search_mail" }), START)).toBe(
      "Searching mail…",
    );
    expect(avalonWorkTrailText(presence({ state: "thinking", label: null }), START)).toBe(
      "Thinking…",
    );
    expect(avalonWorkTrailText(presence({ state: "paused", label: "Hold" }), START)).toBe("Hold");
    const label = "1 of 4 helpers done · 1 failed · 1 waiting · 1 running";
    const now = START + 5 * 60_000;
    expect(avalonWorkTrailText(presence({ state: "working", label }), now)).toBe(`${label}…`);
    expect(avalonWorkTrailText(presence({ state: "stalled", since: iso(0), label }), now)).toBe(
      "No output for 5 min",
    );
  });
});
