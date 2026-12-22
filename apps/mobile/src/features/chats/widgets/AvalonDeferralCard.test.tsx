import { avalonReminderCardView } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { avalonDeferralCardView } from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import type { EnvironmentId, AvalonWidget } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const phone = vi.hoisted(() => ({
  fontScale: 1,
  refusal: null as string | null,
  impactAsync: vi.fn(async () => {}),
  selectionAsync: vi.fn(async () => {}),
}));

vi.mock("expo-haptics", () => ({
  impactAsync: phone.impactAsync,
  selectionAsync: phone.selectionAsync,
  ImpactFeedbackStyle: { Light: "light", Medium: "medium" },
}));

vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: phone.fontScale }),
  Pressable: ({ children, onPress, className }: Props) => (
    <div role="button" className={className as string | undefined} onClick={onPress as () => void}>
      {children}
    </div>
  ),
  View: ({ children, className }: Props) => (
    <div className={className as string | undefined}>{children}</div>
  ),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../state/avalonClient", () => ({
  avalonClient: { widgetAction: { permissionAtom: () => ({}) } },
}));
vi.mock("../../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError } = await import("@t3tools/contracts");
  return {
    useAtomCommand: () => async () =>
      phone.refusal === null
        ? AsyncResult.success({})
        : AsyncResult.failure(
            Cause.fail(new AvalonChatError({ reason: "not_allowed", message: phone.refusal })),
          ),
  };
});
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "tap-1" }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: Props) => (
    <p data-lines={numberOfLines === undefined ? "all" : String(numberOfLines)}>{children}</p>
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: (props: Props) => (
    <button
      type="button"
      data-tone={props.tone as string}
      data-full={String(props.fullWidth === true)}
      aria-label={props.accessibilityLabel as string}
      onClick={props.onPress as () => void}
    >
      {props.label as string}
    </button>
  ),
}));

import { AvalonDeferralCard } from "./AvalonDeferralCard";

const LONG_TITLE =
  "Ask the owner if the caching and maintainability work is done, so the six open pull requests can get the merge check before Friday";

const reminder = (state: Record<string, unknown>, closedAt: string | null = null) =>
  avalonReminderCardView(
    {
      orgId: "org-1",
      chatId: "chat-1",
      widgetId: "reminder:org-1:r-1",
      messageId: "m-1",
      widgetClass: "native",
      type: "reminder",
      revision: 1,
      state: { itemId: "r-1", title: LONG_TITLE, dueAt: "2026-12-01T12:30:00.000Z", ...state },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt,
      updatedAt: "2026-12-01T12:30:00.000Z",
    } as unknown as AvalonWidget,
    "Asia/Kolkata",
  )!;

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

it("an open reminder shows its whole title, Done as its main tap, Change quiet last", () => {
  using screen = render(
    <AvalonDeferralCard
      deferral={reminder({ status: "due" })}
      environmentId={"env-1" as EnvironmentId}
    />,
  );
  const title = [...screen.container.querySelectorAll("p")].find(
    (one) => one.textContent === LONG_TITLE,
  );
  expect(title?.dataset.lines).toBe("all");
  const buttons = [...screen.container.querySelectorAll("button")];
  expect(buttons.map((one) => one.textContent)).toEqual([
    "Done",
    "Snooze 10 min",
    "Snooze 1 hour",
    expect.stringMatching(/^Tomorrow 9( AM|:00)$/),
    "Change",
  ]);
  expect(buttons.map((one) => one.dataset.tone)).toEqual([
    "primary",
    "text",
    "text",
    "text",
    "text",
  ]);
});

it("a done reminder folds its title at a word, with an ellipsis", () => {
  using screen = render(
    <AvalonDeferralCard
      deferral={reminder({ status: "done" })}
      environmentId={"env-1" as EnvironmentId}
    />,
  );
  const folded = [...screen.container.querySelectorAll("p")]
    .map((one) => one.textContent ?? "")
    .find((text) => text.startsWith("Ask the owner"));
  expect(folded).toMatch(/ [a-z]+…$/);
  expect(LONG_TITLE.startsWith(folded!.slice(0, -1))).toBe(true);
  expect(LONG_TITLE.charAt(folded!.length - 1)).toBe(" ");
});

it('each reminder tap takes the whole row, so "Tomorrow 9 AM" never wraps', () => {
  using screen = render(
    <AvalonDeferralCard
      deferral={reminder({ status: "due" })}
      environmentId={"env-1" as EnvironmentId}
    />,
  );
  const taps = [...screen.container.querySelectorAll("button")];
  expect(taps).toHaveLength(5);
  expect(taps.every((one) => one.dataset.full === "true")).toBe(true);
});

const closedFollowUp = (
  actions: ReadonlyArray<string>,
  shared?: { readonly asker: string; readonly viewer: string; readonly ownerLevel: boolean },
) =>
  avalonDeferralCardView(
    {
      orgId: "org-1",
      chatId: "chat-1",
      widgetId: "deferral:org-1:d-1",
      messageId: "m-2",
      widgetClass: "native",
      type: "deferral",
      revision: 2,
      state: {
        itemId: "d-1",
        title: "Check the invented dispatch",
        text: "Deferred.",
        dueAt: "2026-12-01T12:30:00.000Z",
        onDue: shared === undefined ? "start" : "remind",
        closed: "cancelled",
        actions,
        ...(shared === undefined ? {} : { askedBy: { personId: shared.asker, name: "Zoya" } }),
      },
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: "2026-12-01T10:00:00.000Z",
      updatedAt: "2026-12-01T10:00:00.000Z",
    } as unknown as AvalonWidget,
    "Asia/Kolkata",
    shared?.ownerLevel,
    shared === undefined ? null : (shared.viewer as never),
  )!;

it("a stopped follow-up's card offers Start again; one its agent cancelled offers nothing", () => {
  const buttons = (actions: ReadonlyArray<string>) => {
    using screen = render(
      <AvalonDeferralCard
        deferral={closedFollowUp(actions)}
        environmentId={"env-1" as EnvironmentId}
      />,
    );
    return [...screen.container.querySelectorAll("button")].map((one) => one.textContent);
  };
  expect(buttons(["start_again"])).toEqual(["Start again"]);
  expect(buttons([])).toEqual([]);
});

it("a teammate who didn't set a shared reminder isn't offered Start again; a refused tap says why", async () => {
  const draw = (viewer: string) =>
    render(
      <AvalonDeferralCard
        deferral={closedFollowUp(["start_again"], { asker: "zoya", viewer, ownerLevel: false })}
        environmentId={"env-1" as EnvironmentId}
      />,
    );
  {
    using screen = draw("arjun");
    expect(screen.container.querySelectorAll("button")).toHaveLength(0);
  }
  phone.refusal =
    "Only the person who set it or stopped it, or an owner in its chat, can start it again.";
  using screen = draw("zoya");
  const startAgain = screen.container.querySelector("button");
  expect(startAgain?.textContent).toBe("Start again");
  await act(async () => startAgain?.click());
  expect(screen.container.textContent).toContain(
    "Only the person who set it or stopped it, or an owner in its chat, can start it again.",
  );
  phone.refusal = null;
});

it("triggers confirm haptic on primary deferral action and selection haptic on secondary actions", async () => {
  phone.impactAsync.mockClear();
  phone.selectionAsync.mockClear();
  {
    using screen = render(
      <AvalonDeferralCard
        deferral={reminder({ status: "due" })}
        environmentId={"env-1" as EnvironmentId}
      />,
    );
    const done = [...screen.container.querySelectorAll("button")].find(
      (one) => one.textContent === "Done",
    );
    expect(done).toBeDefined();
    await act(async () => done!.click());
    expect(phone.impactAsync).toHaveBeenCalledWith("light");
    expect(phone.selectionAsync).not.toHaveBeenCalled();
  }
  phone.impactAsync.mockClear();
  phone.selectionAsync.mockClear();
  {
    using screen = render(
      <AvalonDeferralCard
        deferral={reminder({ status: "due" })}
        environmentId={"env-1" as EnvironmentId}
      />,
    );
    const change = [...screen.container.querySelectorAll("button")].find(
      (one) => one.textContent === "Change",
    );
    expect(change).toBeDefined();
    await act(async () => change!.click());
    expect(phone.selectionAsync).toHaveBeenCalledTimes(1);
    expect(phone.impactAsync).not.toHaveBeenCalled();
  }
});

it("a cancelled follow-up reads as turned down, with a cross and never the done tick", () => {
  using screen = render(
    <AvalonDeferralCard deferral={closedFollowUp([])} environmentId={"env-1" as EnvironmentId} />,
  );
  const marks = [...screen.container.querySelectorAll("p")].map((one) => one.textContent);
  expect(marks).toContain("✕");
  expect(marks).not.toContain("✓");
  expect(screen.container.textContent).toContain("Cancelled");
});

it("a settled line wraps to two lines at a larger text size instead of cutting to one", () => {
  const lines = () => {
    using screen = render(
      <AvalonDeferralCard
        deferral={reminder({ status: "done" })}
        environmentId={"env-1" as EnvironmentId}
      />,
    );
    return [...screen.container.querySelectorAll("p")]
      .find((one) => one.textContent?.startsWith("Reminder · Done"))
      ?.getAttribute("data-lines");
  };
  expect(lines()).toBe("1");
  phone.fontScale = 1.3;
  expect(lines()).toBe("2");
  phone.fontScale = 1;
});
