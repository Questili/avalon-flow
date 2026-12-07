import type { EnvironmentId, KinOrgId, KinPicturesSetInput } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinPicturesConnect } from "./KinPicturesConnect";

const host = vi.hoisted(() => ({
  limit: 50 as number | null,
  limitsOn: true,
  calls: [] as Array<KinPicturesSetInput["monthlyLimit"]>,
  show: () => {},
}));

vi.mock(import("./useKinOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useKinOwnerLevel: () => true,
}));

// Only who is looking is set here; the lines are the shared ones.
vi.mock("@t3tools/client-runtime/kin/react/kinLimitsOffHooks", async () => {
  const { kinLimitsOffLines } = await import("@t3tools/client-runtime/kin/kinLimitsOff");
  return {
    makeKinLimitsOffHooks: () => ({ useKinLimitsOffLines: () => kinLimitsOffLines("owner") }),
  };
});

vi.mock(import("./kinClient"), async (importOriginal) => {
  const real = await importOriginal();
  const { Atom: A, AsyncResult: R } = await import("effect/reactivity");
  const { sync } = await import("effect/Effect");
  const { appAtomRegistry: registry } = await import("../rpc/atomRegistry");
  const { KinOrgId: OrgId } = await import("@t3tools/contracts");
  const view = () => ({
    orgId: OrgId.make("org-1"),
    vendor: { label: "Invented Pictures", keyUrl: "https://pictures.example/keys" },
    connected: true,
    savedAt: "2026-11-19T10:00:00.000Z",
    model: "invented-image-1",
    monthlyLimit: host.limit,
    usedThisMonth: 12,
    unclearThisMonth: 0,
    resetsOn: "2026-12-01",
    limitsOn: host.limitsOn,
  });
  const read = A.make(() => R.success(view())).pipe(A.keepAlive);
  host.show = () => registry.refresh(read);
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      pictures: () => read,
      picturesSet: {
        ...real.kinClient.picturesSet,
        run: (_registry: unknown, { input }: { readonly input: KinPicturesSetInput }) =>
          sync(() => {
            host.calls.push(input.monthlyLimit);
            if (input.monthlyLimit !== undefined) host.limit = input.monthlyLimit;
            return view();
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

const OFF = "Limits are switched off on Avalon Flow's computer.";
const WHERE = "Turn them on in that computer's settings file.";

function setup(limitsOn: boolean) {
  host.limit = 50;
  host.limitsOn = limitsOn;
  host.calls.length = 0;
  host.show();
}

const section = () => (
  <AppAtomRegistryProvider>
    <KinPicturesConnect environmentId={"env-1" as EnvironmentId} orgId={"org-1" as KinOrgId} />
  </AppAtomRegistryProvider>
);

describe("Settings → Connections → Pictures: monthly limit", () => {
  it("while the host switches limits off, says so where the choice was and keeps the count", async () => {
    setup(false);
    await using _screen = await render(section());
    await expect.element(page.getByText(OFF)).toBeVisible();
    await expect.element(page.getByText(WHERE)).toBeVisible();
    await expect.element(page.getByText("12 this month", { exact: true })).toBeVisible();
    expect(page.getByRole("combobox", { name: "Monthly limit" }).elements()).toHaveLength(0);
  });

  it("with limits on, offers the choice and saves it", async () => {
    setup(true);
    await using _screen = await render(section());
    const trigger = page.getByRole("combobox", { name: "Monthly limit" });
    await expect.element(trigger).toHaveTextContent("50 pictures a month");
    await userEvent.click(trigger);
    await userEvent.click(page.getByRole("option", { name: "100 pictures a month" }));
    await expect.element(trigger).toHaveTextContent("100 pictures a month");
    expect(host.calls).toEqual([100]);
    expect(page.getByText(OFF).elements()).toHaveLength(0);
  });
});
