import { KIN_HAND_OVER } from "@t3tools/client-runtime/kin/kinHandOver";
import type { EnvironmentId, KinOrgId, KinRecordKey } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const harness = vi.hoisted(() => ({
  hold: null as Promise<void> | null,
  handOver: null as unknown,
}));

vi.mock("../../../components/ui/useBarInset", () => ({ useUnadjustedBottomInset: () => 0 }));
vi.mock("react-native", () => {
  const box = ({ children }: Props) => <div>{children}</div>;
  return { View: box, Pressable: box, ScrollView: box };
});
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <i data-spinner="" />,
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ children, title }: Props) => (
    <section>
      <h1>{title as string}</h1>
      {children}
    </section>
  ),
}));
vi.mock("../../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{message as string}</p>,
}));
vi.mock("../../../components/ui/Dialog", () => ({
  alert: () => {},
  confirm: (options: { onConfirm: () => void }) => options.onConfirm(),
}));
vi.mock("../../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../../components/ui/ListSection", () => ({ ListSection: () => null }));
vi.mock("../../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async () => {
    if (harness.hold !== null) await harness.hold;
    return harness.handOver;
  },
}));
vi.mock("../state/kinClient", () => ({ kinClient: { workHandOver: {}, profileUpdate: {} } }));
vi.mock("../state/useKinWork", () => ({
  useKinWorkDirectory: () => ({ names: { me: "Rhea" } }),
}));
vi.mock("@t3tools/client-runtime/kin/kinWork", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  kinWorkAssignees: () => ({ leads: [], people: [] }),
}));
vi.mock("./KinDayField", () => ({ KinDayField: () => null }));
vi.mock("./KinPeoplePicker", () => ({
  KinPeoplePicker: (props: { onPress: (choice: unknown) => void }) => (
    <button
      type="button"
      onClick={() => props.onPress({ name: "Marisol", principal: { kind: "person", id: "p-2" } })}
    >
      Marisol
    </button>
  ),
}));

import { KinHandOverSheet } from "./KinAway";

const keys = ["task:t1", "task:t2"] as unknown as ReadonlyArray<KinRecordKey>;

function setup(counted: Parameters<typeof KinHandOverSheet>[0]["counted"]) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const given = vi.fn();
  const closed = vi.fn();
  const render = (next: typeof counted) =>
    act(() =>
      root.render(
        <KinHandOverSheet
          environmentId={"env-1" as EnvironmentId}
          orgId={"org-1" as KinOrgId}
          from={{ kind: "person", id: "p-1" } as never}
          fromName="Tomas Okafor-Lindqvist"
          counted={next}
          onGiven={given}
          onClose={closed}
        />,
      ),
    );
  render(counted);
  return {
    container,
    given,
    closed,
    render,
    text: () => container.textContent ?? "",
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
}

it("while it counts, the sheet says what it is doing beside the spinner", () => {
  using screen = setup(null);
  expect(screen.container.querySelector("[data-spinner]")).not.toBeNull();
  expect(screen.text()).toContain("Finding who can take these…");
  expect(screen.container.querySelector("button")).toBeNull();
  // A failed count replaces the spinner with why.
  screen.render({ problem: "The tasks couldn't be counted." });
  expect(screen.container.querySelector("[data-spinner]")).toBeNull();
  expect(screen.container.querySelector("[role=alert]")?.textContent).toBe(
    "The tasks couldn't be counted.",
  );
});

it("while it gives, the sheet says so; a refusal says why and keeps the sheet open", async () => {
  using screen = setup({ keys });
  let release = () => {};
  harness.hold = new Promise<void>((resolve) => (release = resolve));
  harness.handOver = AsyncResult.failure(Cause.fail(new Error("no")));
  try {
    act(() => screen.container.querySelector("button")?.click());
    expect(screen.text()).toContain(KIN_HAND_OVER.giving);
    await act(async () => {
      release();
      await harness.hold;
    });
    expect(screen.text()).not.toContain(KIN_HAND_OVER.giving);
    expect(screen.container.querySelector("[role=alert]")).not.toBeNull();
    expect(screen.closed).not.toHaveBeenCalled();
    expect(screen.given).not.toHaveBeenCalled();
  } finally {
    harness.hold = null;
  }
});
