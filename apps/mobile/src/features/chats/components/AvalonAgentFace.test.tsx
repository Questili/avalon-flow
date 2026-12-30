import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { AvalonMessage } from "@t3tools/contracts/avalonChat";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

type TimingCall = {
  readonly target: MockValue;
  readonly toValue: number;
  readonly duration?: number;
  readonly useNativeDriver?: boolean;
};

class MockValue {
  value: number;
  constructor(initial: number) {
    this.value = initial;
  }
  setValue(next: number) {
    this.value = next;
    eventLog.push(`setValue:${next}`);
  }
  interpolate() {
    return "0deg";
  }
}

const timingCalls: Array<TimingCall> = [];
const eventLog: Array<string> = [];
const stopSpy = vi.fn(() => {
  eventLog.push("stop");
});
let appActiveMock = true;
let reduceMotionMock = false;

vi.mock("react-native", () => {
  const composite = (label: string, onStart?: () => void) => ({
    start: () => {
      eventLog.push(`start:${label}`);
      onStart?.();
    },
    stop: stopSpy,
  });
  const AnimatedView = ({ children }: Props) => <div>{children}</div>;
  return {
    View: ({ children }: Props) => <div>{children}</div>,
    Easing: { bezier: () => (t: number) => t },
    Animated: {
      Value: MockValue,
      View: AnimatedView,
      timing: (
        value: MockValue,
        config: {
          readonly toValue: number;
          readonly duration?: number;
          readonly useNativeDriver?: boolean;
        },
      ) => {
        timingCalls.push({ target: value, ...config });
        return composite(`timing:${config.duration ?? 0}`, () => {
          value.value = config.toValue;
        });
      },
      sequence: (steps: ReadonlyArray<{ readonly start: () => void; readonly stop: () => void }>) =>
        composite("sequence", () => {
          for (const step of steps) step.start();
        }),
      parallel: (items: ReadonlyArray<{ readonly start: () => void; readonly stop: () => void }>) =>
        composite("parallel", () => {
          for (const item of items) item.start();
        }),
    },
  };
});
vi.mock("react-native-svg", () => ({ SvgXml: () => <i data-moving="" /> }));
vi.mock("@blobatar/react-native", () => ({ Blobatar: () => <i data-still="" /> }));
vi.mock("../../../lib/appState", () => ({
  useAppActive: () => appActiveMock,
  useReduceMotionEnabled: () => reduceMotionMock,
}));

const { AvalonAgentFace } = await import("./AvalonAgentFace");

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
  timingCalls.length = 0;
  eventLog.length = 0;
  stopSpy.mockClear();
  appActiveMock = true;
  reduceMotionMock = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function face(
  state: "idle" | "thinking" | "writing" | "failed" | "waiting",
  options?: { readonly quietSince?: string | null },
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <AvalonAgentFace
        seed="chief"
        tone={{}}
        size={32}
        face={{
          state,
          live: true,
          ...(options?.quietSince === undefined ? {} : { quietSince: options.quietSince }),
        }}
      />,
    ),
  );
  const shown = host.cloneNode(true) as HTMLDivElement;
  await act(async () => root.unmount());
  return shown;
}

describe("an agent's face in an open chat", () => {
  // The Android walk: an idle agent chat repainted about twenty times a second, the resting face
  // gesturing every few seconds.
  it("is its pose's still picture while the agent rests, scheduling zero animations and zero timers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00.000Z"));
    const timerSpy = vi.spyOn(globalThis, "setTimeout");
    const shown = await face("idle", { quietSince: "2026-12-28T00:00:00.000Z" });
    expect(shown.querySelector("[data-still]")).not.toBeNull();
    expect(shown.querySelector("[data-moving]")).toBeNull();
    expect(timingCalls).toHaveLength(0);
    expect(timerSpy).not.toHaveBeenCalled();
  });

  // The review: a chat whose last turn failed, or whose agent is paused, kept gesturing for ever.
  it("is still after a failed turn, while waiting, and under Reduce Motion with zero timers", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00.000Z"));
    const timerSpy = vi.spyOn(globalThis, "setTimeout");
    for (const state of ["failed", "waiting"] as const) {
      const shown = await face(state);
      expect(shown.querySelector("[data-still]")).not.toBeNull();
      expect(shown.querySelector("[data-moving]")).toBeNull();
      expect(timingCalls).toHaveLength(0);
    }
    reduceMotionMock = true;
    const reduced = await face("idle", { quietSince: "2026-12-28T00:00:00.000Z" });
    expect(reduced.querySelector("[data-still]")).not.toBeNull();
    expect(timingCalls).toHaveLength(0);
    expect(timerSpy).not.toHaveBeenCalled();
  });

  it("moves while the agent works using only native-driver Animated calls and stops on unmount", async () => {
    const shown = await face("thinking");
    expect(shown.querySelector("[data-moving]")).not.toBeNull();
    expect(timingCalls.length).toBeGreaterThan(0);
    expect(timingCalls.every((call) => call.useNativeDriver === true)).toBe(true);
    expect(stopSpy).toHaveBeenCalled();
  });

  it("cancels an in-flight gesture before settling into a new pose so stale transforms never clobber the settle", async () => {
    vi.useFakeTimers();
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    await act(async () =>
      root.render(
        <AvalonAgentFace
          seed="chief"
          tone={{}}
          size={32}
          face={{ state: "thinking", live: true }}
        />,
      ),
    );
    // Advance past FIRST_REST_MS (500ms) so a thinking gesture is actively in flight.
    await act(async () => {
      vi.advanceTimersByTime(600);
    });

    eventLog.length = 0;
    timingCalls.length = 0;

    // Transition pose while the thinking gesture is active.
    await act(async () =>
      root.render(
        <AvalonAgentFace
          seed="chief"
          tone={{}}
          size={32}
          face={{ state: "writing", live: true }}
        />,
      ),
    );

    // The previous gesture's cancel (`stop` + `setValue` to old rest) must run BEFORE the new
    // 480ms settle animation starts, and no `setValue` may happen after `start:timing:480`.
    const firstSettleStart = eventLog.indexOf("start:timing:480");
    expect(firstSettleStart).toBeGreaterThan(0);
    const lastSetValue = eventLog.findLastIndex((entry) => entry.startsWith("setValue:"));
    expect(lastSetValue).toBeGreaterThan(-1);
    expect(lastSetValue).toBeLessThan(firstSettleStart);

    // The writing pose's resting rotation (-3deg) must stand, not thinking's (-7deg).
    const rotationSettle = timingCalls.find((call) => call.duration === 480 && call.toValue === -3);
    expect(rotationSettle).toBeDefined();
    expect(rotationSettle!.target.value).toBe(-3);

    await act(async () => root.unmount());
  });

  it("schedules notice and celebration timers only when active and able to move, never when backgrounded, under Reduce Motion, or failed/waiting", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-28T00:00:00.000Z"));
    const timerSpy = vi.spyOn(globalThis, "setTimeout");
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

    const turn = { agentId: "chief", wakeupId: "wake-1", startedAt: "2026-12-28T00:00:00.000Z" };
    const personMsg = {
      messageId: "m-person-1",
      status: "posted",
      author: { _tag: "human", personId: "rhea" },
      createdAt: "2026-12-28T00:00:01.000Z",
    } as unknown as AvalonMessage;
    const agentReply = {
      messageId: "m-agent-1",
      status: "posted",
      author: { _tag: "agent", agentId: "chief" },
      createdAt: "2026-12-28T00:00:02.000Z",
    } as unknown as AvalonMessage;

    // Baseline: an active face with motion enabled DOES schedule both celebration and notice timers
    // for these exact fixtures.
    {
      appActiveMock = true;
      reduceMotionMock = false;
      timerSpy.mockClear();
      timingCalls.length = 0;

      host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);

      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{ state: "thinking", live: true, landing: { turn, messages: [] } }}
          />,
        ),
      );
      timerSpy.mockClear();
      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{
              state: "idle",
              live: true,
              quietSince: "2026-12-28T00:00:02.000Z",
              landing: { turn: null, messages: [personMsg, agentReply] },
            }}
          />,
        ),
      );

      expect(timerSpy.mock.calls.map((call) => call[1])).toEqual(
        expect.arrayContaining([1800, 900]),
      );

      await act(async () => root.unmount());
      host.remove();
      host = null;
    }

    for (const mode of ["backgrounded", "reduceMotion"] as const) {
      appActiveMock = mode !== "backgrounded";
      reduceMotionMock = mode === "reduceMotion";
      timerSpy.mockClear();
      timingCalls.length = 0;

      host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);

      // Start working with a tracked turn.
      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{ state: "thinking", live: true, landing: { turn, messages: [] } }}
          />,
        ),
      );
      // Person sends a message (would trigger notice) and agent reply lands (would trigger celebration).
      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{
              state: "idle",
              live: true,
              quietSince: "2026-12-28T00:00:02.000Z",
              landing: { turn: null, messages: [personMsg, agentReply] },
            }}
          />,
        ),
      );

      expect(host.querySelector("[data-still]")).not.toBeNull();
      expect(host.querySelector("[data-moving]")).toBeNull();
      expect(timingCalls).toHaveLength(0);
      expect(timerSpy).not.toHaveBeenCalled();

      await act(async () => root.unmount());
      host.remove();
      host = null;
    }

    // Failed and waiting faces stay still and must not arm notice timers when a human writes.
    for (const settledState of ["failed", "waiting"] as const) {
      appActiveMock = true;
      reduceMotionMock = false;
      timerSpy.mockClear();
      timingCalls.length = 0;

      host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);

      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{ state: settledState, live: true, landing: { turn: null, messages: [] } }}
          />,
        ),
      );
      await act(async () =>
        root.render(
          <AvalonAgentFace
            seed="chief"
            tone={{}}
            size={32}
            face={{
              state: settledState,
              live: true,
              landing: { turn: null, messages: [personMsg] },
            }}
          />,
        ),
      );

      expect(host.querySelector("[data-still]")).not.toBeNull();
      expect(host.querySelector("[data-moving]")).toBeNull();
      expect(timingCalls).toHaveLength(0);
      expect(timerSpy).not.toHaveBeenCalled();

      await act(async () => root.unmount());
      host.remove();
      host = null;
    }
  });
});
