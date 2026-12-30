import {
  AvalonAgentId,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonStillRunning,
} from "@t3tools/contracts/avalonChat";
import type { AvalonOrgState } from "@t3tools/contracts/avalonLead";
import { avalonStopRow } from "@t3tools/client-runtime/avalon/avalonStop";
import * as DateTime from "effect/DateTime";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const host = vi.hoisted(() => ({
  stillRunning: null as AvalonStillRunning | null,
  calls: [] as Array<string>,
}));

vi.mock("gt-react-native", async () => {
  const { mSource } = await vi.importActual<typeof import("gt-react-native")>("gt-react-native");
  return { useMessages: () => mSource, useLocale: () => "en" };
});
vi.mock("./state/useAvalonStop", async () => {
  // The host's pause state as the app reads it on opening: no press on this phone.
  const state = (): AvalonOrgState => ({
    orgId: AvalonOrgId.make("org-1"),
    paused: true,
    pausedAt: DateTime.makeUnsafe("2026-11-20T08:30:00.000Z"),
    pausedBy: AvalonPersonId.make("rhea"),
    reason: null,
    ...(host.stillRunning === null ? {} : { stillRunning: host.stillRunning }),
  });
  const agents: Readonly<Record<string, string>> = { ledger: "Ledger", scout: "Scout" };
  return {
    useAvalonStop: () => ({
      canAct: true,
      row: avalonStopRow({
        read: { _tag: "ready", value: state(), stale: false },
        canAct: true,
        busy: null,
        problem: null,
        nameOf: () => "Rhea",
        nameOfAgent: (agentId) => agents[agentId] ?? null,
        timeZone: "Asia/Kolkata",
      }),
      refresh: () => {},
      stop: async () => {},
      retry: async () => void host.calls.push("retry"),
      resume: async () => void host.calls.push("resume"),
    }),
  };
});
vi.mock("../../components/ui/Dialog", () => ({ prompt: () => {} }));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: Props) => (
    <p>
      <strong>{String(label)}</strong>
      {description === undefined ? null : <span>{String(description)}</span>}
    </p>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children }: Props) => <section>{children}</section>,
}));
vi.mock("../../components/ui/Notice", () => ({
  Notice: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));

const { AvalonStopRows } = await import("./AvalonStopRows");

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
  host.calls.length = 0;
});

async function render() {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<AvalonStopRows environmentId={"env-1" as never} orgId={"org-1" as never} />);
  });
  unmount = async () => {
    await act(async () => root.unmount());
    container.remove();
  };
  return container;
}

const buttons = (container: HTMLElement) =>
  [...container.querySelectorAll("button")].map((button) => button.textContent);

it("opens on what the host says still runs, with Try again and Resume", async () => {
  host.stillRunning = {
    agents: [AvalonAgentId.make("ledger"), AvalonAgentId.make("scout")],
    other: false,
  };
  const container = await render();
  expect(container.querySelector("strong")?.textContent).toBe(
    "Paused, but these are still running: Ledger and Scout. Try again.",
  );
  expect(container.textContent).not.toContain("All agents are stopped.");
  expect(buttons(container)).toEqual(["Try again", "Resume"]);
  await act(async () => container.querySelectorAll("button")[0]!.click());
  await act(async () => container.querySelectorAll("button")[1]!.click());
  expect(host.calls).toEqual(["retry", "resume"]);
});

it("reads all stopped, with only Resume, once everything stopped", async () => {
  host.stillRunning = null;
  const container = await render();
  expect(container.querySelector("strong")?.textContent).toBe("All agents are stopped.");
  expect(buttons(container)).toEqual(["Resume"]);
});
