import "~/index.css";

import { EnvironmentId, KinOrgId, KinPersonId, type KinPersonDevice } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const host = vi.hoisted(() => ({
  devices: null as ReadonlyArray<unknown> | "refused" | "failed" | null,
  scope: true,
  removes: [] as string[],
  refuseRemove: false,
  mayLetIn: true,
  letIn: [] as string[],
  /** The sign-out each press named. */
  letInSince: [] as Array<number | undefined>,
  /** How the host answers Let back in. */
  letInAnswer: "lifted" as "lifted" | "notKeptOut" | "refused",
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
      async ({
        input,
      }: {
        readonly input: { readonly sessionId?: string; readonly keptOutSince?: number };
      }) => {
        if (command.label === "kin:device:let-back-in") {
          host.letIn.push(input.sessionId ?? "");
          host.letInSince.push(input.keptOutSince);
          if (host.letInAnswer === "refused")
            return AsyncResult.failure(
              Cause.fail(
                new KinChatError({
                  reason: "not_allowed",
                  message: "This session cannot let devices back in.",
                }),
              ),
            );
          if (host.letInAnswer === "notKeptOut") return AsyncResult.success({ letBackIn: false });
          // Let back in: the list reads it as signed out, no longer kept out.
          if (Array.isArray(host.devices))
            host.devices = host.devices.map((one) =>
              (one as { sessionId: string }).sessionId === input.sessionId
                ? { ...(one as object), blocked: undefined }
                : one,
            );
          return AsyncResult.success({ letBackIn: true });
        }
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
      : host.devices === "refused" || host.devices === "failed"
        ? AsyncResult.failure(
            Cause.fail(
              host.devices === "refused"
                ? new KinChatError({ reason: "not_allowed", message: "Refused." })
                : new KinChatError({ reason: "unavailable", message: "The host didn't answer." }),
            ),
          )
        : AsyncResult.success({ devices: host.devices }),
  );
  const mayLetIn = Atom.make(() => host.mayLetIn);
  return {
    ...real,
    kinClient: {
      ...real.kinClient,
      devices: () => devices,
      deviceLetBackIn: { ...real.kinClient.deviceLetBackIn, permissionAtom: () => mayLetIn },
    },
  };
});

import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { KinMyBlockedDevices, KinMyDevices } from "./KinDevices";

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
    mayLetIn: true,
    letIn: [],
    letInSince: [],
    letInAnswer: "lifted",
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

describe("the owner's own device signed out on purpose", () => {
  const blocked = () => [
    device("s-this", "Studio laptop", { current: true, removable: false }),
    device("s-phone", "Rhea's invented phone", {
      revokedAt: "2026-12-06T09:00:00.000Z",
      removable: false,
      blocked: true,
      keptOutSince: 1_765_011_600_000,
    }),
  ];
  /** Let back in on the row, then the confirm's own Let back in. */
  const letBackIn = async () => {
    await userEvent.click(page.getByRole("button", { name: "Let back in Rhea's invented phone" }));
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Let back in" }),
    );
  };
  const owned = () => (
    <AppAtomRegistryProvider>
      <KinMyBlockedDevices {...target} />
    </AppAtomRegistryProvider>
  );

  it("shows under Your devices as kept out, with one action that lets it back in", async () => {
    setup({ devices: blocked() });
    await using _screen = await render(owned());
    await expect.element(page.getByText("Your devices")).toBeVisible();
    await expect.element(page.getByText("Studio laptop")).not.toBeInTheDocument();
    await expect
      .element(
        page.getByText(
          "Signed out on purpose. It can't sign in again until you let it back in. If it's still signed in to your T3 Connect account, letting it back in lets it sign in again without a new link.",
        ),
      )
      .toBeVisible();
    // It asks first, saying what the press does and that T3 Connect can sign it straight in.
    await userEvent.click(page.getByRole("button", { name: "Let back in Rhea's invented phone" }));
    const confirm = page.getByRole("alertdialog");
    await expect.element(confirm.getByText("Let Rhea's invented phone back in?")).toBeVisible();
    await expect
      .element(
        confirm.getByText(
          "It can link again with a new device link. If it's still signed in to your T3 Connect account, it can also sign in again there without one, right away.",
        ),
      )
      .toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(host.letIn).toEqual([]);
    await letBackIn();
    await expect.poll(() => host.letIn).toEqual(["s-phone"]);
    // The press names the sign-out its row was shown for, so a newer one is never lifted.
    expect(host.letInSince).toEqual([1_765_011_600_000]);
    // The row goes once it is let back in; what happened stays said.
    await expect
      .element(page.getByRole("button", { name: /^Let back in/ }))
      .not.toBeInTheDocument();
    await expect
      .element(page.getByText("It can sign in again now: pair it the usual way."))
      .toBeVisible();
  });

  it("tells a session that may not let devices in who can, and offers it nothing", async () => {
    setup({ devices: blocked(), mayLetIn: false });
    await using _screen = await render(owned());
    await expect
      .element(page.getByText("Signed out on purpose. Only the owner can let it back in."))
      .toBeVisible();
    await expect.element(page.getByText(/until you let it back in/)).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: /^Let back in/ }))
      .not.toBeInTheDocument();
  });

  it("says so when the list fails to load, with a way to try again", async () => {
    setup({ devices: "failed" });
    await using _screen = await render(owned());
    await expect.element(page.getByText("Your devices")).toBeVisible();
    await expect.element(page.getByText("Couldn't load devices")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("shows a refused list in the host's words, with no Try again", async () => {
    setup({ devices: "refused" });
    await using _screen = await render(owned());
    await expect.element(page.getByText("Your devices")).toBeVisible();
    await expect.element(page.getByRole("alert")).toHaveTextContent("Refused.");
    await expect.element(page.getByText("Couldn't load devices")).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("shows nothing while no device is kept out, and a teammate's own list never offers it", async () => {
    setup({});
    await using _screen = await render(owned());
    await expect.element(page.getByText("Your devices")).not.toBeInTheDocument();
    setup({ devices: blocked() });
    await using _mine = await render(screen());
    await expect.element(page.getByText(/^Signed out on purpose\./)).not.toBeInTheDocument();
  });

  it("says what is true when nothing was kept out, and shows a refusal in the host's words", async () => {
    setup({ devices: blocked(), letInAnswer: "notKeptOut" });
    {
      await using _screen = await render(owned());
      await letBackIn();
      await expect
        .element(page.getByText("It isn't kept out, so it can already pair the usual way."))
        .toBeVisible();
      await expect.element(page.getByText(/It can sign in again now/)).not.toBeInTheDocument();
    }
    setup({ devices: blocked(), letInAnswer: "refused" });
    await using _screen = await render(owned());
    await letBackIn();
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("This session cannot let devices back in.");
    // A refused press keeps the row, so it can be pressed again.
    await expect
      .element(page.getByRole("button", { name: "Let back in Rhea's invented phone" }))
      .toBeVisible();
  });
});
