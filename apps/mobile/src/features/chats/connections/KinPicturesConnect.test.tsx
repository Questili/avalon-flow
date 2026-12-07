import { KinOrgId, type KinPicturesSetInput, type KinPicturesView } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { state } = vi.hoisted(() => ({
  state: {
    limitsOn: true,
    viewer: "owner" as "owner" | "co_owner",
    sent: [] as Array<KinPicturesSetInput>,
  },
}));

const view = (): KinPicturesView => ({
  orgId: KinOrgId.make("org-1"),
  vendor: { label: "Invented Pictures", keyUrl: "https://pictures.example/keys" },
  connected: true,
  savedAt: "2026-11-19T10:00:00.000Z",
  model: "invented-image-1",
  monthlyLimit: 50,
  usedThisMonth: 12,
  unclearThisMonth: 0,
  resetsOn: "2026-12-01",
  limitsOn: state.limitsOn,
});

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Linking: { openURL: () => {} },
}));
vi.mock("@effect/atom-react", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomValue: () => AsyncResult.success(view()),
    useAtomRefresh: () => () => {},
  };
});
vi.mock("../state/kinHookApp", () => ({ kinHookApp: {} }));
vi.mock("../state/kinClient", () => ({
  kinClient: { pictures: () => ({ read: "pictures" }), picturesSet: "set" },
}));
vi.mock("../../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      () =>
      async ({ input }: { readonly input: KinPicturesSetInput }) => {
        state.sent.push(input);
        return AsyncResult.success(view());
      },
  };
});
// Only who is looking is set here; the lines are the shared ones.
vi.mock("@t3tools/client-runtime/kin/react/kinLimitsOffHooks", async () => {
  const { kinLimitsOffLines } = await import("@t3tools/client-runtime/kin/kinLimitsOff");
  return {
    makeKinLimitsOffHooks: () => ({ useKinLimitsOffLines: () => kinLimitsOffLines(state.viewer) }),
  };
});
vi.mock("../../../components/ui/Dialog", () => ({ alert: () => {} }));
vi.mock("../../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{String(message)}</p>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/ListActionRow", () => ({
  ListActionRow: ({ label }: Props) => <button type="button">{String(label)}</button>,
}));
vi.mock("../../../components/ui/ListChoiceRow", () => ({
  ListChoiceRow: ({ label, onPress }: Props) => (
    <button type="button" data-choice onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListRowLayout", () => ({
  ListRowLayout: ({ label, description }: Props) => (
    <p data-row>
      <span>{String(label)}</span>
      {description === undefined ? null : <span>{String(description)}</span>}
    </p>
  ),
}));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ title, children }: Props) => (
    <section>
      <h2>{String(title)}</h2>
      {children}
    </section>
  ),
}));
vi.mock("../../../components/ui/Notice", () => ({ Notice: () => null }));
vi.mock("../../../components/ui/SecretTextInput", () => ({ SecretTextInput: () => null }));

import { KinPicturesSection } from "./KinPicturesConnect";

const OFF = "Limits are switched off on Avalon Flow's computer.";
const WHERE = "Turn them on in that computer's settings file.";

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
  state.sent.length = 0;
});

async function render(limitsOn: boolean, viewer: "owner" | "co_owner" = "owner") {
  state.limitsOn = limitsOn;
  state.viewer = viewer;
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <KinPicturesSection target={{ environmentId: "env-1", orgId: "org-1" } as never} />,
    ),
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

const choices = (container: HTMLElement) => [
  ...container.querySelectorAll<HTMLButtonElement>("[data-choice]"),
];

describe("Pictures on the phone: monthly limit", () => {
  it("while the host switches limits off, says so where the choices were and keeps the count", async () => {
    const container = await render(false);
    expect(choices(container)).toHaveLength(0);
    expect(container.textContent).toContain(OFF);
    expect(container.textContent).toContain(WHERE);
    expect(container.textContent).toContain("12 this month");
    expect(container.textContent).not.toContain("12 of 50");
  });

  it("tells only the owner where limits are switched on", async () => {
    const container = await render(false, "co_owner");
    expect(container.textContent).toContain(OFF);
    expect(container.textContent).not.toContain(WHERE);
  });

  it("with limits on, offers the choices and saves the one pressed", async () => {
    const container = await render(true);
    expect(container.textContent).not.toContain(OFF);
    expect(container.textContent).toContain("12 of 50 this month");
    const hundred = choices(container).find((one) => one.textContent === "100 pictures a month");
    expect(hundred).toBeDefined();
    await act(async () => hundred?.click());
    expect(state.sent).toEqual([{ orgId: "org-1", monthlyLimit: 100 }]);
  });
});
