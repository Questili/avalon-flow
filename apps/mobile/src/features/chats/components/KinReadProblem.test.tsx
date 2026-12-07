import { KinChatError } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { link } = vi.hoisted(() => ({ link: { connected: true } }));

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <i>spinner</i>,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../state/useKinHost", () => ({
  useKinHostAt: () => ({ _tag: "host", connected: link.connected }),
}));

// `KinLoading` (KinScreenState) is this with `words={{ what: label, loading: `${label}…` }}`.
import { KinReadLoading, KinReadProblem } from "./KinReadProblem";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  link.connected = true;
});
afterEach(() => vi.useRealTimers());

async function mount(element: ReactNode) {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(element));
  return {
    text: () => host.textContent ?? "",
    later: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    press: (label: string) =>
      act(async () =>
        [...host.querySelectorAll("button")].find((each) => each.textContent === label)!.click(),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("a phone load says what it is loading once it takes a moment, not a spinner alone", async () => {
  let retried = 0;
  await using screen = await mount(
    <KinReadLoading
      words={{ what: "Loading Avalon Flow", loading: "Loading Avalon Flow…" }}
      onRetry={() => (retried += 1)}
    />,
  );
  expect(screen.text()).toBe("spinner");
  await screen.later(1_500);
  expect(screen.text()).toContain("Loading Avalon Flow…");
  await screen.later(8_500);
  expect(screen.text()).toContain("This is taking longer than usual.");
  await screen.press("Try again");
  expect(retried).toBe(1);
  expect(screen.text()).toBe("spinner");
});

it("a failed read says what didn't load, with Try again", async () => {
  await using screen = await mount(
    <KinReadProblem
      environmentId={"env-1" as never}
      state={{ _tag: "failed", cause: new Error("socket closed") }}
      words={{ what: "Couldn't load this chat." }}
      onRetry={() => {}}
    />,
  );
  expect(screen.text()).toContain("Couldn't load this chat.");
  expect(screen.text()).toContain("Try again");
});

it("a refused read says who can change it and offers nothing to retry", async () => {
  await using screen = await mount(
    <KinReadProblem
      environmentId={"env-1" as never}
      state={{
        _tag: "failed",
        cause: new KinChatError({ reason: "not_allowed", message: "not_allowed" }),
      }}
      words={{ what: "Couldn't load this chat." }}
      onRetry={() => {}}
    />,
  );
  expect(screen.text()).toContain("The owner or a co-owner can change what you see.");
  expect(screen.text()).not.toContain("Try again");
});

it("offline, a load says the device is offline instead of spinning", async () => {
  link.connected = false;
  await using screen = await mount(
    <KinReadProblem
      environmentId={"env-1" as never}
      state={{ _tag: "loading" }}
      words={{ what: "Couldn't load this chat." }}
      onRetry={() => {}}
    />,
  );
  expect(screen.text()).not.toContain("spinner");
  expect(screen.text()).toContain("You're offline");
});
