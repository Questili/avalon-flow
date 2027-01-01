import { AvalonChatError } from "@t3tools/contracts/avalonChat";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { act, use, useImperativeHandle, type ReactNode, type Ref } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const { phone } = vi.hoisted(() => ({
  phone: {
    grows: false,
    result: null as unknown,
    rereads: 0,
    /** Told when the keyboard has risen, as React Native tells it. */
    keyboardShown: new Set<() => void>(),
    lifted: [] as Array<ReadonlyArray<unknown>>,
  },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  Keyboard: {
    isVisible: () => false,
    addListener: (_event: string, shown: () => void) => {
      phone.keyboardShown.add(shown);
      return { remove: () => phone.keyboardShown.delete(shown) };
    },
  },
  View: ({ children }: Props) => <div>{children}</div>,
  ScrollView: ({ children, nestedScrollEnabled, style }: Props) => (
    <div
      data-scrolls="yes"
      data-nested={String(nestedScrollEnabled === true)}
      data-max-height={(style as { maxHeight?: number } | undefined)?.maxHeight}
    >
      {children}
    </div>
  ),
  Pressable: ({ children, onPress, accessibilityLabel, accessibilityState }: Props) => (
    <button
      type="button"
      aria-label={accessibilityLabel as string}
      aria-expanded={(accessibilityState as { expanded?: boolean } | undefined)?.expanded}
      onClick={onPress as () => void}
    >
      {children as ReactNode}
    </button>
  ),
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 3.1 }),
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => phone.result }));
vi.mock("../state/avalonClient", () => ({ avalonClient: { askCard: () => ({}) } }));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: { refresh: () => (phone.rereads += 1) },
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children, numberOfLines }: Props) => (
    <p data-lines={String(numberOfLines ?? "any")}>{children}</p>
  ),
}));
vi.mock("../../../components/ui/Button", () => ({
  Button: ({ label, onPress }: Props) => (
    <button type="button" onClick={onPress as () => void}>
      {String(label)}
    </button>
  ),
}));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../../components/ui/Sheet", () => ({
  Sheet: ({ children }: Props) => <main>{children}</main>,
}));
vi.mock("../../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({
    children,
    stickyHeaderIndices,
    automaticallyAdjustKeyboardInsets,
    ref,
  }: Props) => {
    useImperativeHandle(ref as Ref<object>, () => ({
      measureInWindow: (measured: (...frame: ReadonlyArray<number>) => void) =>
        measured(0, 56, 390, 600),
      scrollResponderScrollNativeHandleToKeyboard: (...args: ReadonlyArray<unknown>) =>
        phone.lifted.push(args),
    }));
    return (
      <section
        data-sticky={JSON.stringify(stickyHeaderIndices ?? null)}
        data-keyboard-room={String(automaticallyAdjustKeyboardInsets === true)}
      >
        {children}
      </section>
    );
  },
}));
vi.mock("../widgets/AvalonAskBlocks", () => ({
  AVALON_ASK_PHONE_COPY: {
    sheetTitle: "Asked of you",
  },
}));
vi.mock("../widgets/AvalonWidgetView", () => ({
  AvalonWidgetView: ({ direct }: Props) => {
    const reveal = use(AvalonFeedReveal);
    return (
      <article data-direct={String(direct)}>
        the card, its answers and Dismiss
        <input onFocus={(event) => reveal(event.currentTarget as never)} />
      </article>
    );
  },
}));
vi.mock("./AvalonAskFiles", () => ({
  AvalonAskFiles: ({ attachments }: Props) => (
    <p>{(attachments as ReadonlyArray<{ name: string }>).map(({ name }) => name).join(", ")}</p>
  ),
}));
vi.mock("./avalonTextGrows", () => ({ useAvalonTextGrows: () => phone.grows }));

import { AvalonAskSheet } from "./AvalonAskSheet";
import { AvalonFeedReveal } from "./avalonFeedReveal";

// `Platform.OS` is fixed per test run. Android's sheet rises over the keyboard and shows the field
// itself, so it never listens for the keyboard or lifts.
const isAndroid = process.env.T3_MOBILE_TEST_PLATFORM === "android";

const OWN_CHAT = { chatId: "finance-rhea", direct: true };

// An ask with plain options and no blocks: the older card shape.
const ask = {
  orgId: "org-1",
  chatId: "finance-rhea",
  widgetId: "choice:a1",
  messageId: "a1",
  widgetClass: "native",
  type: "choice",
  revision: 1,
  state: {
    question: "Correct the Juniper Cold Chain payment?",
    detail: "The bank shows a smaller amount arrived.",
    options: [
      { optionId: "record", label: "Record correction" },
      { optionId: "leave", label: "Leave it as recorded" },
    ],
    askId: "ask-1",
    addressedTo: { kind: "owner_level" },
    answer: null,
  },
  source: null,
  feed: null,
  awaiting: [],
  pinnedAt: null,
  closedAt: null,
  updatedAt: "2026-11-30T08:00:00.000Z",
};

async function sheet(
  chat: { chatId: string; direct: boolean | undefined } = OWN_CHAT,
  extra?: { readonly onOpenChat?: () => void },
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <AvalonAskSheet
        askId={"ask-1" as never}
        environmentId={"env-1" as never}
        viewerPersonId={null}
        chatId={chat.chatId}
        direct={chat.direct}
        onOpenLink={() => {}}
        {...(extra?.onOpenChat === undefined ? {} : { onOpenChat: extra.onOpenChat })}
        onClose={() => {}}
      />,
    ),
  );
  return {
    host,
    html: () => host.innerHTML,
    press: (label: string) =>
      act(async () =>
        [...host.querySelectorAll("button")]
          .find((each) => each.textContent === label || each.getAttribute("aria-label") === label)!
          .click(),
      ),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

const LONG =
  "Correct the Juniper Cold Chain payment for the November pallets, the ones that arrived short at the north dock?";
const blockAsk = {
  ...ask,
  widgetId: "choice:a2",
  state: {
    ...ask.state,
    question: LONG,
    blocks: {
      v: 1,
      show: [],
      ask: [],
      buttons: [{ id: "record", label: "Record correction", main: true, does: "answer" }],
    },
  },
};

it("set larger, pins the ask's question over its answers and Dismiss as they scroll", async () => {
  phone.result = AsyncResult.success({ kind: "card", ask: { widget: ask } });
  phone.grows = false;
  {
    await using screen = await sheet();
    expect(screen.html()).not.toContain("Correct the Juniper Cold Chain payment?");
  }
  phone.grows = true;
  await using screen = await sheet();
  const html = screen.html();
  expect(html).toContain('data-sticky="[0]"');
  const pinned = html.indexOf("Correct the Juniper Cold Chain payment?");
  expect(pinned).toBeGreaterThan(-1);
  expect(pinned).toBeLessThan(html.indexOf("the card, its answers and Dismiss"));
});

it("shows the files sent with the question above the card that answers it", async () => {
  phone.grows = false;
  phone.result = AsyncResult.success({
    kind: "card",
    ask: { widget: ask, files: [{ type: "image", id: "logo", name: "logo.png" }] },
  });
  await using screen = await sheet();
  const file = screen.html().indexOf("logo.png");
  expect(file).toBeGreaterThan(-1);
  expect(file).toBeLessThan(screen.html().indexOf("the card, its answers and Dismiss"));
});

it("the pinned question of a long ask shows whole on a tap, and a screen reader hears it all", async () => {
  phone.grows = true;
  phone.result = AsyncResult.success({ kind: "card", ask: { widget: blockAsk } });
  await using screen = await sheet();
  const pin = screen.host.querySelector<HTMLButtonElement>(`button[aria-label="${LONG}"]`)!;
  expect(pin).not.toBeNull();
  expect(pin.getAttribute("aria-expanded")).toBe("false");
  expect(pin.querySelector("p")!.dataset.lines).toBe("2");
  await act(async () => pin.click());
  const open = screen.host.querySelector<HTMLButtonElement>(`button[aria-label="${LONG}"]`)!;
  expect(open.getAttribute("aria-expanded")).toBe("true");
  expect(open.querySelector("p")!.dataset.lines).toBe("any");
  // Whole, it scrolls inside its own bounded box rather than push the answers away.
  const box = open.querySelector<HTMLElement>('[data-scrolls="yes"]')!;
  expect(box.dataset.maxHeight).toBe(String(844 / 3));
  // Inside the sheet's own scroll, Android only scrolls the inner box when it opts in.
  expect(box.dataset.nested).toBe("true");
});

it("a read that got no answer puts Try again right under its heading, and it reads again", async () => {
  phone.grows = true;
  phone.rereads = 0;
  phone.result = AsyncResult.failure(Cause.fail(new Error("socket closed")));
  await using screen = await sheet();
  const html = screen.html();
  const retry = html.indexOf(">Try again<");
  expect(retry).toBeGreaterThan(html.indexOf("Couldn't load this card"));
  expect(retry).toBeLessThan(html.indexOf("Check your connection"));
  await screen.press("Try again");
  expect(phone.rereads).toBe(1);
});

it("a refused read gives its reason and no Try again", async () => {
  phone.result = AsyncResult.failure(
    Cause.fail(new AvalonChatError({ reason: "not_allowed", message: "This ask isn't yours." })),
  );
  await using screen = await sheet();
  expect(screen.html()).toContain("This ask isn't yours.");
  expect(screen.html()).not.toContain("Try again");
});

it.each([
  {
    where: "a chat not read yet",
    chat: { chatId: "finance-rhea", direct: undefined },
    seen: "undefined",
  },
  { where: "the person's own chat", chat: { chatId: "finance-rhea", direct: true }, seen: "true" },
  { where: "a group", chat: { chatId: "finance-rhea", direct: false }, seen: "false" },
  {
    where: "another chat than the card's",
    chat: { chatId: "dispatch", direct: false },
    seen: "undefined",
  },
])("the sheet tells its card the chat it sits in: $where", async ({ chat, seen }) => {
  phone.result = AsyncResult.success({
    kind: "card",
    ask: { chatId: "finance-rhea", widget: ask },
  });
  phone.grows = false;
  await using screen = await sheet(chat);
  expect(screen.html()).toContain(`data-direct="${seen}"`);
});

it("a field typed in lifts the sheet's own scroll view once the keyboard is up, on iOS only", async () => {
  phone.result = AsyncResult.success({ kind: "card", ask: { widget: ask } });
  phone.grows = false;
  phone.lifted.length = 0;
  await using screen = await sheet();
  document.body.append(screen.host);
  const field = screen.host.querySelector("input")!;
  expect(screen.host.querySelector("section")!.dataset.keyboardRoom).toBe("true");
  try {
    await act(async () => field.focus());
    expect(phone.lifted).toEqual([]);
    expect(phone.keyboardShown.size).toBe(isAndroid ? 0 : 1);
    for (const shown of phone.keyboardShown) shown();
    expect(phone.lifted).toEqual(isAndroid ? [] : [[field, 8 + 844 - 56 - 600, true]]);
    expect(phone.keyboardShown.size).toBe(0);
  } finally {
    screen.host.remove();
  }
});

it("a sheet closed before the keyboard is up stops listening for it", async () => {
  phone.result = AsyncResult.success({ kind: "card", ask: { widget: ask } });
  phone.grows = false;
  {
    await using screen = await sheet();
    document.body.append(screen.host);
    await act(async () => screen.host.querySelector("input")!.focus());
    expect(phone.keyboardShown.size).toBe(isAndroid ? 0 : 1);
    screen.host.remove();
  }
  expect(phone.keyboardShown.size).toBe(0);
});

it("offers View in chat when opened from Home", async () => {
  phone.result = AsyncResult.success({
    kind: "card",
    ask: { chatId: "finance-rhea", widget: ask },
  });
  phone.grows = false;
  let opened = 0;
  await using screen = await sheet(OWN_CHAT, { onOpenChat: () => (opened += 1) });
  await screen.press("View in chat");
  expect(opened).toBe(1);
});
