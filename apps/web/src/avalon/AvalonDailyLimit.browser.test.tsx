import type { AvalonBudget, AvalonBudgetLimits } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonDailyLimitSetting } from "./AvalonDailyLimit";

const host = vi.hoisted(() => ({
  limits: { leadUnits: 5_000_000, workerUnits: 6_000_000 } as AvalonBudgetLimits,
  limitsOn: undefined as boolean | undefined,
  viewer: "owner" as "owner" | "co_owner",
  calls: [] as AvalonBudgetLimits[],
  show: () => {},
}));

// Only who is looking is set here; the lines are the shared ones.
vi.mock("@t3tools/client-runtime/avalon/react/avalonLimitsOffHooks", async () => {
  const { avalonLimitsOffLines } = await import("@t3tools/client-runtime/avalon/avalonLimitsOff");
  return {
    makeAvalonLimitsOffHooks: () => ({
      useAvalonLimitsOffLines: () => avalonLimitsOffLines(host.viewer),
    }),
  };
});

vi.mock(import("./AvalonNewLeadButton"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonNewLeadTarget: () => ({ environmentId: "env-1", orgId: "org-1", lead: null }) as never,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const { sync } = await import("effect/Effect");
  const { appAtomRegistry: registry } = await import("../rpc/atomRegistry");
  const { AvalonOrgId } = await import("@t3tools/contracts");
  const budget = (): AvalonBudget => ({
    orgId: AvalonOrgId.make("org-1"),
    day: "2026-11-20",
    leadUnits: 2_500_000,
    workerUnits: 40_000,
    limits: host.limits,
    usual: { leadUnits: 5_000_000, workerUnits: 6_000_000 },
    ...(host.limitsOn === undefined ? {} : { limitsOn: host.limitsOn }),
  });
  const read = A.make(() => R.success(budget())).pipe(A.keepAlive);
  const allowed = A.make(true);
  host.show = () => registry.refresh(read);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      budget: () => read,
      budgetSet: {
        ...real.avalonClient.budgetSet,
        permissionAtom: () => allowed,
        run: (
          _registry: unknown,
          { input }: { readonly input: { readonly limits: AvalonBudgetLimits } },
        ) =>
          sync(() => {
            host.calls.push(input.limits);
            host.limits = input.limits;
            return budget();
          }),
      },
    },
  };
});

vi.mock("../state/use-atom-command", async () => {
  const { runAtomCommand } = await import("@t3tools/client-runtime/state/runtime");
  const { appAtomRegistry } = await import("../rpc/atomRegistry");
  return {
    useAtomCommand: (command: Parameters<typeof runAtomCommand>[1]) => (input: unknown) =>
      runAtomCommand(appAtomRegistry, command, input),
  };
});

function setup(limitsOn?: boolean, viewer: "owner" | "co_owner" = "owner") {
  host.limits = { leadUnits: 5_000_000, workerUnits: 6_000_000 };
  host.limitsOn = limitsOn;
  host.viewer = viewer;
  host.calls.length = 0;
  host.show();
}

const OFF = "Limits are switched off on Avalon Flow's computer.";
const WHERE = "To turn them on, set AVALON_AGENT_WORK_LIMITS=true where Avalon Flow is installed.";

const setting = () => (
  <AppAtomRegistryProvider>
    <AvalonDailyLimitSetting />
  </AppAtomRegistryProvider>
);

const pick = async (label: string) => {
  await userEvent.click(page.getByRole("combobox", { name: "Daily limit" }));
  await userEvent.click(page.getByRole("option", { name: label }));
};

describe("Settings → Daily limit", () => {
  it("while the host switches limits off, says so where the choice was and keeps today's use", async () => {
    setup(false);
    await using _screen = await render(setting());
    await expect.element(page.getByText(OFF)).toBeVisible();
    await expect.element(page.getByText(WHERE)).toBeVisible();
    await expect
      .element(page.getByText("Used today: agents 2.5M units, tasks they started 40k units"))
      .toBeVisible();
    expect(page.getByRole("combobox", { name: "Daily limit" }).elements()).toHaveLength(0);
  });

  it("tells both owners where limits are switched on", async () => {
    setup(false, "co_owner");
    await using _screen = await render(setting());
    await expect.element(page.getByText(OFF)).toBeVisible();
    await expect.element(page.getByText(WHERE)).toBeVisible();
  });

  it("with limits on, offers the choice and saves it, and says nothing of them being off", async () => {
    setup(true);
    await using _screen = await render(setting());
    await pick("Twice the usual (10M units a day)");
    await expect
      .element(page.getByRole("combobox", { name: "Daily limit" }))
      .toHaveTextContent("Twice the usual (10M units a day)");
    expect(host.calls).toEqual([{ leadUnits: 10_000_000, workerUnits: 12_000_000 }]);
    expect(page.getByText(OFF).elements()).toHaveLength(0);
  });

  it("asks once before No limit, keeps today's use in view, and sets a limit again at once", async () => {
    setup();
    await using _screen = await render(setting());
    const trigger = page.getByRole("combobox", { name: "Daily limit" });
    await expect.element(trigger).toHaveTextContent("The usual (5M units a day)");

    await pick("No limit");
    const ask = page.getByRole("alertdialog");
    await expect
      .element(ask.getByText(/^With no limit, Avalon Flow never pauses agents for cost\./))
      .toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Cancel" }));
    await expect.element(ask).not.toBeInTheDocument();
    expect(host.calls).toEqual([]);

    await pick("No limit");
    await userEvent.click(page.getByRole("button", { name: "Set no limit" }));
    await expect.element(trigger).toHaveTextContent("No limit");
    expect(host.calls).toEqual([{ leadUnits: null, workerUnits: null, teammateUnits: null }]);
    await expect
      .element(page.getByText("Used today: agents 2.5M units, tasks they started 40k units"))
      .toBeVisible();

    await pick("Twice the usual (10M units a day)");
    await expect.element(trigger).toHaveTextContent("Twice the usual (10M units a day)");
    expect(page.getByRole("alertdialog").elements()).toHaveLength(0);
    expect(host.calls.at(-1)).toEqual({
      leadUnits: 10_000_000,
      workerUnits: 12_000_000,
      teammateUnits: null,
    });
  });
});
