import type { KinPersonDevice } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const host = vi.hoisted(() => ({
  devices: [] as Array<unknown>,
  allowed: true,
  letIn: [] as Array<unknown>,
  /** How the host answers Let back in. */
  answer: "lifted" as "lifted" | "notKeptOut" | "refused",
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Share: { share: async () => {} },
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {} }),
}));
vi.mock("gt-react-native", async () => {
  const { m } = await import("../../i18n/messages");
  return { useMessages: () => m };
});
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: (atom: unknown) =>
      atom === "devices" ? AsyncResult.success({ devices: host.devices }) : host.allowed,
    useAtomRefresh: () => () => {},
  };
});
vi.mock("./state/kinClient", () => ({
  kinClient: {
    devices: () => "devices",
    deviceLetBackIn: { label: "let-back-in", permissionAtom: () => "let-back-in" },
    deviceRemove: { label: "remove" },
  },
}));
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { KinChatError } = await import("@t3tools/contracts");
  const real = await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>();
  return {
    runAtomCommand: async (_registry: unknown, command: { label: string }, request: unknown) => {
      if (command.label === "let-back-in") host.letIn.push(request);
      if (host.answer === "refused")
        return AsyncResult.failure(
          Cause.fail(
            new KinChatError({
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
vi.mock("./state/kinChatOnly", () => ({ useKinPublicUrl: () => null }));
vi.mock("../../lib/clock", () => ({ useNowMinuteMs: () => Date.parse("2026-12-08T09:00:00Z") }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: async () => {} }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/session", () => ({ environmentSession: {} }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ confirm: () => {} }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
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
vi.mock("../../components/ui/ScreenContent", () => ({ ScreenContent: () => null }));
vi.mock("./components/KinScrollView", () => ({ KinScrollView: () => null }));
vi.mock("./components/KinLoadFailed", () => ({ KinLoadFailedRow: () => null }));
vi.mock("./components/KinQrCode", () => ({ KinQrCode: () => null }));

const { KinBlockedDevices, KinDeviceList } = await import("./KinDevicesScreen");

const device = (sessionId: string, label: string, over: Partial<KinPersonDevice> = {}) =>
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
  }) as KinPersonDevice;

const target = { environmentId: "env-1", orgId: "org-1", personId: "p-owner" } as never;

let unmount: (() => Promise<void>) | null = null;
beforeEach(() => {
  host.devices = [
    device("s-tablet", "Studio tablet"),
    device("s-phone", "Rhea's invented phone", {
      revokedAt: "2026-12-06T09:00:00.000Z",
      removable: false,
      blocked: true,
    }),
  ];
  host.allowed = true;
  host.letIn.length = 0;
  host.answer = "lifted";
});
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function render(view: ReactNode = <KinDeviceList target={target} self={false} />) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(view));
  unmount = () => act(async () => root.unmount());
  return container;
}

const button = (container: HTMLElement, name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

it("on a teammate's devices, shows a phone signed out on purpose with one action that lets it back in", async () => {
  const container = await render();
  const row = button(container, "Let back in Rhea's invented phone");
  expect(row?.textContent).toContain(
    "Signed out on purpose. It can't sign in again until you let it back in. If it's still signed in to your T3 Connect account, letting it back in lets it sign in again without a new link.",
  );
  expect(row?.disabled).toBe(false);
  await act(async () => row?.click());
  expect(host.letIn).toEqual([
    {
      environmentId: "env-1",
      input: { orgId: "org-1", personId: "p-owner", sessionId: "s-phone" },
    },
  ]);
  expect([...container.querySelectorAll("footer")].map((f) => f.textContent)).toContain(
    "It can sign in again now: pair it the usual way.",
  );
});

it("without leave to let devices in, still shows the blocked phone but offers no action", async () => {
  host.allowed = false;
  const container = await render();
  expect(button(container, "Let back in Rhea's invented phone")).toBeNull();
  const row = button(container, "Rhea's invented phone");
  expect(row?.textContent).toContain("Signed out on purpose. Only the owner can let it back in.");
  expect(row?.textContent).not.toContain("until you let it back in");
  expect(row?.disabled).toBe(true);
});

it("says what is true when nothing was kept out, and shows a refusal in the host's words", async () => {
  host.answer = "notKeptOut";
  let container = await render();
  await act(async () => button(container, "Let back in Rhea's invented phone")?.click());
  const footers = () => [...container.querySelectorAll("footer")].map((f) => f.textContent);
  expect(footers()).toContain("It isn't kept out, so it can already pair the usual way.");
  expect(footers()).not.toContain("It can sign in again now: pair it the usual way.");
  await unmount?.();
  unmount = null;

  host.answer = "refused";
  container = await render();
  await act(async () => button(container, "Let back in Rhea's invented phone")?.click());
  expect(container.querySelector("[role=alert]")?.textContent).toBe(
    "This session cannot let devices back in.",
  );
});

it("shows the owner's own kept-out phone under Your devices, and nothing on a teammate's own list", async () => {
  let container = await render(<KinBlockedDevices target={target} title="Your devices" />);
  expect(container.querySelector("section")?.textContent).toContain("Your devices");
  expect(button(container, "Let back in Rhea's invented phone")).not.toBeNull();
  await unmount?.();
  unmount = null;

  container = await render(<KinDeviceList target={target} self />);
  expect(container.textContent).toContain("Studio tablet");
  expect(container.textContent).not.toContain("Signed out on purpose");
});
