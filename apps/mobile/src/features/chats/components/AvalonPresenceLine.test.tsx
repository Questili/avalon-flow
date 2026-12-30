import type { AvalonAgentId, AvalonPresence, AvalonWakeupId } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode; readonly className?: string } & Record<
  string,
  unknown
>;

const text = vi.hoisted(() => ({ fontScale: 1, spoken: [] as Array<string> }));

vi.mock("react-native", () => {
  const box = ({ children, className }: Props) => <div className={className}>{children}</div>;
  return {
    AccessibilityInfo: { announceForAccessibility: (line: string) => text.spoken.push(line) },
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
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null }));
vi.mock("@t3tools/client-runtime/avalon/react/avalonFaceHooks", () => ({
  useAvalonDoneFaces: () => [],
  useAvalonLineSlots: (ids: ReadonlyArray<string>) => ids,
}));

import { AvalonPresenceLines } from "./AvalonPresenceLine";

const chief = "agent-chief" as AvalonAgentId;
const now = "2026-12-08T09:00:00.000Z";
const presence: AvalonPresence = {
  agentId: chief,
  wakeupId: "w1" as AvalonWakeupId,
  state: "thinking",
  label: "Thinking",
  startedAt: now,
  since: now,
};

function workingLine(visible: boolean, label: string) {
  return (
    <AvalonPresenceLines
      environmentId={"env-1" as EnvironmentId}
      presence={[{ ...presence, label }]}
      held={{ entries: new Map(), expired: new WeakSet() }}
      direct={false}
      messages={[]}
      visible={visible}
      showName
      agentNames={new Map([[chief, "Chief of staff"]])}
      stops={new Map()}
    />
  );
}

/** The name's span: its classes and its line cap. */
function nameShown(fontScale: number) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  text.fontScale = fontScale;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(workingLine(false, "Thinking")));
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

it("leaves a history reader undisturbed and announces only current work on return", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  text.spoken.length = 0;
  const root = createRoot(document.createElement("div"));
  const draw = (visible: boolean, label: string) =>
    act(() => root.render(workingLine(visible, label)));
  draw(false, "Checking my notes");
  draw(false, "Writing");
  expect(text.spoken).toEqual([]);
  draw(true, "Writing");
  draw(true, "Writing");
  expect(text.spoken).toEqual(["Chief of staff: Writing"]);
  draw(false, "Thinking");
  expect(text.spoken).toEqual(["Chief of staff: Writing"]);
  act(() => root.unmount());
});
