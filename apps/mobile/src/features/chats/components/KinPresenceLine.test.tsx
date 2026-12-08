import type { EnvironmentId, KinAgentId, KinPresence, KinWakeupId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode; readonly className?: string } & Record<
  string,
  unknown
>;

const text = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock("react-native", () => {
  const box = ({ children, className }: Props) => <div className={className}>{children}</div>;
  return {
    AccessibilityInfo: { announceForAccessibility: () => {} },
    View: box,
    useWindowDimensions: () => ({ fontScale: text.fontScale }),
  };
});
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: Props) => <div>{children}</div> },
  cancelAnimation: () => {},
  Easing: { inOut: () => () => 0, quad: () => 0 },
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ get: () => value, set: () => {} }),
  withDelay: () => 0,
  withRepeat: () => 0,
  withSequence: () => 0,
  withTiming: () => 0,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, className, numberOfLines }: Props) => (
    <span
      className={className}
      data-lines={numberOfLines === undefined ? "" : String(numberOfLines)}
    >
      {children}
    </span>
  ),
}));
vi.mock("../../../lib/appState", () => ({ useReduceMotionEnabled: () => true }));
vi.mock("../../threads/use-visible-second-clock", () => ({ useVisibleSecondClock: () => 0 }));
vi.mock("./KinAvatar", () => ({ KinAvatar: () => null }));
vi.mock("@t3tools/client-runtime/kin/react/kinFaceHooks", () => ({
  useKinDoneFaces: () => [],
  useKinLineSlots: (ids: ReadonlyArray<string>) => ids,
}));

import { KinPresenceLines } from "./KinPresenceLine";

const chief = "agent-chief" as KinAgentId;
const now = "2026-12-08T09:00:00.000Z";
const presence: KinPresence = {
  agentId: chief,
  wakeupId: "w1" as KinWakeupId,
  state: "thinking",
  label: "Thinking",
  startedAt: now,
  since: now,
};

/** The name's span: its classes and its line cap. */
function nameShown(fontScale: number) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  text.fontScale = fontScale;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <KinPresenceLines
        environmentId={"env-1" as EnvironmentId}
        presence={[presence]}
        held={{ entries: new Map(), expired: new WeakSet() }}
        direct={false}
        messages={[]}
        visible={false}
        showName
        agentNames={new Map([[chief, "Chief of staff"]])}
        stops={new Map()}
      />,
    ),
  );
  const span = [...container.querySelectorAll("span")].find(
    (one) => one.textContent === "Chief of staff",
  );
  const shown = {
    narrowed: span?.className.includes("max-w-") ?? false,
    lines: span?.dataset.lines ?? null,
  };
  act(() => root.unmount());
  return shown;
}

it("keeps a working agent's name to one short line at the default size", () => {
  expect(nameShown(1)).toEqual({ narrowed: true, lines: "1" });
});

it("lets the name run whole, wrapping, when text is set larger", () => {
  expect(nameShown(2)).toEqual({ narrowed: false, lines: "" });
});
