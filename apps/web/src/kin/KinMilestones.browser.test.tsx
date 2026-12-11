import { EnvironmentId, KinOrgId, KinRecordKey, type KinGoal } from "@t3tools/contracts";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

vi.mock(import("./useKinPins"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinPinActions: () => ({
    canPin: false,
    targets: [],
    pin: vi.fn(),
  }),
}));

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinGoals } from "./KinGoals";
import { KinPaidInFullBadge } from "./KinInvoice";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: KinOrgId.make("org-1") };

function makeGoal(
  overrides: Partial<KinGoal> & { readonly key: string; readonly title: string },
): KinGoal {
  return {
    key: KinRecordKey.make(overrides.key),
    title: overrides.title,
    measure: "invoiced",
    target: 10_000,
    current: 6_000,
    expected: 5_000,
    behind: false,
    dueOn: "2026-12-31",
    state: "open",
    currency: "USD",
    ...overrides,
  } as unknown as KinGoal;
}

describe("Kin milestone feedback on the web", () => {
  it("shows Paid in full without a beat on mount, and pulses settle only on a live transition", async () => {
    function Harness() {
      const [settled, setSettled] = useState(false);
      return (
        <div>
          <KinPaidInFullBadge settled badgeKey="INV-MOUNT" />
          {settled ? <KinPaidInFullBadge settled badgeKey="INV-LIVE" /> : null}
          <button type="button" onClick={() => setSettled(true)}>
            Settle
          </button>
        </div>
      );
    }

    const screen = await render(<Harness />);
    const mounted = screen.container.querySelector('[data-kin-milestone="settle"]');
    expect(mounted).toBeNull();
    await expect.element(page.getByText("Paid in full")).toBeVisible();

    // Now test a badge that stays mounted while `settled` transitions false -> true.
    function LiveBadge() {
      const [settled, setSettled] = useState(false);
      return (
        <div>
          <KinPaidInFullBadge settled={settled} badgeKey="INV-2" />
          <button type="button" onClick={() => setSettled(true)}>
            Mark paid
          </button>
        </div>
      );
    }

    const live = await render(<LiveBadge />);
    expect(live.container.querySelector('[data-kin-milestone="settle"]')).toBeNull();
    await userEvent.click(live.getByRole("button", { name: "Mark paid" }));
    expect(live.container.querySelector('[data-kin-milestone="settle"]')).not.toBeNull();
    await expect.element(live.getByText("Paid in full")).toBeVisible();
  });

  it("renders reached goals with semantic success fill and Goal reached label, pulsing only on live transition", async () => {
    function GoalsHarness() {
      const [reached, setReached] = useState(false);
      const goalsList: readonly KinGoal[] = [
        makeGoal({
          key: "G-1",
          title: "Q4 revenue",
          current: reached ? 10_000 : 8_000,
          target: 10_000,
          behind: false,
        }),
        makeGoal({
          key: "G-2",
          title: "New retainers",
          current: 3_000,
          target: 10_000,
          expected: 6_000,
          behind: true,
        }),
        makeGoal({
          key: "G-3",
          title: "Already reached",
          current: 12_000,
          target: 10_000,
          behind: false,
        }),
      ];
      const goals = {
        state: { _tag: "ready", value: { goals: goalsList } },
        canSave: false,
        save: vi.fn(),
        remove: vi.fn(),
      } as unknown as NonNullable<Parameters<typeof KinGoals>[0]["goals"]>;

      return (
        <AppAtomRegistryProvider>
          <KinGoals {...target} goals={goals} />
          <button type="button" onClick={() => setReached(true)}>
            Reach goal
          </button>
        </AppAtomRegistryProvider>
      );
    }

    const screen = await render(<GoalsHarness />);
    // Open the folded Goals section so all rows render.
    const foldButton = screen.container.querySelector("button[aria-expanded]");
    if (foldButton?.getAttribute("aria-expanded") === "false") {
      await userEvent.click(foldButton);
    }

    // Already-reached goal renders Goal reached + bg-success fill, but NO pulse beat on mount.
    await expect.element(screen.getByText(/Goal reached/)).toBeVisible();
    expect(screen.container.querySelector(".bg-success")).not.toBeNull();
    expect(screen.container.querySelector(".bg-warning")).not.toBeNull();
    expect(screen.container.querySelector(".bg-primary")).not.toBeNull();
    expect(screen.container.querySelector('[data-kin-milestone="pulse"]')).toBeNull();

    // Live transition of G-1 to reached triggers the pulse beat.
    await userEvent.click(screen.getByRole("button", { name: "Reach goal" }));
    expect(screen.container.querySelector('[data-kin-milestone="pulse"]')).not.toBeNull();
  });
});
