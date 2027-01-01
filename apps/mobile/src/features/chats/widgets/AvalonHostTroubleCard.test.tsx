import type { AvalonWidget } from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const phone = vi.hoisted(() => ({
  canAct: true,
  canSetLimit: true,
  managesProviders: true,
  navigate: vi.fn(),
  copied: [] as Array<string>,
  copySucceeds: true,
}));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) => (atom === "limit" ? phone.canSetLimit : phone.canAct),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: phone.navigate }),
}));
vi.mock("../../../lib/copyTextWithHaptic", () => ({
  tryCopyTextWithHaptic: async (text: string) => {
    phone.copied.push(text);
    return phone.copySucceeds;
  },
}));
vi.mock("../state/avalonClient", () => ({
  avalonClient: {
    hostFreeSpace: { permissionAtom: () => ({}) },
    budgetSet: { permissionAtom: () => "limit" },
    hostBackUpNow: {},
    hostRetry: {},
  },
  refreshAvalonHost: () => {},
}));
vi.mock("../../../state/session", () => ({ useEnvironmentScope: () => phone.managesProviders }));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => async () => ({}) }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: Props) => (
    <button type="button" onClick={props.onPress as () => void}>
      {props.label as string}
    </button>
  ),
}));

import { AvalonHostTroubleCard } from "./AvalonHostTroubleCard";

const RAW = 'API Error: 503 {"type":"error","error":{"type":"overloaded_error"}}';

const widget = (state: Record<string, unknown>) =>
  ({
    type: "host_trouble",
    orgId: "org-1",
    state: {
      agents: [{ agentId: "chief", name: "Chief of staff" }],
      count: 1,
      openedAt: "2026-12-08T09:00:00.000Z",
      closed: null,
      ...state,
    },
  }) as unknown as Pick<AvalonWidget, "type" | "state" | "orgId">;

function render(element: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    [Symbol.dispose]() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

const card = (state: Record<string, unknown>) =>
  render(<AvalonHostTroubleCard widget={widget(state)} environmentId={"env-1" as EnvironmentId} />);

it("shows the plain line, never the provider's text, which only Copy details carries", async () => {
  for (const cause of ["unreachable", "usage_limit", "program"]) {
    using screen = card({ cause, detail: RAW });
    const text = screen.container.textContent ?? "";
    expect(text, cause).not.toContain("API Error");
    expect(text, cause).not.toContain("overloaded_error");
    const copy = [...screen.container.querySelectorAll("button")].filter(
      (button) => button.textContent === "Copy details",
    );
    expect(copy, cause).toHaveLength(1);
    phone.copied.length = 0;
    await act(async () => copy[0]!.click());
    expect(phone.copied, cause).toEqual([RAW]);
    expect(screen.container.textContent, cause).toContain("Copied");
  }
});

it("says a blocked copy failed, never that it was copied", async () => {
  phone.copySucceeds = false;
  using screen = card({ cause: "unreachable", detail: RAW });
  const copy = [...screen.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Copy details",
  );
  await act(async () => copy!.click());
  phone.copySucceeds = true;
  expect(screen.container.textContent).toContain("Couldn't copy the details.");
  expect(screen.container.textContent).not.toContain("Copied");
});

it("offers Copy details to a reader who can't act on the host, and none without a detail", () => {
  phone.canAct = false;
  {
    using screen = card({ cause: "unreachable", detail: RAW });
    const labels = [...screen.container.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toEqual(["Copy details"]);
  }
  phone.canAct = true;
  using screen = card({ cause: "unreachable" });
  const labels = [...screen.container.querySelectorAll("button")].map((b) => b.textContent);
  expect(labels).toEqual(["Try again"]);
});

it("opens AI accounts for sign-in only when permitted", () => {
  using screen = card({ cause: "signin" });
  act(() => screen.container.querySelector("button")!.click());
  expect(phone.navigate).toHaveBeenCalledWith("SettingsProviderAccounts");
  expect(screen.container.textContent).not.toContain("on a computer");
  phone.managesProviders = false;
  using limited = card({ cause: "signin" });
  expect(limited.container.textContent).toContain("on a computer");
  expect(
    [...limited.container.querySelectorAll("button")].map((button) => button.textContent),
  ).toEqual(["Try again"]);
  phone.managesProviders = true;
  phone.canAct = false;
  using denied = card({ cause: "signin" });
  expect(denied.container.querySelector("button")).toBeNull();
  phone.canAct = true;
});

it("says where a used-up Daily limit is changed, and who can to someone who can't", () => {
  using screen = card({ cause: "daily_limit" });
  expect(screen.container.textContent).toContain("Settings → Company details → Daily limit");
  phone.canSetLimit = false;
  using reader = card({ cause: "daily_limit" });
  expect(reader.container.textContent).toContain("An owner can change the daily limit.");
  phone.canSetLimit = true;
});
