import { AVALON_CARD_COPY } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { AVALON_SETTLE_MS } from "@t3tools/client-runtime/avalon/react/avalonSettled";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const frames = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const allowed = vi.hoisted(() => [] as string[]);
const tapped = vi.hoisted(() => [] as string[]);
// Where a measured row sits on screen, and whether the owner sealed visuals.
const place = vi.hoisted(() => ({ top: 400, sealed: true, rule: 0 }));
// How the host answers an ask for a visual's address, and what the connection offers meanwhile.
const host = vi.hoisted(() => ({
  offline: false,
  mint: (async () => null) as () => Promise<string | null>,
}));
// The websites list: what the host answers, how often it was read, and each change of the switch.
const list = vi.hoisted(() => ({
  result: null as unknown,
  reads: 0,
  sealed: [] as boolean[],
  maySeal: "granted",
}));
const SEAL = vi.hoisted(() => ({ seal: true }));
const RULE = vi.hoisted(() => ({ rule: true }));
const MAY_SEAL = vi.hoisted(() => ({ maySeal: true }));
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});

vi.mock("react-native", async () => {
  const { useImperativeHandle } = await import("react");
  return {
    View: ({ children, style, ref, accessibilityViewIsModal }: Props) => {
      useImperativeHandle(ref as never, () => ({
        measureInWindow: (done: (x: number, y: number) => void) => done(0, place.top),
      }));
      return (
        <div
          style={style as Record<string, number> | undefined}
          aria-modal={accessibilityViewIsModal === true ? true : undefined}
        >
          {children}
        </div>
      );
    },
    Pressable: ({ children, onPress, disabled, accessibilityLabel }: Props) => (
      <button
        type="button"
        aria-label={accessibilityLabel as string | undefined}
        disabled={disabled === true}
        onClick={onPress as () => void}
      >
        {children as ReactNode}
      </button>
    ),
    Modal: ({ children }: Props) => <div data-modal="">{children as ReactNode}</div>,
    Text: ({ children }: Props) => <span>{children}</span>,
    TextInput: () => <input />,
    ActivityIndicator: () => <progress />,
    AccessibilityInfo: { announceForAccessibility: () => {} },
    StyleSheet: { hairlineWidth: 1 },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    Platform: { OS: "ios" },
  };
});
vi.mock("../../../components/ui/HoldDragRow", () => ({ HELD_ROW_PRESS: {} }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
// What the phone's visual needs around it; the page itself is the WebView's props, driven below.
vi.mock("react-native-webview", async () => {
  const { useState } = await import("react");
  let mounts = 0;
  return {
    WebView: (props: Props) => {
      const source = props.source as { readonly uri: string };
      const uri = source.uri.split("#", 1)[0]!;
      // Which mount this is: a page loaded again is a new WebView.
      const [mount] = useState(() => ++mounts);
      frames.set(uri, { ...props, mount });
      return <div data-frame={uri} />;
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: Props) => <>{children}</>,
  SafeAreaView: ({ children }: Props) => <>{children}</>,
}));
vi.mock("uniwind", () => ({ useResolveClassNames: () => ({}) }));
vi.mock("../../../components/ui/ErrorBanner", () => ({
  ErrorBanner: ({ message }: Props) => <p role="alert">{message as string}</p>,
}));
vi.mock("../../../components/ui/ThemedSwitch", () => ({
  ThemedSwitch: ({ accessibilityLabel, value, onValueChange }: Props) => (
    <button
      type="button"
      aria-label={accessibilityLabel as string}
      onClick={() => (onValueChange as (next: boolean) => void)(value !== true)}
    />
  ),
}));
vi.mock("../../../components/ui/RowPressable", () => ({
  RowPressable: ({ children, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {children}
    </button>
  ),
}));
vi.mock("../../../lib/attachmentDownload", () => ({
  downloadAndShareAttachment: async () => true,
  shareGeneratedAttachment: async () => true,
}));
vi.mock("../../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: async () => true }));
vi.mock("../../../state/assets", () => ({
  useAssetUrlState: (_environment: unknown, resource: { readonly attachmentId: string }) =>
    host.offline
      ? { _tag: "Failure", reason: "disconnected" }
      : { _tag: "Success", url: `https://host.example/visual/${resource.attachmentId}` },
  refreshAssetUrl: () => host.mint(),
}));
vi.mock("../../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      () =>
      async ({
        input,
      }: {
        readonly input: {
          readonly host?: string;
          readonly attachmentId?: string;
          readonly sealed?: boolean;
        };
      }) => {
        if (input.sealed !== undefined) {
          list.sealed.push(input.sealed);
          return AsyncResult.success({});
        }
        if (input.attachmentId !== undefined) {
          tapped.push(input.attachmentId);
          return AsyncResult.success({
            attachmentId: input.attachmentId,
            waits: true,
            tap: "viewer-own-tap",
          });
        }
        allowed.push(input.host!);
        return AsyncResult.success({});
      },
  };
});
vi.mock("../../threads/HtmlRenderWebView", () => ({
  useHtmlRenderTheme: () => ({ appearance: "light", variables: {} }),
}));
vi.mock("../components/AvalonWorkPieces", () => ({
  AvalonWorkPrivateMark: () => null,
  AvalonFoldSection: ({ title, summary, open, onOpenChange, children }: Props) => (
    <section>
      <button
        type="button"
        onClick={() => (onOpenChange as (next: boolean) => void)(open !== true)}
      >
        {title as string}
      </button>
      {summary as string}
      {open === true ? children : null}
    </section>
  ),
}));
vi.mock("../state/avalonClient", () => ({
  avalonClient: {
    visualHostAllow: { permissionAtom: () => null },
    visualSeal: { permissionStateAtom: () => MAY_SEAL },
    visualHosts: () => SEAL,
    visualRuleMoves: () => RULE,
  },
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    ...(await importOriginal<typeof import("@effect/atom-react")>()),
    useAtomValue: (atom: unknown) =>
      atom === RULE
        ? place.rule
        : atom === MAY_SEAL
          ? list.maySeal
          : atom === SEAL
            ? (list.result ??
              AsyncResult.success({ orgId: "org-1", hosts: [], sealed: place.sealed }))
            : true,
    useAtomRefresh: () => () => {
      list.reads += 1;
    },
  };
});

import { AssetAttachmentNotFoundError } from "@t3tools/contracts/assets";
import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { AvalonVisualHosts } from "../AvalonVisualHosts";
import { AvalonVisual } from "./AvalonVisual";
import { AvalonVisualHostAsk } from "./AvalonVisualHostAsk";

function ask(
  name: string,
  frameHeight: number,
  asked: string[],
  answer: () => Promise<{ readonly ok: true } | { readonly cause: unknown }>,
  decline: () => void,
) {
  return (
    <AvalonVisualHostAsk
      host={name}
      frameHeight={frameHeight}
      allow={(each) => {
        asked.push(each);
        return answer();
      }}
      onAllowed={() => {}}
      onDecline={decline}
    />
  );
}

async function card(
  answer: () => Promise<{ readonly ok: true } | { readonly cause: unknown }>,
  name = "tiles.example.com",
) {
  const asked: string[] = [];
  let declined = 0;
  const decline = () => (declined += 1);
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(ask(name, 240, asked, answer, decline)));
  const buttons = () => [...host.querySelectorAll("button")].map((each) => each.textContent);
  const button = (text: string) =>
    [...host.querySelectorAll("button")].find((each) => each.textContent === text)!;
  return {
    host,
    asked,
    declined: () => declined,
    buttons,
    disabled: (text: string) => button(text).disabled,
    press: (text: string) => act(async () => button(text).click()),
    /** Lets time pass with the row where it is. */
    wait: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    settle: () => act(async () => vi.advanceTimersByTime(AVALON_SETTLE_MS)),
    show: (next: string, frameHeight: number) =>
      act(async () => root.render(ask(next, frameHeight, asked, answer, decline))),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  place.top = 400;
  place.sealed = true;
  place.rule = 0;
  allowed.length = 0;
  tapped.length = 0;
  host.offline = false;
  host.mint = async () => null;
  list.result = null;
  list.reads = 0;
  list.sealed.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the warning before the one tap that allows the host", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.host.textContent).toContain(
    `${AVALON_CARD_COPY.asksToLoadFrom} tiles.example.com.`,
  );
  // The phone's translated words are the shared English web shows.
  expect(screen.host.textContent).toContain(AVALON_CARD_COPY.allowHostTitle);
  expect(screen.host.textContent).toContain(AVALON_CARD_COPY.allowHostDetail);
  expect(screen.buttons()).toEqual([AVALON_CARD_COPY.visualAllowAll, "No"]);
  expect(screen.asked).toEqual([]);
  await screen.settle();
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
  expect(screen.declined()).toBe(0);
});

it("takes no tap in the first moment after the ask appears, and no tap is kept for later", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.disabled(AVALON_CARD_COPY.visualAllowAll)).toBe(true);
  expect(screen.disabled("No")).toBe(false);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  await screen.wait(AVALON_SETTLE_MS - 1);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  await screen.wait(1);
  expect(screen.asked).toEqual([]);
  expect(screen.disabled(AVALON_CARD_COPY.visualAllowAll)).toBe(false);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
});

it("takes no tap again when the frame above changes height and moves the row", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.settle();
  await screen.show("tiles.example.com", 80);
  expect(screen.disabled(AVALON_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  // Back where it was is still a move: the row waits from the last change.
  await screen.wait(AVALON_SETTLE_MS - 100);
  await screen.show("tiles.example.com", 240);
  await screen.wait(AVALON_SETTLE_MS - 1);
  expect(screen.disabled(AVALON_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.wait(1);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
});

it("treats another address as a new ask and only ever allows the one shown while it waited", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.settle();
  await screen.show("cdn.example.net", 240);
  expect(screen.host.textContent).toContain("cdn.example.net");
  expect(screen.disabled(AVALON_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  await screen.settle();
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["cdn.example.net"]);
});

it("names a look-alike host the way it reads beside the address", async () => {
  await using screen = await card(async () => ({ ok: true }), "xn--pple-43d.com");
  expect(screen.host.textContent).toContain("xn--pple-43d.com");
  expect(screen.host.textContent).toContain("(shown as “аpple.com”)");
  expect(screen.host.textContent).toContain(AVALON_CARD_COPY.allowHostDetail);
});

it("declines at once without allowing anything", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.press("No");
  expect(screen.declined()).toBe(1);
  expect(screen.asked).toEqual([]);
});

it("after a refusal says why and offers only No, never Allow again", async () => {
  await using screen = await card(async () => ({
    cause: new AvalonChatError({
      reason: "not_allowed",
      message: "Only the owner can allow hosts.",
    }),
  }));
  await screen.settle();
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.host.textContent).toContain("Only the owner can allow hosts.");
  expect(screen.buttons()).toEqual(["No"]);
  await screen.press("No");
  expect(screen.declined()).toBe(1);
});

it("after no answer offers Try again, which asks again in one tap with the warning still shown", async () => {
  await using screen = await card(async () => ({ cause: new Error("socket closed") }));
  await screen.settle();
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(screen.buttons()).toEqual(["Try again", "No"]);
  expect(screen.host.textContent).toContain(AVALON_CARD_COPY.allowHostDetail);
  await screen.press("Try again");
  expect(screen.asked).toEqual(["tiles.example.com", "tiles.example.com"]);
});

interface Shown {
  readonly attachmentId: string;
  readonly height: number;
}

// Each test its own ids: the phone remembers a visual's measured height across mounts.
const two = (test: string): ReadonlyArray<Shown> => [
  { attachmentId: `${test}-upper`, height: 700 },
  { attachmentId: `${test}-lower`, height: 80 },
];

function visuals(shown: ReadonlyArray<Shown>) {
  return (
    <>
      {shown.map(({ attachmentId, height }) => (
        <AvalonVisual
          key={attachmentId}
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
          visual={{ attachmentId, title: "Sales by region", height }}
        />
      ))}
    </>
  );
}

async function stack(shown: ReadonlyArray<Shown>) {
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(visuals(shown)));
  const uri = (index: number) => `https://host.example/visual/${shown[index]!.attachmentId}`;
  const allow = () =>
    [...host.querySelectorAll("button")].find(
      (each) => each.textContent === AVALON_CARD_COPY.visualAllowAll,
    )!;
  return {
    host,
    allow,
    // What a page posts up, forged here as a hostile page can forge it.
    post: (index: number, data: Record<string, unknown>, at = uri(index)) =>
      act(async () => {
        const onMessage = frames.get(at)!.onMessage as (event: unknown) => void;
        onMessage({
          nativeEvent: { url: at, data: JSON.stringify({ avalonVisual: true, ...data }) },
        });
      }),
    uri,
    frameHeight: (index: number) =>
      // The WebView's own view, the flex wrapper, then the measured box.
      host.querySelector(`[data-frame^="${uri(index)}"]`)!.parentElement!.parentElement!
        .parentElement!.style.height,
    show: (next: ReadonlyArray<Shown>) => act(async () => root.render(visuals(next))),
    tap: () => act(async () => allow().click()),
    wait: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("loads what an open visual asks for with no ask at all", async () => {
  place.sealed = false;
  await using screen = await stack(two("open"));
  await screen.post(1, { type: "blocked", host: "tiles.example.com" });
  expect(screen.host.textContent).not.toContain("tiles.example.com");
  expect(screen.allow()).toBeUndefined();
});

it("lets every other visual size itself while a sealed visual's ask waits unanswered", async () => {
  await using screen = await stack(two("unfrozen"));
  await screen.post(0, { type: "height", height: 700 });
  await screen.post(1, { type: "blocked", host: "evil.example" });
  await screen.wait(AVALON_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
  // The visual above grows, which moves the ask's row on screen: that alone makes it wait again.
  place.top = 100;
  await screen.post(0, { type: "height", height: 300 });
  expect(screen.frameHeight(0)).toBe("300px");
  expect(screen.allow().disabled).toBe(true);
  await screen.wait(AVALON_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
});

it("keeps the ask armed when a visual moves without moving the ask's own row", async () => {
  const shown = two("below");
  await using screen = await stack(shown);
  await screen.post(0, { type: "blocked", host: "evil.example" });
  await screen.wait(AVALON_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
  await screen.post(1, { type: "height", height: 500 });
  expect(screen.frameHeight(1)).toBe("500px");
  await screen.show([shown[0]!]);
  expect(screen.allow().disabled).toBe(false);
  await screen.tap();
  expect(allowed).toEqual(["evil.example"]);
});

it("takes no tap when a visual above moves anyway, until the row has sat still again", async () => {
  const shown = two("forced");
  await using screen = await stack(shown);
  await screen.post(1, { type: "blocked", host: "evil.example" });
  await screen.wait(AVALON_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
  // The upper visual never measured itself, so a new card height still reaches its frame.
  place.top = 220;
  await screen.show([{ ...shown[0]!, height: 120 }, shown[1]!]);
  expect(screen.frameHeight(0)).toBe("120px");
  expect(screen.allow().disabled).toBe(true);
  await screen.tap();
  expect(allowed).toEqual([]);
  await screen.wait(AVALON_SETTLE_MS);
  await screen.tap();
  expect(allowed).toEqual(["evil.example"]);
});

it("offers one tap when the server says the page waits, and reloads it once the tap is kept", async () => {
  place.sealed = false;
  await using screen = await stack(two("waits"));
  await screen.post(1, { type: "height", height: 240 });
  await screen.post(1, { type: "waits" });
  expect(screen.host.textContent).toContain(AVALON_OUTSIDE_MEDIA_COPY.page.waits);
  // The footer leaves the local frame in place without granting outside content.
  expect(frames.has(screen.uri(1) + "?tap=viewer-own-tap")).toBe(false);
  expect(screen.frameHeight(1)).toBe("240px");
  // A waiting page asks for no host: its tap is the one way it loads from outside.
  place.sealed = true;
  await screen.post(1, { type: "blocked", host: "tiles.example.com" });
  expect(screen.allow()).toBeUndefined();
  const load = [...screen.host.querySelectorAll("button")].find((each) =>
    each.textContent?.includes(AVALON_OUTSIDE_MEDIA_COPY.page.load),
  )!;
  // As every host ask, the tap counts only once the notice has sat still.
  expect(load.disabled).toBe(true);
  await act(async () => load.click());
  expect(tapped).toEqual([]);
  await screen.wait(AVALON_SETTLE_MS);
  expect(load.disabled).toBe(false);
  await act(async () => load.click());
  expect(tapped).toEqual(["waits-lower"]);
  // The spent notice stays alongside the measured frame until the reload reports its height.
  expect(screen.host.textContent).toContain(AVALON_OUTSIDE_MEDIA_COPY.page.waits);
  expect(screen.frameHeight(1)).toBe("240px");
  // The page loads again at this viewer's own tapped address.
  const tappedAt = `${screen.uri(1)}?tap=viewer-own-tap`;
  expect(frames.has(tappedAt)).toBe(true);
  await screen.post(1, { type: "height", height: 240 }, tappedAt);
  expect(screen.host.textContent).not.toContain(AVALON_OUTSIDE_MEDIA_COPY.page.waits);
  expect(screen.frameHeight(1)).toBe("240px");
});

const button = (host: HTMLElement, text: string) =>
  [...host.querySelectorAll("button")].find(
    (each) =>
      each.textContent?.includes(text) ||
      each.getAttribute("aria-label")?.includes(text) ||
      each.getAttribute("title")?.includes(text),
  );

it("a page keeps its local frame while it waits, inline and in full screen, with no way to share it", async () => {
  place.sealed = false;
  const shown = [{ attachmentId: "full-waits", height: 200 }];
  await using screen = await stack(shown);
  await screen.post(0, { type: "policy", shareable: true });
  expect(button(screen.host, "Save or share")).toBeUndefined();
  await screen.post(0, { type: "waits" });
  await act(async () => button(screen.host, "Full screen")!.click());
  const modal = screen.host.querySelector("[data-modal]")!;
  // VoiceOver stays in the viewer: its first view is the modal one.
  expect(modal.querySelector("div")?.getAttribute("aria-modal")).toBe("true");
  expect(modal.textContent).toContain(AVALON_OUTSIDE_MEDIA_COPY.page.waits);
  expect(modal.querySelector("[data-frame]")?.getAttribute("data-frame")).toBe(screen.uri(0));
  expect(tapped).toEqual([]);
  expect(button(modal as HTMLElement, "Save or share")).toBeUndefined();
});

it("an open page loads again when the company's chart rule moves, with nobody reloading", async () => {
  place.sealed = false;
  const shown = [{ attachmentId: "rule-moves", height: 200 }];
  await using screen = await stack(shown);
  const before = frames.get(screen.uri(0))!.mount;
  await screen.show(shown);
  expect(frames.get(screen.uri(0))!.mount).toBe(before);
  place.rule = 1;
  await screen.show(shown);
  expect(frames.get(screen.uri(0))!.mount).not.toBe(before);
});

it("a tapped page served waiting again offers its tap again, never a stuck notice", async () => {
  place.sealed = false;
  await using screen = await stack(two("again"));
  await screen.post(1, { type: "waits" });
  await screen.wait(AVALON_SETTLE_MS);
  const load = () => button(screen.host, AVALON_OUTSIDE_MEDIA_COPY.page.load)!;
  await act(async () => load().click());
  expect(load().disabled).toBe(true);
  // The reload came back waiting: the notice is live again.
  await screen.post(1, { type: "waits" }, `${screen.uri(1)}?tap=viewer-own-tap`);
  expect(load().disabled).toBe(false);
});

/** The visual opened on the whole screen, as the person sees it over the chat. */
async function fullScreen(attachmentId: string) {
  const shown = [{ attachmentId, height: 200 }];
  const screen = await stack(shown);
  const inline = frames.get(screen.uri(0))!.mount;
  await act(async () => button(screen.host, "Full screen")!.click());
  const modal = () => screen.host.querySelector<HTMLElement>("[data-modal]");
  return {
    ...screen,
    inline,
    modal,
    /** The frame in the chat, apart from the one over it. */
    chatFrame: () =>
      [...screen.host.querySelectorAll("[data-frame]")].find((each) => !modal()?.contains(each)),
    // The last frame drawn is the one over the chat.
    fails: (at = screen.uri(0)) => act(async () => (frames.get(at)!.onError as () => void)()),
    press: (text: string) => act(async () => button(modal()!, text)!.click()),
    again: () => screen.show(shown),
  };
}

it("a full screen visual that can't load stays open with a way to try again, over a kept frame", async () => {
  place.sealed = false;
  await using screen = await fullScreen("full-fails");
  const before = screen.chatFrame();
  const fresh = "https://host.example/visual/fresh";
  host.mint = async () => fresh;
  await screen.fails();
  // One new address by itself, then it is the person's to ask.
  expect(screen.modal()!.querySelector("[data-frame]")?.getAttribute("data-frame")).toBe(fresh);
  await screen.fails(fresh);
  expect(screen.modal()!.textContent).toContain("Couldn't load this visual.");
  expect(button(screen.modal()!, "Close")).toBeDefined();
  await screen.press("Try again");
  expect(screen.modal()!.querySelector("[data-frame]")).not.toBeNull();
  expect(screen.chatFrame()).toBe(before);
});

it("a visual with no connection is not called gone, and comes back with the connection", async () => {
  place.sealed = false;
  await using screen = await fullScreen("full-offline");
  host.offline = true;
  await screen.again();
  await screen.fails();
  expect(screen.modal()!.textContent).toContain("Check your connection");
  expect(screen.modal()!.textContent).not.toContain("no longer available");
  await screen.press("Try again");
  expect(screen.modal()!.textContent).toContain("Check your connection");
  host.offline = false;
  await screen.again();
  expect(screen.modal()!.querySelector("[data-frame]")).not.toBeNull();
});

it("only the host's own answer calls a visual gone, and that offers no retry", async () => {
  place.sealed = false;
  await using screen = await fullScreen("full-gone");
  host.mint = async () => {
    throw new AssetAttachmentNotFoundError({
      resource: { _tag: "attachment", attachmentId: "full-gone" },
    });
  };
  await screen.fails();
  expect(screen.modal()!.textContent).toContain("This visual is no longer available.");
  expect(button(screen.modal()!, "Try again")).toBeUndefined();
  await screen.press("Close");
  expect(screen.modal()).toBeNull();
});

it("a sealed visual asks for its host on the full screen too, and allowing it keeps it open", async () => {
  await using screen = await fullScreen("full-blocked");
  // The newest frame at this address is the one over the chat.
  await screen.post(0, { type: "blocked", host: "tiles.example.com" });
  expect(screen.modal()!.textContent).toContain("tiles.example.com");
  await screen.wait(AVALON_SETTLE_MS);
  const modal = screen.modal();
  const mount = frames.get(screen.uri(0))!.mount;
  await screen.press(AVALON_CARD_COPY.visualAllowAll);
  expect(allowed).toEqual(["tiles.example.com"]);
  expect(screen.modal()).toBe(modal);
  expect(frames.get(screen.uri(0))!.mount).not.toBe(mount);
});

async function hostsList() {
  const at = document.createElement("div");
  const root = createRoot(at);
  const render = () =>
    act(async () =>
      root.render(
        <AvalonVisualHosts
          environmentId={EnvironmentId.make("env-1")}
          orgId={AvalonOrgId.make("org-1")}
        />,
      ),
    );
  const press = (text: string) => act(async () => button(at, text)!.click());
  await render();
  await press("Advanced");
  return {
    at,
    render,
    press,
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("someone who isn't an owner reads who can seal charts, with no switch to press", async () => {
  list.maySeal = "refused";
  const at = document.createElement("div");
  const root = createRoot(at);
  await act(async () =>
    root.render(
      <AvalonVisualHosts
        environmentId={EnvironmentId.make("env-1")}
        orgId={AvalonOrgId.make("org-1")}
      />,
    ),
  );
  expect(at.textContent).toContain("Only an owner can choose where charts load from.");
  expect(button(at, "Advanced")).toBeUndefined();
  await act(async () => root.unmount());
  list.maySeal = "granted";
});

it("the websites list opens under its switch and closes again", async () => {
  await using screen = await hostsList();
  await screen.press("Websites charts can load from");
  expect(screen.at.querySelector("input")).not.toBeNull();
  // The switch that made the list matter is still there to turn off.
  expect(button(screen.at, "Seal charts")).toBeDefined();
  await screen.press("Done");
  expect(screen.at.querySelector("input")).toBeNull();
  await screen.press("Websites charts can load from");
  await screen.press("Seal charts");
  expect(list.sealed).toEqual([false]);
  expect(screen.at.querySelector("input")).toBeNull();
});

it("folding Advanced closes the websites list with it, and unfolding doesn't bring it back", async () => {
  await using screen = await hostsList();
  await screen.press("Websites charts can load from");
  expect(screen.at.querySelector("input")).not.toBeNull();
  await screen.press("Advanced");
  expect(screen.at.querySelector("input")).toBeNull();
  await screen.press("Advanced");
  expect(screen.at.querySelector("input")).toBeNull();
  expect(button(screen.at, "Websites charts can load from")).toBeDefined();
});

it("a switch whose state couldn't be read is an error to retry, never an off switch", async () => {
  list.result = AsyncResult.failure(Cause.fail(new Error("socket closed")));
  await using screen = await hostsList();
  expect(button(screen.at, "Seal charts")).toBeUndefined();
  expect(screen.at.textContent).toContain("Couldn't load the chart settings");
  await screen.press("Couldn't load the chart settings");
  expect(list.reads).toBe(1);
  list.result = null;
  await screen.render();
  expect(button(screen.at, "Seal charts")).toBeDefined();
});
