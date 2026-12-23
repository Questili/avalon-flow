import { STORED_ID } from "@t3tools/contracts";
import type { AvalonMessage, AvalonPresence } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_WAITING_EMPTY,
  AVALON_WAITING_LANDING_GRACE_MS,
  AVALON_WAITING_NEXT_RUN_MS,
  avalonWaitingAdd,
  avalonWaitingAway,
  avalonWaitingChatView,
  avalonWaitingCount,
  avalonWaitingEdit,
  avalonWaitingListView,
  avalonWaitingMove,
  avalonWaitingQueue,
  avalonWaitingRows,
  avalonWaitingSendFailed,
  avalonWaitingStep,
  avalonWaitingStopped,
  type AvalonHeldReason,
  type AvalonWaitingState,
} from "./avalonWaiting.ts";

const T = (second: number) => `2026-12-01T09:00:${String(second).padStart(2, "0")}.000Z`;
const line = (wakeupId: string | null, startedAt: number, agentId = "agent-finn") =>
  ({
    agentId,
    wakeupId,
    state: "working",
    label: null,
    startedAt: T(startedAt),
    since: T(startedAt),
  }) as AvalonPresence;
const reply = (second: number, agentId = "agent-finn") =>
  ({
    messageId: `m-${second}`,
    status: "posted",
    author: { _tag: "agent", agentId },
    createdAt: T(second),
  }) as unknown as AvalonMessage;
const mine = (second: number) =>
  ({
    messageId: `p-${second}`,
    status: "posted",
    author: { _tag: "person", personId: "person-1" },
    createdAt: T(second),
  }) as unknown as AvalonMessage;
const notice = (id: string, second: number) =>
  ({
    messageId: id,
    status: "posted",
    author: { _tag: "system" },
    createdAt: T(second),
  }) as unknown as AvalonMessage;

interface Seen {
  readonly session?: string;
  readonly live?: boolean;
  readonly now?: number;
  /** On screen: the open chat's working lines and feed. */
  readonly presence?: ReadonlyArray<AvalonPresence>;
  readonly messages?: ReadonlyArray<AvalonMessage>;
}

/** The open chat. */
const view = (over: Seen = {}) =>
  avalonWaitingChatView({
    session: over.session ?? "s-1",
    live: over.live ?? true,
    agentId: "agent-finn",
    presence: over.presence ?? [line("w-1", 10)],
    messages: over.messages ?? [],
    now: over.now ?? 20_000,
  });

/**
 * The same chat off screen: its Chats list row names the wake-ups going (`presence` gives them),
 * and `messages` are the newest messages the row showed, the last of which it shows now.
 */
const listed = (over: Seen & { readonly working?: boolean } = {}) => {
  const presence = over.presence ?? [line("w-1", 10)];
  const messages = over.messages ?? [];
  const active = presence.flatMap((one) =>
    one.wakeupId === null ? [] : [{ agentId: one.agentId, wakeupId: one.wakeupId }],
  );
  return avalonWaitingListView({
    session: over.session ?? "s-1",
    live: over.live ?? true,
    agentId: "agent-finn",
    summary: {
      working: over.working ?? presence.length > 0,
      ...(active.length === 0 ? {} : { activeWakeups: active }),
      lastMessage: messages.at(-1) ?? null,
    } as never,
    seen: messages,
    now: over.now ?? 20_000,
  });
};

/** Two messages set to wait behind w-1 in this session. */
const twoWaiting = (): AvalonWaitingState => {
  const first = avalonWaitingAdd(AVALON_WAITING_EMPTY, view(), {
    id: "a",
    body: "first",
    createdAt: T(12),
  })!;
  return avalonWaitingAdd(first, view(), { id: "b", body: "second\nmore", createdAt: T(13) })!;
};

const heldAs = (state: AvalonWaitingState) => state.items.map((item) => item.held);

describe("avalonWaitingAdd", () => {
  it("waits only behind a run that is going; with none, Send sends", () => {
    expect(
      avalonWaitingAdd(AVALON_WAITING_EMPTY, view({ presence: [] }), {
        id: "a",
        body: "x",
        createdAt: T(1),
      }),
    ).toBeNull();
    // Offline, the line may be stale: nothing to wait behind.
    expect(
      avalonWaitingAdd(AVALON_WAITING_EMPTY, view({ live: false }), {
        id: "a",
        body: "x",
        createdAt: T(1),
      }),
    ).toBeNull();
    // Another agent's run is not this chat's agent's.
    expect(
      avalonWaitingAdd(AVALON_WAITING_EMPTY, view({ presence: [line("w-9", 10, "agent-ada")] }), {
        id: "a",
        body: "x",
        createdAt: T(1),
      }),
    ).toBeNull();
    expect(twoWaiting().watch).toEqual({
      kind: "run",
      turn: { agentId: "agent-finn", wakeupId: "w-1", startedAt: T(10) },
      endedAt: null,
    });
  });
});

describe("avalonWaitingStep: how the run ends", () => {
  const ended = { presence: [] as ReadonlyArray<AvalonPresence> };
  const afterGrace = 20_000 + AVALON_WAITING_LANDING_GRACE_MS;
  // Each ending, then what it holds on screen and what it holds off screen (list row only).
  const endings: ReadonlyArray<
    readonly [
      string,
      Seen & { working?: boolean },
      ReadonlyArray<Seen>,
      AvalonHeldReason,
      AvalonHeldReason,
    ]
  > = [
    [
      "the host stopped it",
      { messages: [notice(`${STORED_ID.stopped}w-1`, 15)] },
      [],
      "stopped",
      "stopped",
    ],
    [
      "it failed",
      { ...ended, messages: [notice(`${STORED_ID.failed}w-1`, 15)] },
      [],
      "unfinished",
      "unfinished",
    ],
    [
      "it timed out",
      { ...ended, messages: [notice(`${STORED_ID.noReply}w-1`, 15)] },
      [],
      "unfinished",
      "unfinished",
    ],
    [
      "it stopped partway",
      { ...ended, messages: [notice(`${STORED_ID.partway}:w-1`, 15)] },
      [],
      "unfinished",
      "unfinished",
    ],
    // Off screen the row shows one message at a time: a reply hidden behind a later one can't be ruled out.
    ["it ended with no reply", ended, [{ ...ended, now: afterGrace }], "noReply", "offscreen"],
    [
      "only a progress update came",
      { ...ended, messages: [{ ...reply(15), progress: true } as AvalonMessage] },
      [
        {
          ...ended,
          messages: [{ ...reply(15), progress: true } as AvalonMessage],
          now: afterGrace,
        },
      ],
      "noReply",
      "offscreen",
    ],
    ["the connection dropped", { live: false, presence: [] }, [], "offline", "offline"],
    ["the app was closed or reloaded", { session: "s-2" }, [], "closed", "closed"],
  ];
  const run = (
    make: (seen: Seen & { working?: boolean }) => ReturnType<typeof view>,
    first: Seen & { working?: boolean },
    later: ReadonlyArray<Seen>,
  ) => {
    let state = twoWaiting();
    let step = avalonWaitingStep(state, make(first));
    for (const next of later) {
      expect(step.send).toBeNull();
      state = step.state;
      step = avalonWaitingStep(state, make({ ...first, ...next }));
    }
    return step;
  };
  it.each(endings)(
    "%s: every one is held, on screen and off",
    (_name, first, later, onScreen, offScreen) => {
      for (const [make, reason] of [
        [view, onScreen],
        [listed, offScreen],
      ] as const) {
        const step = run(make, first, later);
        expect(step.send).toBeNull();
        const rows = avalonWaitingRows(step.state.items, first.session ?? "s-1");
        expect(rows.map((row) => row.waiting)).toEqual([false, false]);
        if (reason === "closed") expect(heldAs(step.state)).toEqual([null, null]);
        else expect(heldAs(step.state)).toEqual([reason, reason]);
        expect(rows[0]!.status).not.toBe("Waiting");
      }
    },
  );

  it("off screen, a row that says the agent works without naming the run can't be told", () => {
    const step = avalonWaitingStep(twoWaiting(), listed({ presence: [], working: true }));
    expect(heldAs(step.state)).toEqual(["offscreen", "offscreen"]);
    expect(avalonWaitingRows(step.state.items, "s-1")[0]!.status).toBe("Open the chat to send");
  });

  it("leaving the chat holds nothing: the list row watches the same run on", () => {
    const off = avalonWaitingStep(twoWaiting(), listed());
    expect(heldAs(off.state)).toEqual([null, null]);
    expect(off.state.watch).toMatchObject({
      kind: "run",
      turn: { wakeupId: "w-1", startedAt: T(10) },
    });
    // It ends off screen with the agent's reply as the row's newest message: the first goes.
    const landed = avalonWaitingStep(off.state, listed({ presence: [], messages: [reply(15)] }));
    expect(landed.send?.id).toBe("a");
    // The run the sent one starts shows on the row, the sent message newest: it began no earlier.
    const bound = avalonWaitingStep(
      landed.state,
      listed({ presence: [line("w-2", 21)], messages: [reply(15), mine(16)] }),
    );
    expect(bound.state.watch).toMatchObject({
      kind: "run",
      turn: { wakeupId: "w-2", startedAt: T(16) },
    });
    // The first run's reply is older than that start: it isn't this run's.
    const old = avalonWaitingStep(
      bound.state,
      listed({ presence: [], messages: [reply(15), mine(16)] }),
    );
    expect(old.send).toBeNull();
    const second = avalonWaitingStep(
      bound.state,
      listed({ presence: [], messages: [reply(15), mine(16), reply(25)] }),
    );
    expect(second.send?.id).toBe("b");
  });
});

describe("avalonWaitingAway: the phone was away 30 s or more", () => {
  it("holds every waiting message at once, whatever the chat shows then or later", () => {
    const away = avalonWaitingAway(twoWaiting(), "s-1");
    expect(heldAs(away)).toEqual(["away", "away"]);
    for (const make of [view, listed])
      for (const shown of [make(), make({ presence: [], messages: [reply(15)] })])
        expect(avalonWaitingStep(away, shown).send).toBeNull();
  });

  it("leaves another session's messages and ones already held as they were", () => {
    const mixed: AvalonWaitingState = {
      ...twoWaiting(),
      items: [
        { ...twoWaiting().items[0]!, held: "stopped" },
        { ...twoWaiting().items[1]!, session: "s-2" },
      ],
    };
    expect(heldAs(avalonWaitingAway(mixed, "s-1"))).toEqual(["stopped", null]);
  });
});

describe("avalonWaitingStep: on screen", () => {
  it("keeps waiting while the run goes on, and through a queued line becoming its run", () => {
    const queued = avalonWaitingAdd(AVALON_WAITING_EMPTY, view({ presence: [line(null, 5)] }), {
      id: "a",
      body: "x",
      createdAt: T(6),
    })!;
    const started = avalonWaitingStep(queued, view({ presence: [line("w-1", 10)] }));
    expect(started.state.watch).toMatchObject({ kind: "run", turn: { wakeupId: "w-1" } });
    expect(avalonWaitingStep(started.state, view()).state).toBe(started.state);
  });

  it("a normal end sends the first, in order, and the next waits behind the run it starts", () => {
    const landed = view({ presence: [], messages: [reply(15)] });
    const first = avalonWaitingStep(twoWaiting(), landed);
    expect(first.send?.body).toBe("first");
    expect(first.state.items.map((item) => item.id)).toEqual(["b"]);
    expect(first.state.watch).toMatchObject({ kind: "next" });
    // Its run starts: the second waits behind it, and goes when that one lands.
    const bound = avalonWaitingStep(
      first.state,
      view({ presence: [line("w-2", 21)], messages: [reply(15)] }),
    );
    expect(bound.state.watch).toMatchObject({ kind: "run", turn: { wakeupId: "w-2" } });
    const second = avalonWaitingStep(
      bound.state,
      view({ presence: [], messages: [reply(15), reply(25)] }),
    );
    expect(second.send?.body).toBe("second\nmore");
    expect(second.state).toEqual({ ...AVALON_WAITING_EMPTY, stopped: second.state.stopped });
  });

  it("waits a moment for the reply to land after the line goes", () => {
    const gone = avalonWaitingStep(twoWaiting(), view({ presence: [] }));
    expect(gone.send).toBeNull();
    expect(gone.wakeAt).toBe(20_000 + AVALON_WAITING_LANDING_GRACE_MS);
    const landed = avalonWaitingStep(
      gone.state,
      view({ presence: [], messages: [reply(15)], now: 21_000 }),
    );
    expect(landed.send?.id).toBe("a");
  });

  it("holds the rest when the run the sent one should start never comes", () => {
    const first = avalonWaitingStep(twoWaiting(), view({ presence: [], messages: [reply(15)] }));
    const late = avalonWaitingStep(
      first.state,
      view({ presence: [], messages: [reply(15)], now: 20_000 + AVALON_WAITING_NEXT_RUN_MS }),
    );
    expect(heldAs(late.state)).toEqual(["noReply"]);
  });

  it("a refused send holds it with the refusal, and the ones behind it", () => {
    const first = avalonWaitingStep(twoWaiting(), view({ presence: [], messages: [reply(15)] }));
    const failed = avalonWaitingSendFailed(
      first.state,
      "s-1",
      first.send!,
      "Too many unsent messages.",
    );
    expect(failed.items.map((item) => [item.id, item.held, item.error])).toEqual([
      ["a", "sendFailed", "Too many unsent messages."],
      ["b", "earlierFailed", null],
    ]);
  });
});

describe("avalonWaitingStep: Stop", () => {
  const landed = view({ presence: [], messages: [reply(15)] });

  it("added, then Stop: every one is held at once, and the run's landing sends nothing", () => {
    const stopped = avalonWaitingStopped(twoWaiting(), "s-1", "w-1");
    expect(heldAs(stopped)).toEqual(["stopped", "stopped"]);
    expect(avalonWaitingStep(stopped, landed).send).toBeNull();
  });

  it("Stop, then added while the stopped run still shows: it waits for the run after it", () => {
    const stoppedNotice = notice(`${STORED_ID.stopped}w-1`, 14);
    for (const [label, state, messages] of [
      ["stopped here", avalonWaitingStopped(AVALON_WAITING_EMPTY, "s-1", "w-1"), []],
      ["stopped elsewhere", AVALON_WAITING_EMPTY, [stoppedNotice]],
    ] as const) {
      const added = avalonWaitingAdd(state, view({ messages }), {
        id: "c",
        body: "after stop",
        createdAt: T(16),
      })!;
      const now = avalonWaitingStep(added, view({ messages }));
      expect(heldAs(now.state), label).toEqual([null]);
      // The stopped run ends, its reply or not: nothing goes, nothing is held for it.
      const end = avalonWaitingStep(
        now.state,
        view({ presence: [], messages: [...messages, reply(15)] }),
      );
      expect(end.send, label).toBeNull();
      expect(heldAs(end.state), label).toEqual([null]);
      // The next run is the one it waits behind, and its reply sends it.
      const next = avalonWaitingStep(
        end.state,
        view({ presence: [line("w-2", 20)], messages: [...messages, reply(15)] }),
      );
      expect(next.state.watch, label).toMatchObject({ kind: "run", turn: { wakeupId: "w-2" } });
      const sent = avalonWaitingStep(
        next.state,
        view({ presence: [], messages: [...messages, reply(15), reply(25)], now: 26_000 }),
      );
      expect(sent.send?.id, label).toBe("c");
    }
  });

  it("Stop, then added while the list names the stopped run and a new one: it waits behind the new one", () => {
    const stopped = avalonWaitingStopped(AVALON_WAITING_EMPTY, "s-1", "w-1");
    const both = [line("w-1", 10), line("w-2", 16)];
    const added = avalonWaitingAdd(stopped, listed({ presence: both }), {
      id: "c",
      body: "behind the new one",
      createdAt: T(17),
    })!;
    expect(added.watch).toMatchObject({ kind: "run", turn: { wakeupId: "w-2" } });
    // Long after the stopped one would have timed out, the new one still goes: it waits.
    const later = avalonWaitingStep(
      added,
      listed({ presence: both, now: 20_000 + 2 * AVALON_WAITING_NEXT_RUN_MS }),
    );
    expect(heldAs(later.state)).toEqual([null]);
    expect(later.send).toBeNull();
    const sent = avalonWaitingStep(
      later.state,
      view({ presence: [], messages: [reply(25)], now: 90_000 }),
    );
    expect(sent.send?.id).toBe("c");
  });

  it("Stop, then added: while the stopped run's line still shows, the wait for the next run hasn't begun", () => {
    const stopped = avalonWaitingStopped(AVALON_WAITING_EMPTY, "s-1", "w-1");
    const added = avalonWaitingAdd(stopped, view(), { id: "c", body: "x", createdAt: T(16) })!;
    // The stopped wake-up's line stays a minute: nothing is held for that.
    const lingering = avalonWaitingStep(
      added,
      view({ now: 20_000 + 2 * AVALON_WAITING_NEXT_RUN_MS }),
    );
    expect(heldAs(lingering.state)).toEqual([null]);
    const next = avalonWaitingStep(
      lingering.state,
      view({ presence: [line("w-2", 80)], now: 81_000 }),
    );
    expect(next.state.watch).toMatchObject({ kind: "run", turn: { wakeupId: "w-2" } });
  });

  it("Stop, then added: with no run after the stopped one, it is held, never sent", () => {
    const stopped = avalonWaitingStopped(AVALON_WAITING_EMPTY, "s-1", "w-1");
    const added = avalonWaitingAdd(stopped, view(), { id: "c", body: "x", createdAt: T(16) })!;
    const late = avalonWaitingStep(
      added,
      view({ presence: [], messages: [reply(15)], now: 20_000 + AVALON_WAITING_NEXT_RUN_MS }),
    );
    expect(late.send).toBeNull();
    expect(heldAs(late.state)).toEqual(["noReply"]);
  });
});

describe("avalonWaitingCount", () => {
  it("counts waiting first, then held", () => {
    expect(avalonWaitingCount([])).toBeNull();
    expect(avalonWaitingCount(avalonWaitingRows(twoWaiting().items, "s-1"))).toBe("2 waiting");
    expect(avalonWaitingCount(avalonWaitingRows(twoWaiting().items, "s-2"))).toBe("2 held");
  });
});

describe("the inline queue", () => {
  const item = (id: string, elsewhere = false) => ({
    id,
    body: `Message ${id}`,
    createdAt: T(0),
    session: "s1",
    held: null,
    error: null,
    ...(elsewhere ? { elsewhere: true as const } : {}),
  });
  const state: AvalonWaitingState = {
    ...AVALON_WAITING_EMPTY,
    items: [item("a"), item("b"), item("c"), item("d", true)],
  };
  const ids = (next: AvalonWaitingState) => next.items.map((one) => one.id).join("");

  it("reorders this window's messages, never past or of another window's", () => {
    expect(ids(avalonWaitingMove(state, "c", 0))).toBe("cabd");
    expect(ids(avalonWaitingMove(state, "a", 2))).toBe("bcad");
    expect(avalonWaitingMove(state, "c", 3)).toBe(state);
    expect(avalonWaitingMove(state, "d", 0)).toBe(state);
    expect(avalonWaitingMove(state, "a", 0)).toBe(state);
  });

  it("edits in place keeping its turn, and lists each row's place and moves", () => {
    const edited = avalonWaitingEdit(state, "b", "  Friday works  ");
    expect(edited.items.map((one) => one.body)).toEqual([
      "Message a",
      "Friday works",
      "Message c",
      "Message d",
    ]);
    expect(avalonWaitingEdit(state, "b", "   ")).toBe(state);
    expect(
      avalonWaitingQueue(avalonWaitingRows(state.items, "s1")).map((row) => [
        row.position,
        row.canMoveUp,
        row.canMoveDown,
        row.canAct,
      ]),
    ).toEqual([
      [1, false, true, true],
      [2, true, true, true],
      [3, true, false, true],
      [4, false, false, false],
    ]);
  });
});
