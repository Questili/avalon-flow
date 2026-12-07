import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { server } = vi.hoisted(() => ({
  server: {
    calls: [] as unknown[],
    answer: (): unknown => null,
  },
}));

vi.mock("react-native", () => ({ View: ({ children }: Props) => <div>{children}</div> }));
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
vi.mock("../state/kinClient", () => ({ kinClient: { asksDismissAll: {} } }));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: () => async (input: unknown) => {
    server.calls.push(input);
    return server.answer();
  },
}));

import { KinDismissAllQuestions } from "./KinDismissAllQuestions";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.calls.length = 0;
});

async function mount(count: number) {
  let reread = 0;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <KinDismissAllQuestions
        environmentId={"env-1" as never}
        orgId={"org-1" as never}
        count={count}
        onDone={() => (reread += 1)}
      />,
    ),
  );
  return {
    text: () => host.textContent ?? "",
    buttons: () => [...host.querySelectorAll("button")].map((each) => each.textContent),
    reread: () => reread,
    press: (label: string) =>
      act(async () =>
        [...host.querySelectorAll("button")].find((each) => each.textContent === label)!.click(),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("asks first, with the count and what agents will see, and dismisses nothing until confirmed", async () => {
  await using screen = await mount(3);
  await screen.press("Dismiss all questions");
  expect(screen.text()).toContain("Dismiss 3 questions?");
  expect(screen.text()).toContain("Agents will see you dismissed them.");
  expect(screen.buttons()).toEqual(["Dismiss", "Cancel"]);
  expect(server.calls).toEqual([]);
  await screen.press("Cancel");
  expect(screen.buttons()).toEqual(["Dismiss all questions"]);
  expect(server.calls).toEqual([]);
});

it("says how many went and how many stayed because they would send money or mail", async () => {
  server.answer = () => AsyncResult.success({ dismissed: 2, skipped: 1 });
  await using screen = await mount(3);
  await screen.press("Dismiss all questions");
  await screen.press("Dismiss");
  expect(server.calls).toEqual([{ environmentId: "env-1", input: { orgId: "org-1" } }]);
  expect(screen.text()).toContain("Dismissed 2 questions.");
  expect(screen.text()).toContain("1 stayed because it would send money or mail");
  expect(screen.reread()).toBe(1);
});

it("keeps the confirm open with the reason when dismissing fails", async () => {
  server.answer = () => AsyncResult.failure(Cause.fail(new Error("socket closed")));
  await using screen = await mount(2);
  await screen.press("Dismiss all questions");
  await screen.press("Dismiss");
  expect(screen.text()).toContain("Couldn't dismiss the questions.");
  expect(screen.buttons()).toEqual(["Dismiss", "Cancel"]);
  expect(screen.reread()).toBe(0);
});

it("offers nothing for a single question, which has its own Dismiss", async () => {
  await using screen = await mount(1);
  expect(screen.buttons()).toEqual([]);
});
