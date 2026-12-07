import "~/index.css";

import { EnvironmentId, KinOrgId, KinPersonId, type KinPersonDevice } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  devices: null as ReadonlyArray<unknown> | "refused" | null,
  scope: true,
  removes: [] as string[],
  refuseRemove: false,
}));

vi.mock("../state/session", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../state/session")>()),
  useEnvironmentScope: () => host.scope,
}));

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async ({ input }: { readonly input: { readonly sessionId?: string } }) => {
        if (command.label !== "kin:device:remove") return AsyncResult.success({});
        host.removes.push(input.sessionId ?? "");
        return host.refuseRemove
          ? AsyncResult.failure(
              Cause.fail(new KinChatError({ reason: "not_allowed", message: "Refused." })),
            )
          : AsyncResult.success({});
      },
  };
});

vi.mock("./kinClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./kinClient")>();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  const devices = Atom.make(() =>
    host.devices === null
      ? AsyncResult.initial(true)
      : host.devices === "refused"
        ? AsyncResult.failure(
            Cause.fail(new KinChatError({ reason: "not_allowed", message: "Refused." })),
          )
        : AsyncResult.success({ devices: host.devices }),
  );
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      devices: () => devices,
    },
  };
});

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinMyDevices } from "./KinDevices";

const target = {
  environmentId: EnvironmentId.make("env-1"),
  orgId: KinOrgId.make("org-1"),
  personId: KinPersonId.make("p-owner"),
};

const device = (sessionId: string, label: string, over: Partial<KinPersonDevice> = {}) =>
  ({
    sessionId,
    label,
    deviceType: "Phone",
    boundAt: "2026-12-01T09:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    revokedAt: null,
    lastConnectedAt: "2026-12-07T09:00:00.000Z",
    removable: true,
    ...over,
  }) as KinPersonDevice;

function setup(over: Partial<typeof host>) {
  Object.assign(host, {
    devices: [
      device("s-this", "Studio laptop", { current: true, removable: false }),
      device("s-phone", "Rhea's invented phone"),
    ],
    scope: true,
    removes: [],
    refuseRemove: false,
    ...over,
  });
}

const screen = () => (
  <AppAtomRegistryProvider>
    <KinMyDevices {...target} owner />
  </AppAtomRegistryProvider>
);

describe("the owner's own devices", () => {
  it("offers Remove with the access-write scope, never on this browser, and names what it signs out", async () => {
    setup({ scope: true });
    await using _screen = await render(screen());
    await expect.element(page.getByText(/^This browser · /)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Link a device" }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Remove Studio laptop" }))
      .not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Remove Rhea's invented phone" }));
    const confirm = page.getByRole("alertdialog");
    await expect.element(confirm.getByText("Remove Rhea's invented phone?")).toBeVisible();
    await expect.element(confirm.getByText(/signed out right away/)).toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Remove" }));
    await expect.poll(() => host.removes).toEqual(["s-phone"]);
  });

  it("without the scope, lists them read-only and says where they are managed", async () => {
    setup({ scope: false });
    await using _screen = await render(screen());
    await expect.element(page.getByText("Rhea's invented phone")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
    await expect.element(page.getByText(/use Sharing & access in Settings/)).toBeVisible();
  });

  it("shows a refused list as a refusal, not as a failed load", async () => {
    setup({ devices: "refused" });
    await using _screen = await render(screen());
    await expect.element(page.getByRole("alert")).toHaveTextContent("Refused.");
    await expect.element(page.getByText("Couldn't load devices")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("shows a refused Remove in the owner's words", async () => {
    setup({ refuseRemove: true });
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Remove Rhea's invented phone" }));
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Remove" }));
    await expect.element(page.getByText(/isn't allowed to remove your devices/)).toBeVisible();
  });
});
