import "~/index.css";

import { AuthStandardClientScopes } from "@t3tools/contracts/auth";
import { AvalonOrgId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import type { AvalonPersonDevice } from "@t3tools/contracts/avalonPeople";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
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
  /** The scopes each pairing link the owner made asked for. */
  pairings: [] as Array<ReadonlyArray<string> | undefined>,
  /** The owner's recovery code, as the host reads it. */
  code: null as { readonly madeAt: string; readonly usedAt: string | null } | null,
  /** Whether the session holds every scope a pairing link hands out, besides access:write. */
  fullGrant: true,
  /** How long the host's pairing link lives. */
  linkLifeMs: 5 * 60_000,
}));

vi.mock("../state/session", async (importOriginal) => {
  const Option = await import("effect/Option");
  return {
    ...(await importOriginal<typeof import("../state/session")>()),
    useEnvironmentScope: () => host.scope,
    useEnvironmentSessionState: () => ({
      data: {
        authenticated: true,
        scopes: host.fullGrant
          ? [...(host.scope ? ["access:write"] : []), ...AuthStandardClientScopes]
          : ["orchestration:read", ...(host.scope ? ["access:write"] : [])],
      },
      hasError: false,
      isPending: false,
    }),
    usePreparedConnection: () => Option.some({ httpBaseUrl: "http://192.168.1.20:3773" }),
  };
});

vi.mock("../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  return {
    useAtomCommand:
      (command: { readonly label: string }) =>
      async ({
        input,
      }: {
        readonly input: {
          readonly sessionId?: string;
          readonly keptOutSince?: number;
          readonly scopes?: ReadonlyArray<string>;
        };
      }) => {
        if (command.label === "environment-data:server:auth-create-pairing-credential") {
          host.pairings.push(input.scopes);
          const DateTime = await import("effect/DateTime");
          return AsyncResult.success({
            id: "pairing-1",
            credential: "invented-pairing-token",
            expiresAt: DateTime.makeUnsafe(Date.now() + host.linkLifeMs),
          });
        }
        if (command.label === "avalon:device:let-back-in") {
          host.letIn.push(input.sessionId ?? "");
          host.letInSince.push(input.keptOutSince);
          if (host.letInAnswer === "refused")
            return AsyncResult.failure(
              Cause.fail(
                new AvalonChatError({
                  reason: "not_allowed",
                  message: "This device can't let other devices back in.",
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
        if (command.label !== "avalon:device:remove") return AsyncResult.success({});
        host.removes.push(input.sessionId ?? "");
        return host.refuseRemove
          ? AsyncResult.failure(
              Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "Refused." })),
            )
          : AsyncResult.success({});
      },
  };
});

vi.mock("./avalonClient", async (importOriginal) => {
  const real = await importOriginal<typeof import("./avalonClient")>();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const devices = Atom.make(() =>
    host.devices === null
      ? AsyncResult.initial(true)
      : host.devices === "refused" || host.devices === "failed"
        ? AsyncResult.failure(
            Cause.fail(
              host.devices === "refused"
                ? new AvalonChatError({ reason: "not_allowed", message: "Refused." })
                : new AvalonChatError({
                    reason: "unavailable",
                    message: "The host didn't answer.",
                  }),
            ),
          )
        : AsyncResult.success({ devices: host.devices }),
  );
  const mayLetIn = Atom.make(() => host.mayLetIn);
  const code = Atom.make(() => AsyncResult.success({ code: host.code }));
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      devices: () => devices,
      recoveryCode: () => code,
      deviceLetBackIn: { ...real.avalonClient.deviceLetBackIn, permissionAtom: () => mayLetIn },
    },
  };
});

import { render } from "../../test/render";
import { AppAtomRegistryProvider, appAtomRegistry } from "../rpc/atomRegistry";
import { avalonClient } from "./avalonClient";
import { AvalonMyDevices, AvalonOwnerSignOut } from "./AvalonDevices";

const target = {
  environmentId: EnvironmentId.make("env-1"),
  orgId: AvalonOrgId.make("org-1"),
  personId: AvalonPersonId.make("p-owner"),
};

const device = (sessionId: string, label: string, over: Partial<AvalonPersonDevice> = {}) =>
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
  }) as AvalonPersonDevice;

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
    pairings: [],
    code: null,
    fullGrant: true,
    linkLifeMs: 5 * 60_000,
    ...over,
  });
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonMyDevices {...target} owner />
  </AppAtomRegistryProvider>
);

describe("the owner's own devices", () => {
  it("offers Remove with the access-write scope, never on this browser, and names what it signs out", async () => {
    setup({ scope: true });
    await using _screen = await render(screen());
    await expect.element(page.getByText(/^This browser · /)).toBeVisible();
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

  it("links a device with a pairing link of the standard grant", async () => {
    setup({ scope: true });
    using write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Link a device" }));
    await expect.poll(() => host.pairings).toHaveLength(1);
    expect([...(host.pairings[0] ?? [])].toSorted()).toEqual(
      [...AuthStandardClientScopes].toSorted(),
    );
    const dialog = page.getByRole("dialog");
    // The owner's link lives five minutes: a fresh one never reads six.
    await expect
      .element(dialog.getByText(/^Works once, until .*\(5 minutes left\)\.$/))
      .toBeVisible();
    // A pairing link replaces no earlier one, so the dialog doesn't say it does.
    await expect.element(dialog.getByText(/cancels this one/)).not.toBeInTheDocument();
    await userEvent.click(dialog.getByRole("button", { name: "Copy link" }));
    expect(write).toHaveBeenCalledWith(
      "http://192.168.1.20:3773/pair#token=invented-pairing-token",
    );
  });

  it("says a link ran out when it does, not at the next minute", async () => {
    setup({ scope: true, linkLifeMs: 1_200 });
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Link a device" }));
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText(/1 minute left/)).toBeVisible();
    await expect
      .element(dialog.getByText("This link has run out. Make a new one for the device."), {
        timeout: 3_000,
      })
      .toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Copy link" })).not.toBeInTheDocument();
  });

  it("names the owner's device that joined with the link once the list shows it", async () => {
    setup({ scope: true });
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Link a device" }));
    await expect.element(page.getByRole("dialog").getByText(/^Works once/)).toBeVisible();
    host.devices = [...(host.devices as Array<unknown>), device("s-new", "New invented laptop")];
    appAtomRegistry.refresh(avalonClient.devices({} as never));
    await expect
      .element(page.getByText("New invented laptop is linked and signed in as you."))
      .toBeVisible();
  });

  it("offers no link to a session that couldn't hand out the owner's grant", async () => {
    setup({ scope: true, fullGrant: false });
    await using _screen = await render(screen());
    await expect.element(page.getByText(/^This browser · /)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Link a device" }))
      .not.toBeInTheDocument();
  });

  it("without the scope, lists them read-only and says where they are managed", async () => {
    setup({ scope: false });
    await using _screen = await render(screen());
    await expect.element(page.getByText("Rhea's invented phone")).toBeVisible();
    await expect.element(page.getByRole("button", { name: /^Remove / })).not.toBeInTheDocument();
    await expect
      .element(page.getByRole("button", { name: "Link a device" }))
      .not.toBeInTheDocument();
    await expect.element(page.getByText(/use Sharing & access in Settings/)).toBeVisible();
  });

  it("shows a refused list as a refusal, not as a failed load", async () => {
    setup({ devices: "refused" });
    await using _screen = await render(screen());
    await expect.element(page.getByRole("alert")).toHaveTextContent("You can't do that here.");
    await expect.element(page.getByText(/Couldn't load devices/)).not.toBeInTheDocument();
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
  const owned = screen;

  it("shows under Your devices as kept out, with one action that lets it back in", async () => {
    setup({ devices: blocked() });
    await using _screen = await render(owned());
    await expect.element(page.getByText("Your devices")).toBeVisible();
    await expect.element(page.getByText(/^This browser · /)).toBeVisible();
    await expect
      .element(
        page.getByText(
          "Signed out on purpose. It can't sign in again until you let it back in. If it's still signed in to your Avalon Flow account, letting it back in lets it sign in again without a new link.",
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
          "It can link again with a new device link. If it's still signed in to your Avalon Flow account, it can also sign in again there without one, right away.",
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
      .element(page.getByText("It can sign in again now: link it the usual way."))
      .toBeVisible();
  });

  it("tells a session that may not let devices in who can, and offers it nothing", async () => {
    setup({ devices: blocked(), mayLetIn: false });
    await using _screen = await render(owned());
    await expect
      .element(
        page.getByText(
          "Signed out on purpose. Ask the owner, or use a device that can manage access, to let it back in.",
        ),
      )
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
    await expect
      .element(
        page.getByText(
          "Couldn't load devices. Avalon Flow isn't answering right now. Try again in a moment.",
        ),
      )
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("a teammate's own list never offers it", async () => {
    setup({ devices: blocked() });
    await using _mine = await render(
      <AppAtomRegistryProvider>
        <AvalonMyDevices {...target} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByText(/^This browser · /)).toBeVisible();
    await expect.element(page.getByText(/^Signed out on purpose\./)).not.toBeInTheDocument();
  });

  it("says what is true when nothing was kept out, and shows a refusal in the host's words", async () => {
    setup({ devices: blocked(), letInAnswer: "notKeptOut" });
    {
      await using _screen = await render(owned());
      await letBackIn();
      await expect
        .element(page.getByText("It isn't kept out, so you can already link it the usual way."))
        .toBeVisible();
      await expect.element(page.getByText(/It can sign in again now/)).not.toBeInTheDocument();
    }
    setup({ devices: blocked(), letInAnswer: "refused" });
    await using _screen = await render(owned());
    await letBackIn();
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("This device can't let other devices back in.");
    // A refused press keeps the row, so it can be pressed again.
    await expect
      .element(page.getByRole("button", { name: "Let back in Rhea's invented phone" }))
      .toBeVisible();
  });
});

describe("the owner's Sign out of this browser", () => {
  const signOuts: Array<string> = [];
  const signOut = (answer: boolean) => (
    <AppAtomRegistryProvider>
      <AvalonOwnerSignOut
        {...target}
        onSignOut={async () => {
          signOuts.push("signed out");
          return answer;
        }}
      />
    </AppAtomRegistryProvider>
  );
  const ask = async () => {
    await userEvent.click(page.getByRole("button", { name: "Sign out" }));
    return page.getByRole("alertdialog");
  };
  const only = () => [device("s-this", "Studio laptop", { current: true, removable: false })];

  it("on the last device says how to get back in without a recovery code, and signs out only once confirmed", async () => {
    setup({ devices: only() });
    signOuts.length = 0;
    await using _screen = await render(signOut(true));
    await expect.element(page.getByText("Sign out of this browser", { exact: true })).toBeVisible();
    const confirm = await ask();
    await expect.element(confirm.getByText("Sign out of this browser?")).toBeVisible();
    await expect
      .element(
        confirm.getByText(
          "This is the last device signed in as you. To come back, you'll need a new device link from Avalon Flow's computer, or a recovery code made first.",
        ),
      )
      .toBeVisible();
    await userEvent.click(confirm.getByRole("button", { name: "Cancel" }));
    await expect.element(page.getByRole("alertdialog")).not.toBeInTheDocument();
    expect(signOuts).toEqual([]);
    await userEvent.click((await ask()).getByRole("button", { name: "Sign out" }));
    await expect.poll(() => signOuts).toEqual(["signed out"]);
  });

  it("on the last device names an unused recovery code, and not a spent one", async () => {
    setup({ devices: only(), code: { madeAt: "2026-12-01T09:00:00.000Z", usedAt: null } });
    {
      await using _screen = await render(signOut(true));
      await expect
        .element((await ask()).getByText(/use your recovery code, or a new device link/))
        .toBeVisible();
    }
    setup({
      devices: only(),
      code: { madeAt: "2026-12-01T09:00:00.000Z", usedAt: "2026-12-02T09:00:00.000Z" },
    });
    await using _screen = await render(signOut(true));
    await expect.element((await ask()).getByText(/or a recovery code made first/)).toBeVisible();
  });

  it("says the other devices stay signed in when one is, and a removed one doesn't count", async () => {
    setup({});
    {
      await using _screen = await render(signOut(true));
      await expect
        .element((await ask()).getByText("You stay signed in on 1 other device."))
        .toBeVisible();
    }
    setup({
      devices: [
        ...only(),
        device("s-gone", "Old tablet", { revokedAt: "2026-12-05T09:00:00.000Z" }),
      ],
    });
    await using _screen = await render(signOut(true));
    await expect.element((await ask()).getByText(/This is the last device/)).toBeVisible();
  });

  it("says nothing changed when the host didn't sign it out, and isn't offered without the scope", async () => {
    setup({});
    {
      await using _screen = await render(signOut(false));
      await userEvent.click((await ask()).getByRole("button", { name: "Sign out" }));
      await expect.element(page.getByText("Couldn't sign out. Nothing changed.")).toBeVisible();
    }
    setup({ scope: false });
    await using _screen = await render(signOut(true));
    await expect
      .element(page.getByText("Sign out of this browser", { exact: true }))
      .not.toBeInTheDocument();
  });
});
