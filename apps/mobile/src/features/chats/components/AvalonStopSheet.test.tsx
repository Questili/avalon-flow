import type {
  AvalonStopDialogRow,
  AvalonStopDialogView,
} from "@t3tools/client-runtime/avalon/avalonStopDialog";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { AvalonStopSheet } from "./AvalonStopSheet";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => {
  const box = ({ children }: Props) => <div>{children}</div>;
  const scroll = ({ children }: Props) => <div data-scroll="">{children}</div>;
  return {
    View: box,
    ScrollView: scroll,
    useWindowDimensions: () => ({ fontScale: 1, height: 800 }),
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 40, bottom: 24, left: 0, right: 0 }),
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, accessibilityRole }: Props) =>
    accessibilityRole === "header" ? (
      <h2>{children}</h2>
    ) : (
      <span role={accessibilityRole as string | undefined}>{children}</span>
    ),
}));
const pressable = vi.hoisted(() => (props: Props) => (
  <button
    type="button"
    aria-label={(props.accessibilityLabel ?? props.label) as string}
    disabled={props.disabled === true}
    onClick={props.onPress as () => void}
  >
    {props.label as string | undefined}
  </button>
));
vi.mock("../../../components/ui/Button", () => ({ Button: pressable }));
vi.mock("../../../components/ui/IconButton", () => ({ IconButton: pressable }));
vi.mock("./AvalonPlainSheet", () => ({
  AvalonPlainSheet: ({ title, children }: Props) => (
    <section role="dialog" aria-label={title as string}>
      {children}
    </section>
  ),
}));
vi.mock("./AvalonAvatar", () => ({ AvalonAvatar: () => null }));

const NAMES = new Map([
  ["asha", "Asha"],
  ["ravi", "Ravi"],
]);
const row = (agentId: string, stop: AvalonStopDialogRow["stop"] = "idle"): AvalonStopDialogRow => ({
  agentId,
  wakeupId: `wake-${agentId}` as AvalonStopDialogRow["wakeupId"],
  doing: `${NAMES.get(agentId)} is reading the punch list`,
  stop,
});

function sheet(
  view: AvalonStopDialogView,
  refused: string | null = null,
): {
  readonly title: string | null;
  readonly heading: string | null;
  readonly scrolled: ReadonlyArray<string>;
  readonly texts: ReadonlyArray<string>;
  readonly alerts: ReadonlyArray<string>;
  readonly buttons: ReadonlyArray<{ readonly name: string; readonly disabled: boolean }>;
  readonly press: (name: string) => void;
  readonly stopped: ReadonlyArray<string>;
  readonly stoppedAll: ReadonlyArray<ReadonlyArray<string>>;
  readonly [Symbol.dispose]: () => void;
} {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const stopped: Array<string> = [];
  const stoppedAll: Array<ReadonlyArray<string>> = [];
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <AvalonStopSheet
        view={view}
        agentNames={NAMES}
        refused={refused}
        onStop={(wakeupId) => stopped.push(wakeupId)}
        onStopAll={(wakeupIds) => stoppedAll.push(wakeupIds)}
        onClose={() => {}}
      />,
    ),
  );
  const buttons = [...container.querySelectorAll("button")];
  return {
    title: container.querySelector("section")?.getAttribute("aria-label") ?? null,
    heading: container.querySelector("h2")?.textContent ?? null,
    scrolled: [...container.querySelectorAll("[data-scroll] span, [data-scroll] button")].map(
      (node) => node.getAttribute("aria-label") ?? node.textContent ?? "",
    ),
    texts: [...container.querySelectorAll("span")].map((span) => span.textContent ?? ""),
    alerts: [...container.querySelectorAll("span[role=alert]")].map(
      (span) => span.textContent ?? "",
    ),
    buttons: buttons.map((button) => ({
      name: button.getAttribute("aria-label") ?? "",
      disabled: button.disabled,
    })),
    press: (name) => {
      const found = buttons.find((button) => button.getAttribute("aria-label") === name);
      if (found === undefined) throw new Error(`No button named ${name}`);
      act(() => found.click());
    },
    stopped,
    stoppedAll,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

const LINE =
  "This only stops agents that are working in this chat. It doesn't affect people here or their messages.";

it("says it stops agents only, then lists each with its own Stop and offers Stop all", () => {
  using view = sheet({
    kind: "several",
    rows: [row("asha"), row("ravi")],
    stopAll: [row("asha").wakeupId, row("ravi").wakeupId],
  });
  expect(view.title).toBe("Stop agents in this chat?");
  expect(view.texts[0]).toBe(LINE);
  expect(view.texts).toContain("Asha is reading the punch list");
  expect(view.buttons.map((button) => button.name)).toEqual([
    "Stop Asha",
    "Stop Ravi",
    "Stop all",
    "Close",
  ]);
  view.press("Stop Ravi");
  view.press("Stop all");
  expect(view.stopped).toEqual(["wake-ravi"]);
  expect(view.stoppedAll).toEqual([["wake-asha", "wake-ravi"]]);
});

it("shows its title with a close mark, and keeps Stop all out of the part that scrolls", () => {
  using view = sheet({
    kind: "several",
    rows: [row("asha"), row("ravi")],
    stopAll: [row("asha").wakeupId, row("ravi").wakeupId],
  });
  expect(view.heading).toBe("Stop agents in this chat?");
  expect(view.buttons.map((button) => button.name)).toContain("Close");
  // The explanation and the rows give way; the sheet's own action never does.
  expect(view.scrolled).toContain(LINE);
  expect(view.scrolled).toContain("Stop Ravi");
  expect(view.scrolled).not.toContain("Stop all");
  expect(view.scrolled).not.toContain("Close");
  using one = sheet({ kind: "one", row: row("asha") });
  expect(one.scrolled).not.toContain("Stop Asha");
});

it("names the one agent it stops, and says Stopping… once without a second stop", () => {
  {
    using view = sheet({ kind: "one", row: row("asha") });
    expect(view.title).toBe("Stop Asha?");
    view.press("Stop Asha");
    expect(view.stopped).toEqual(["wake-asha"]);
  }
  using stopping = sheet({ kind: "one", row: row("asha", "stopping") });
  expect(stopping.buttons).toEqual([
    { name: "Stopping…", disabled: true },
    { name: "Close", disabled: false },
  ]);
  // Said once, on the button: the row beside it doesn't repeat it.
  expect(stopping.texts.filter((text) => text === "Stopping…")).toEqual([]);
});

it("marks each stopping row, a run that had already ended, and a stop that failed", () => {
  using view = sheet({
    kind: "several",
    rows: [row("asha", "stopping"), row("ravi", "finished")],
    stopAll: null,
  });
  expect(view.texts).toContain("Stopping…");
  expect(view.texts).toContain("Nothing was running");
  expect(view.buttons.map((button) => button.name)).toEqual(["Close"]);
  using failed = sheet({ kind: "one", row: row("asha", "failed") });
  expect(failed.alerts).toEqual(["Couldn't stop Asha."]);
});

it("a Stop that finds nothing to stop says so plainly, in place of every choice", () => {
  const notice = "Couldn't stop anything here.";
  using view = sheet(
    {
      kind: "several",
      rows: [row("asha"), row("ravi")],
      stopAll: [row("asha").wakeupId, row("ravi").wakeupId],
    },
    notice,
  );
  expect(view.alerts).toEqual([notice]);
  expect(view.buttons.map((button) => button.name)).toEqual(["Close"]);
  expect(view.texts.some((text) => /^Couldn't stop (Asha|them)/.test(text))).toBe(false);
});

it("says nothing is running once every run it opened on has ended", () => {
  using view = sheet({ kind: "none" });
  expect(view.texts).toContain("Nothing is running in this chat now.");
  expect(view.buttons.map((button) => button.name)).toEqual(["Close"]);
});
