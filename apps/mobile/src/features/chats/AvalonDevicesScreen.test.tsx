import type { AvalonPersonDevice } from "@t3tools/contracts/avalonPeople";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const host = vi.hoisted(() => ({
  devices: [] as Array<unknown> | "failed",
  allowed: true,
  /** Whether this session holds access:write, which an owner's removals need. */
  managesAccess: true,
  /** The owner's pairing link the host makes. */
  pairing: null as null | { id: string; credential: string; expiresAt: unknown },
  /** Recovery code query & permission state for Your devices tests. */
  canMakeRecovery: false,
  recoveryQuery: "none" as "none" | "failed",
  recoveryMade: "AAAA-BBBB-CCCC-DDDD",
  /** Set when the host waits to hear that the code arrived. */
  recoveryUnseenUntil: undefined as string | undefined,
  /** Whether the host answers that it heard; it stays silent otherwise. */
  hearsArrival: true,
  recoveryRefreshCount: 0,
  recoveryDeferred: null as null | { resolve: (value: unknown) => void },
  pairingDeferred: null as null | { resolve: (value: unknown) => void },
  platformOs: "ios" as "ios" | "android",
  shareAction: "sharedAction" as "sharedAction" | "dismissedAction",
  copySucceeds: true,
  preventEnabled: false,
  preventHandler: null as ((event: { readonly data: { readonly action: unknown } }) => void) | null,
  dispatched: [] as Array<unknown>,
  /** Bumped when the host's list changes, so every reader draws it again. */
  version: 0,
  listeners: new Set<() => void>(),
  letIn: [] as Array<unknown>,
  /** The confirms asked, newest last; a test answers one by calling its onConfirm. */
  asked: [] as Array<{
    readonly title: string;
    readonly message: string;
    readonly confirmText: string;
    readonly onConfirm: () => void;
  }>,
  /** How the host answers Let back in. */
  answer: "lifted" as "lifted" | "notKeptOut" | "refused",
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return host.platformOs;
    },
  },
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children, onPress, accessibilityLabel, disabled }: Props) => (
    <button
      type="button"
      aria-label={accessibilityLabel as string | undefined}
      disabled={disabled === true}
      onClick={onPress as () => void}
    >
      {children}
    </button>
  ),
  ActivityIndicator: () => null,
  Share: {
    sharedAction: "sharedAction",
    dismissedAction: "dismissedAction",
    share: async () => ({ action: host.shareAction }),
  },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    goBack: () => {
      const action = { type: "GO_BACK" };
      if (host.preventEnabled && host.preventHandler !== null) {
        host.preventHandler({ data: { action } });
      } else {
        host.dispatched.push(action);
      }
    },
    dispatch: (action: unknown) => {
      host.dispatched.push(action);
    },
  }),
  usePreventRemove: (
    enabled: boolean,
    handler: (event: { readonly data: { readonly action: unknown } }) => void,
  ) => {
    host.preventEnabled = enabled;
    host.preventHandler = handler;
  },
}));
vi.mock("gt-react-native", async () => {
  const { mSource, msg } =
    await vi.importActual<typeof import("gt-react-native")>("gt-react-native");
  return {
    msg,
    useMessages: () => mSource,
    // Tests precompute each message, so gt is handed its English as `$_tree`.
    useGT: () => (message: { readonly $_tree: string }) => message.$_tree,
  };
});
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const Option = await import("effect/Option");
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    host.listeners.add(listener);
    return () => host.listeners.delete(listener);
  };
  const read = (atom: unknown) =>
    atom === "recovery-perm"
      ? host.canMakeRecovery
      : atom === "recovery-code"
        ? host.recoveryQuery === "failed"
          ? AsyncResult.failure(
              Cause.fail(
                new AvalonChatError({
                  reason: "unavailable",
                  message: "The host didn't answer.",
                }),
              ),
            )
          : AsyncResult.success({ code: null })
        : atom === "connection"
          ? Option.some({ httpBaseUrl: "http://192.168.1.4:3773" })
          : atom !== "devices"
            ? host.allowed
            : host.devices === "failed"
              ? AsyncResult.failure(
                  Cause.fail(
                    new AvalonChatError({
                      reason: "unavailable",
                      message: "The host didn't answer.",
                    }),
                  ),
                )
              : AsyncResult.success({ devices: host.devices });
  return {
    useAtomValue: (atom: unknown) => {
      useSyncExternalStore(subscribe, () => host.version);
      return read(atom);
    },
    useAtomRefresh: (atom: unknown) => () => {
      if (atom === "recovery-code") host.recoveryRefreshCount += 1;
    },
  };
});
vi.mock("./state/avalonHookApp", () => ({
  avalonHookApp: {
    avalonClient: { received: {} },
    useAtomCommand: () => () =>
      host.hearsArrival
        ? Promise.resolve({ _tag: "Success", value: { works: true } })
        : new Promise(() => {}),
  },
}));
vi.mock("./state/avalonClient", () => ({
  avalonClient: {
    devices: () => "devices",
    deviceLetBackIn: { label: "let-back-in", permissionAtom: () => "let-back-in" },
    deviceRemove: { label: "remove" },
    recoveryCode: () => "recovery-code",
    recoveryCodeMake: { label: "recovery-make", permissionAtom: () => "recovery-perm" },
    recoveryCodeRemove: { label: "recovery-remove" },
  },
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts/avalonChat");
  const real = await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>();
  return {
    runAtomCommand: async (_registry: unknown, command: { label: string }, request: unknown) => {
      if (command.label === "pair") {
        if (host.pairingDeferred !== null) {
          const deferred = host.pairingDeferred;
          return new Promise((resolve) => {
            deferred.resolve = (value) => resolve(AsyncResult.success(value));
          });
        }
        return AsyncResult.success(host.pairing);
      }
      if (command.label === "recovery-make") {
        if (host.recoveryDeferred !== null) {
          const deferred = host.recoveryDeferred;
          return new Promise((resolve) => {
            deferred.resolve = (value) => resolve(AsyncResult.success(value));
          });
        }
        return AsyncResult.success({
          code: host.recoveryMade,
          madeAt: "2026-12-08T09:00:00.000Z",
          unseenUntil: host.recoveryUnseenUntil,
        });
      }
      if (command.label === "let-back-in") host.letIn.push(request);
      if (host.answer === "refused")
        return AsyncResult.failure(
          Cause.fail(
            new AvalonChatError({
              reason: "not_allowed",
              message: "This session cannot let devices back in.",
            }),
          ),
        );
      return AsyncResult.success({ letBackIn: host.answer === "lifted" });
    },
    squashAtomCommandFailure: real.squashAtomCommandFailure,
  };
});
vi.mock("./state/avalonChatOnly", () => ({
  useAvalonPublicUrl: () => undefined,
  useChatOnlyEnvironments: () => [],
  useAvalonOwnerMayLink: () => true,
}));
// The minute tick trails the real clock, as it does on a phone between ticks.
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => Date.parse("2026-12-08T09:00:00Z") }));
vi.mock("../../lib/copyTextWithHaptic", () => ({
  tryCopyTextWithHaptic: async () => host.copySucceeds,
}));
vi.mock("../../state/atom-registry", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return { appAtomRegistry: { get: () => AsyncResult.success({ devices: host.devices }) } };
});
vi.mock("../../state/session", () => ({
  environmentSession: { preparedConnectionValueAtom: () => "connection" },
  useEnvironmentScope: () => host.managesAccess,
}));
vi.mock("../../state/auth", () => ({
  authEnvironment: { createPairingCredential: { label: "pair" } },
}));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: ({ confirm }: { readonly confirm?: { label: string; onPress: () => void } }) =>
    confirm === undefined ? null : (
      <button type="button" aria-label={confirm.label} onClick={confirm.onPress} />
    ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({ label, onPress, disabled }: Props) => (
    <button
      type="button"
      aria-label={String(label)}
      disabled={disabled === true}
      onClick={onPress as () => void}
    >
      {String(label)}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  confirm: (request: (typeof host.asked)[number]) => host.asked.push(request),
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: ({ title }: Props) => <h2>{String(title)}</h2>,
}));
vi.mock("../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label, description, detail, accessibilityLabel, disabled, onPress }: Props) => (
    <button
      type="button"
      aria-label={String(accessibilityLabel ?? label)}
      disabled={disabled === true}
      onClick={onPress as () => void}
    >
      {String(label)} | {String(description)} | {String(detail ?? "")}
    </button>
  ),
}));
vi.mock("../../components/ui/ListSection", () => ({
  ListSection: ({ children, footer, title }: Props) => (
    <section>
      {title === undefined ? null : <h3>{String(title)}</h3>}
      {children}
      {footer === undefined ? null : <footer>{String(footer)}</footer>}
    </section>
  ),
}));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: Props) => <main>{children}</main>,
}));
vi.mock("./components/AvalonScrollView", () => ({
  AvalonScrollView: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("./components/AvalonQrCode", () => ({ AvalonQrCode: () => null }));

const { AvalonBlockedDevices, AvalonDeviceList, AvalonDevicesScreen } =
  await import("./AvalonDevicesScreen");

const screen = () => (
  <AvalonDevicesScreen
    route={{ params: { environmentId: "env-1", orgId: "org-1", personId: "p-owner" } } as never}
  />
);

const device = (sessionId: string, label: string, over: Partial<AvalonPersonDevice> = {}) =>
  ({
    sessionId,
    label,
    deviceType: "mobile",
    boundAt: "2026-12-01T09:00:00.000Z",
    expiresAt: "2099-01-01T00:00:00.000Z",
    revokedAt: null,
    lastConnectedAt: "2026-12-07T09:00:00.000Z",
    removable: true,
    ...over,
  }) as AvalonPersonDevice;

const target = { environmentId: "env-1", orgId: "org-1", personId: "p-owner" } as never;

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  host.devices = [
    device("s-tablet", "Studio tablet"),
    device("s-phone", "Rhea's invented phone", {
      revokedAt: "2026-12-06T09:00:00.000Z",
      removable: false,
      blocked: true,
      keptOutSince: 1_765_011_600_000,
    }),
  ];
  host.allowed = true;
  host.managesAccess = true;
  host.pairing = null;
  host.canMakeRecovery = false;
  host.recoveryQuery = "none";
  host.recoveryUnseenUntil = undefined;
  host.hearsArrival = true;
  host.recoveryRefreshCount = 0;
  host.recoveryDeferred = null;
  host.pairingDeferred = null;
  host.platformOs = "ios";
  host.shareAction = "sharedAction";
  host.copySucceeds = true;
  host.preventEnabled = false;
  host.preventHandler = null;
  host.dispatched.length = 0;
  host.letIn.length = 0;
  host.asked.length = 0;
  host.answer = "lifted";
});
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function render(view: ReactNode = <AvalonDeviceList target={target} self={false} />) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(view));
  unmount = () => act(async () => root.unmount());
  return container;
}

const button = (container: HTMLElement, name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

/** Let back in on the row, then yes on the confirm it asks. */
async function letBackIn(container: HTMLElement) {
  await act(async () => button(container, "Let back in Rhea's invented phone")?.click());
  await act(async () => host.asked.at(-1)?.onConfirm());
}

it("on a teammate's devices, shows a phone signed out on purpose with one action that lets it back in", async () => {
  const container = await render();
  const row = button(container, "Let back in Rhea's invented phone");
  expect(row?.textContent).toContain(
    "Signed out on purpose. It can't sign in again until you let it back in. If it's still signed in to your Avalon Flow account, letting it back in lets it sign in again without a new link.",
  );
  expect(row?.disabled).toBe(false);
  // The press only asks, saying what it does and that its account can sign it straight in.
  await act(async () => row?.click());
  expect(host.letIn).toEqual([]);
  expect(
    host.asked.map(({ title, message, confirmText }) => ({ title, message, confirmText })),
  ).toEqual([
    {
      title: "Let Rhea's invented phone back in?",
      message:
        "It can link again with a new device link. If it's still signed in to your Avalon Flow account, it can also sign in again there without one, right away.",
      confirmText: "Let back in",
    },
  ]);
  await act(async () => host.asked[0]?.onConfirm());
  // It names the sign-out its row was shown for, so a newer one is never lifted.
  expect(host.letIn).toEqual([
    {
      environmentId: "env-1",
      input: {
        orgId: "org-1",
        personId: "p-owner",
        sessionId: "s-phone",
        keptOutSince: 1_765_011_600_000,
      },
    },
  ]);
  expect([...container.querySelectorAll("footer")].map((f) => f.textContent)).toContain(
    "It can sign in again now: link it the usual way.",
  );
});

it("without leave to let devices in, still shows the blocked phone but offers no action", async () => {
  host.allowed = false;
  const container = await render();
  expect(button(container, "Let back in Rhea's invented phone")).toBeNull();
  const row = button(container, "Rhea's invented phone");
  expect(row?.textContent).toContain(
    "Signed out on purpose. Ask the owner, or use a device that can manage access, to let it back in.",
  );
  expect(row?.textContent).not.toContain("until you let it back in");
  expect(row?.disabled).toBe(true);
});

it("says what is true when nothing was kept out, and shows a refusal in the host's words", async () => {
  host.answer = "notKeptOut";
  let container = await render();
  await letBackIn(container);
  const footers = () => [...container.querySelectorAll("footer")].map((f) => f.textContent);
  expect(footers()).toContain("It isn't kept out, so you can already link it the usual way.");
  expect(footers()).not.toContain("It can sign in again now: link it the usual way.");
  await unmount?.();
  unmount = null;

  host.answer = "refused";
  container = await render();
  await letBackIn(container);
  expect(container.querySelector("[role=alert]")?.textContent).toBe(
    "This session cannot let devices back in.",
  );
  // A refused press keeps the row, so it can be pressed again.
  expect(button(container, "Let back in Rhea's invented phone")?.disabled).toBe(false);
});

it("shows the owner's own kept-out phone under Your devices, and nothing on a teammate's own list", async () => {
  let container = await render(<AvalonDeviceList target={target} self owner />);
  expect(container.textContent).toContain("Studio tablet");
  expect(button(container, "Let back in Rhea's invented phone")).not.toBeNull();
  await unmount?.();
  unmount = null;

  container = await render(<AvalonDeviceList target={target} self />);
  expect(container.textContent).toContain("Studio tablet");
  expect(container.textContent).not.toContain("Signed out on purpose");
});

it("says so when the owner's list fails to load, and stays out of a teammate's failed list", async () => {
  host.devices = "failed";
  let container = await render(<AvalonBlockedDevices target={target} title="Your devices" />);
  expect(container.querySelector("section h3")?.textContent).toBe("Your devices");
  expect(button(container, "Couldn't load devices. Try again.")).not.toBeNull();
  await unmount?.();
  unmount = null;

  // Under a teammate's list, that list says it once.
  container = await render();
  expect(
    container.querySelectorAll(`button[aria-label="Couldn't load devices. Try again."]`),
  ).toHaveLength(1);
});

it("on a session that doesn't manage access, lists the owner's devices without a Remove the host would refuse", async () => {
  let container = await render(screen());
  expect(button(container, "Remove Studio tablet")).not.toBeNull();
  await unmount?.();
  unmount = null;

  host.managesAccess = false;
  container = await render(screen());
  expect(container.textContent).toContain("Studio tablet");
  expect(button(container, "Remove Studio tablet")).toBeNull();
  expect(container.textContent).toContain("To remove one, use a device that can manage access.");
});

it("says the owner's new device is linked once a session it didn't know signs in", async () => {
  const DateTime = await import("effect/DateTime");
  host.devices = [device("s-tablet", "Studio tablet")];
  // Made half a minute after the shown minute, good for five.
  host.pairing = {
    id: "pair-1",
    credential: "secret",
    expiresAt: DateTime.makeUnsafe(Date.parse("2026-12-08T09:05:30Z")),
  };
  const container = await render(screen());
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-08T09:00:30Z") });
  await act(async () => button(container, "Link a device")?.click());
  vi.useRealTimers();
  // The count is capped at the pairing link's own lifetime, not a teammate link's ten minutes.
  expect(container.querySelector("footer")?.textContent).toContain("(5 minutes left)");
  expect(container.textContent).not.toContain("is linked");

  // Owner devices carry no link id: a session that wasn't there when the link was made is it.
  host.devices = [device("s-tablet", "Studio tablet"), device("s-laptop", "Rhea's laptop")];
  await act(async () => {
    host.version += 1;
    for (const listener of host.listeners) listener();
  });
  expect(container.querySelector("h2")?.textContent).toBe("Rhea's laptop is linked");
});

it("asks before a device link that wasn't copied or shared leaves the screen", async () => {
  const DateTime = await import("effect/DateTime");
  host.pairing = {
    id: "pair-3",
    credential: "secret-3",
    expiresAt: DateTime.makeUnsafe(Date.parse("2026-12-08T09:05:30Z")),
  };
  const container = await render(screen());
  await act(async () => button(container, "Link a device")?.click());
  expect(host.preventEnabled).toBe(true);

  await act(async () => button(container, "Done")?.click());
  expect(host.asked.at(-1)?.title).toBe("Have you used this link?");
  expect(button(container, "Copy link")).not.toBeNull();
  await act(async () => host.preventHandler?.({ data: { action: { type: "GO_BACK" } } }));
  expect(host.dispatched).toEqual([]);

  const asked = host.asked.length;
  await act(async () => button(container, "Copy link")?.click());
  expect(host.preventEnabled).toBe(false);
  await act(async () => button(container, "Done")?.click());
  expect(host.asked.length).toBe(asked);
  expect(button(container, "Copy link")).toBeNull();
});

it("guards an unsaved recovery code on Done, back navigation, and Link a device, and shows Copied feedback", async () => {
  const DateTime = await import("effect/DateTime");
  host.canMakeRecovery = true;
  host.pairing = {
    id: "pair-2",
    credential: "secret-2",
    expiresAt: DateTime.makeUnsafe(Date.parse("2026-12-08T09:05:30Z")),
  };
  const container = await render(screen());

  await act(async () => button(container, "Make a recovery code")?.click());
  expect(container.textContent).toContain("AAAA-BBBB-CCCC-DDDD");
  expect(host.preventEnabled).toBe(true);

  // Tapping Done while unsaved asks before discarding the code.
  await act(async () => button(container, "Done")?.click());
  expect(host.asked.at(-1)?.title).toBe("Have you saved this code?");
  expect(container.textContent).toContain("AAAA-BBBB-CCCC-DDDD");

  // Swiping/going back while unsaved also asks before leaving.
  await act(async () => host.preventHandler?.({ data: { action: { type: "GO_BACK" } } }));
  expect(host.asked.at(-1)?.title).toBe("Have you saved this code?");
  expect(host.dispatched).toEqual([]);

  // Tapping Link a device while unsaved asks before replacing the screen.
  await act(async () => button(container, "Link a device")?.click());
  expect(host.asked.at(-1)?.title).toBe("Have you saved this code?");
  expect(container.textContent).toContain("AAAA-BBBB-CCCC-DDDD");

  // Copying shows visible "Copied" feedback and releases the unsaved guard.
  await act(async () => button(container, "Copy code")?.click());
  expect(button(container, "Copied")).not.toBeNull();
  expect(host.preventEnabled).toBe(false);

  // Now Done clears immediately with no extra prompt.
  const askedBeforeDone = host.asked.length;
  await act(async () => button(container, "Done")?.click());
  expect(host.asked.length).toBe(askedBeforeDone);
  expect(container.textContent).not.toContain("AAAA-BBBB-CCCC-DDDD");
});

it("asks as Done does before Link a device replaces a copied code the host hasn't answered about", async () => {
  const DateTime = await import("effect/DateTime");
  host.canMakeRecovery = true;
  host.recoveryUnseenUntil = "2026-12-08T09:10:00.000Z";
  host.hearsArrival = false;
  host.pairing = {
    id: "pair-4",
    credential: "secret-4",
    expiresAt: DateTime.makeUnsafe(Date.parse("2026-12-08T09:05:30Z")),
  };
  const container = await render(screen());
  await act(async () => button(container, "Make a recovery code")?.click());
  await act(async () => button(container, "Copy code")?.click());
  expect(button(container, "Copied")).not.toBeNull();

  for (const press of ["Done", "Link a device"]) {
    host.asked.length = 0;
    await act(async () => button(container, press)?.click());
    expect(
      host.asked.map(({ title }) => title),
      press,
    ).toEqual(["Close before this is ready to use?"]);
    expect(container.textContent).toContain("AAAA-BBBB-CCCC-DDDD");
  }
  await act(async () => host.asked[0]?.onConfirm());
  expect(container.textContent).not.toContain("AAAA-BBBB-CCCC-DDDD");
  expect(button(container, "Copy link")).not.toBeNull();
});

it("shows recovery-code load failure with accurate copy and a Retry action", async () => {
  host.canMakeRecovery = true;
  host.recoveryQuery = "failed";
  const container = await render(screen());
  const failed = button(container, "Couldn't load recovery code. Try again.");
  expect(failed).not.toBeNull();
  expect(container.textContent).not.toContain("Couldn't make a recovery code");
  await act(async () => failed?.click());
  expect(host.recoveryRefreshCount).toBe(1);
});

it("respects platform Share confirmation semantics before releasing the recovery code guard", async () => {
  host.canMakeRecovery = true;
  const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";

  // Dismissed share never releases the guard on either platform.
  host.shareAction = "dismissedAction";
  let container = await render(screen());
  await act(async () => button(container, "Make a recovery code")?.click());
  await act(async () => button(container, "Share")?.click());
  expect(host.preventEnabled).toBe(true);
  await act(async () => button(container, "Done")?.click());
  expect(host.asked.at(-1)?.title).toBe("Have you saved this code?");
  await unmount?.();
  unmount = null;

  // On Android, Share always resolves sharedAction even on cancel, so the guard stays active;
  // on iOS, a completed Share releases the guard.
  host.shareAction = "sharedAction";
  container = await render(screen());
  await act(async () => button(container, "Make a recovery code")?.click());
  await act(async () => button(container, "Share")?.click());
  expect(host.preventEnabled).toBe(isAndroid);
});

it("prevents racing Link a device and Make a recovery code, and guards Back while a code is being created", async () => {
  const DateTime = await import("effect/DateTime");
  host.canMakeRecovery = true;
  host.recoveryDeferred = { resolve: () => {} };
  let container = await render(screen());

  // Race 1: recovery code creation in flight disables Link a device and guards Back.
  await act(async () => button(container, "Make a recovery code")?.click());
  expect(button(container, "Link a device")?.disabled).toBe(true);
  expect(host.preventEnabled).toBe(true);
  await act(async () => host.preventHandler?.({ data: { action: { type: "GO_BACK" } } }));
  expect(host.asked.at(-1)?.title).toBe("Creating your recovery code");
  expect(host.dispatched).toEqual([]);

  await act(async () => host.recoveryDeferred?.resolve({ code: "NEW-CODE-9999" }));
  expect(container.textContent).toContain("NEW-CODE-9999");
  expect(button(container, "Link a device")?.disabled).toBe(false);
  await unmount?.();
  unmount = null;

  // Race 2: Link a device in flight disables Make a recovery code so it cannot fire concurrently.
  host.recoveryDeferred = null;
  host.pairingDeferred = { resolve: () => {} };
  container = await render(screen());
  await act(async () => button(container, "Link a device")?.click());
  expect(button(container, "Make a recovery code")?.disabled).toBe(true);
  await act(async () =>
    host.pairingDeferred?.resolve({
      id: "pair-3",
      credential: "secret-3",
      expiresAt: DateTime.makeUnsafe(Date.parse("2026-12-08T09:05:30Z")),
    }),
  );
  expect(container.textContent).not.toContain("Make a recovery code");
});
