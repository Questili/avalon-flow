import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("react-native-reanimated", () => {
  const value = (initial: number) => ({ get: () => initial, set: () => {} });
  const AnimatedView = ({ children }: Props) => <div>{children}</div>;
  return {
    default: { View: AnimatedView },
    Easing: { bezier: () => () => 0 },
    cancelAnimation: () => {},
    useAnimatedStyle: () => ({}),
    useSharedValue: value,
    withSequence: () => 0,
    withTiming: () => 0,
  };
});
vi.mock("react-native-svg", () => ({ SvgXml: () => <i data-moving="" /> }));
vi.mock("@blobatar/react-native", () => ({ Blobatar: () => <i data-still="" /> }));
vi.mock("../../../lib/appState", () => ({
  useAppActive: () => true,
  useReduceMotionEnabled: () => false,
}));

const { AvalonAgentFace } = await import("./AvalonAgentFace");

let host: HTMLDivElement | null = null;
afterEach(() => {
  host?.remove();
  host = null;
});

async function face(state: "idle" | "thinking" | "failed" | "waiting") {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () =>
    root.render(<AvalonAgentFace seed="chief" tone={{}} size={32} face={{ state, live: true }} />),
  );
  const shown = host.cloneNode(true) as HTMLDivElement;
  await act(async () => root.unmount());
  return shown;
}

describe("an agent's face in an open chat", () => {
  // The Android walk: an idle agent chat repainted about twenty times a second, the resting face
  // gesturing every few seconds.
  it("is its pose's still picture while the agent rests", async () => {
    const shown = await face("idle");
    expect(shown.querySelector("[data-still]")).not.toBeNull();
    expect(shown.querySelector("[data-moving]")).toBeNull();
  });

  // The review: a chat whose last turn failed, or whose agent is paused, kept gesturing for ever.
  it("is still after a failed turn and while it waits", async () => {
    for (const state of ["failed", "waiting"] as const) {
      const shown = await face(state);
      expect(shown.querySelector("[data-still]")).not.toBeNull();
      expect(shown.querySelector("[data-moving]")).toBeNull();
    }
  });

  it("moves while the agent works", async () => {
    const shown = await face("thinking");
    expect(shown.querySelector("[data-moving]")).not.toBeNull();
  });
});
