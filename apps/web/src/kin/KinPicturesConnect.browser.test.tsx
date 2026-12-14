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
  connected: true,
  viewer: "owner" as "owner" | "co_owner",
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
    makeKinLimitsOffHooks: () => ({ useKinLimitsOffLines: () => kinLimitsOffLines(host.viewer) }),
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
    connected: host.connected,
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
const WHERE = "To turn them on, ask whoever set up Avalon Flow's computer.";

const INTRO_ON =
  "Agents make photo-like pictures with a service you pay for when anyone asks in a chat, and each counts toward the monthly limit. Without a key, agents still design posters, quote cards and infographics.";
const INTRO_OFF =
  "Agents make photo-like pictures with a service you pay for when anyone asks in a chat. Without a key, agents still design posters, quote cards and infographics.";

function setup(
  limitsOn: boolean,
  {
    viewer = "owner",
    connected = true,
  }: { viewer?: "owner" | "co_owner"; connected?: boolean } = {},
) {
  host.limit = 50;
  host.limitsOn = limitsOn;
  host.viewer = viewer;
  host.connected = connected;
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
    await expect.element(page.getByText(INTRO_OFF)).toBeVisible();
    expect(page.getByText(INTRO_ON).elements()).toHaveLength(0);
    expect(page.getByRole("combobox", { name: "Monthly limit" }).elements()).toHaveLength(0);
  });

  it("tells a co-owner limits are off, but not where they are switched on", async () => {
    setup(false, { viewer: "co_owner" });
    await using _screen = await render(section());
    await expect.element(page.getByText(OFF)).toBeVisible();
    expect(page.getByText(WHERE).elements()).toHaveLength(0);
    await expect.element(page.getByText("12 this month", { exact: true })).toBeVisible();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])(
    "the first key's dialog offers a monthly limit only with limits on (%s)",
    async (on, fields) => {
      setup(on, { connected: false });
      await using _screen = await render(section());
      await userEvent.click(page.getByRole("button", { name: "Connect" }));
      const dialog = page.getByRole("dialog");
      await expect.element(dialog.getByText("Make a key and copy it")).toBeVisible();
      expect(dialog.getByRole("combobox").elements()).toHaveLength(fields);
      await expect.element(page.getByText(on ? INTRO_ON : INTRO_OFF)).toBeVisible();
    },
  );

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
    await expect.element(page.getByText(INTRO_ON)).toBeVisible();
  });
});
