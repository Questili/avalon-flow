import { KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { KIN_SETTLE_MS } from "@t3tools/client-runtime/kin/react/kinSettled";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const frames = vi.hoisted(() => new Map<string, Record<string, unknown>>());
const allowed = vi.hoisted(() => [] as string[]);
vi.hoisted(() => {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
});

vi.mock("react-native", () => ({
  View: ({ children, style }: Props) => (
    <div style={style as Record<string, number> | undefined}>{children}</div>
  ),
  Pressable: ({ children, onPress, disabled }: Props) => (
    <button type="button" disabled={disabled === true} onClick={onPress as () => void}>
      {children as ReactNode}
    </button>
  ),
  Modal: () => null,
  Platform: { OS: "ios" },
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../../lib/fontFamilies", () => ({ MOBILE_MONO_FONT_FAMILIES: { system: "Menlo" } }));
// What the phone's visual needs around it; the page itself is the WebView's props, driven below.
vi.mock("react-native-webview", () => ({
  WebView: (props: Props) => {
    const source = props.source as { readonly uri: string };
    const uri = source.uri.split("#", 1)[0]!;
    frames.set(uri, props);
    return <div data-frame={uri} />;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: Props) => <>{children}</>,
  SafeAreaView: ({ children }: Props) => <>{children}</>,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: () => {}, confirm: () => {} }));
vi.mock("../../../lib/attachmentDownload", () => ({
  downloadAndShareAttachment: async () => true,
  shareGeneratedAttachment: async () => true,
}));
vi.mock("../../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: async () => true }));
vi.mock("../../../state/assets", () => ({
  useAssetUrlState: (_environment: unknown, resource: { readonly attachmentId: string }) => ({
    _tag: "Success",
    url: `https://host.example/visual/${resource.attachmentId}`,
  }),
  useRefreshAssetUrl: () => async () => null,
}));
vi.mock("../../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand:
      () =>
      async ({ input }: { readonly input: { readonly host: string } }) => {
        allowed.push(input.host);
        return AsyncResult.success({});
      },
  };
});
vi.mock("../../threads/HtmlRenderWebView", () => ({
  useHtmlRenderTheme: () => ({ appearance: "light", variables: {} }),
}));
vi.mock("../components/KinWorkPieces", () => ({ KinWorkPrivateMark: () => null }));
vi.mock("../state/kinClient", () => ({
  kinClient: { visualHostAllow: { permissionAtom: () => null } },
}));
vi.mock("@effect/atom-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@effect/atom-react")>()),
  useAtomValue: () => true,
}));
vi.mock("./kinVisualMessage", () => ({ fromVisualPage: () => true }));

import { EnvironmentId, KinChatError, KinOrgId } from "@t3tools/contracts";

import { KinVisual } from "./KinVisual";
import { KinVisualHostAsk } from "./KinVisualHostAsk";

function ask(
  name: string,
  frameHeight: number,
  asked: string[],
  answer: () => Promise<{ readonly ok: true } | { readonly cause: unknown }>,
  decline: () => void,
) {
  return (
    <KinVisualHostAsk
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
    settle: () => act(async () => vi.advanceTimersByTime(KIN_SETTLE_MS)),
    show: (next: string, frameHeight: number) =>
      act(async () => root.render(ask(next, frameHeight, asked, answer, decline))),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

it("shows the warning before the one tap that allows the host", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.host.textContent).toContain(`${KIN_CARD_COPY.asksToLoadFrom} tiles.example.com.`);
  // The phone's translated words are the shared English web shows.
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostTitle);
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
  expect(screen.buttons()).toEqual([KIN_CARD_COPY.visualAllowAll, "Not now"]);
  expect(screen.asked).toEqual([]);
  await screen.settle();
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
  expect(screen.declined()).toBe(0);
});

it("takes no tap in the first moment after the ask appears, and no tap is kept for later", async () => {
  await using screen = await card(async () => ({ ok: true }));
  expect(screen.disabled(KIN_CARD_COPY.visualAllowAll)).toBe(true);
  expect(screen.disabled("Not now")).toBe(false);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  await screen.wait(KIN_SETTLE_MS - 1);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  await screen.wait(1);
  expect(screen.asked).toEqual([]);
  expect(screen.disabled(KIN_CARD_COPY.visualAllowAll)).toBe(false);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
});

it("takes no tap again when the frame above changes height and moves the row", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.settle();
  await screen.show("tiles.example.com", 80);
  expect(screen.disabled(KIN_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  // Back where it was is still a move: the row waits from the last change.
  await screen.wait(KIN_SETTLE_MS - 100);
  await screen.show("tiles.example.com", 240);
  await screen.wait(KIN_SETTLE_MS - 1);
  expect(screen.disabled(KIN_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.wait(1);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["tiles.example.com"]);
});

it("treats another address as a new ask and only ever allows the one shown while it waited", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.settle();
  await screen.show("cdn.example.net", 240);
  expect(screen.host.textContent).toContain("cdn.example.net");
  expect(screen.disabled(KIN_CARD_COPY.visualAllowAll)).toBe(true);
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual([]);
  await screen.settle();
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.asked).toEqual(["cdn.example.net"]);
});

it("names a look-alike host the way it reads beside the address", async () => {
  await using screen = await card(async () => ({ ok: true }), "xn--pple-43d.com");
  expect(screen.host.textContent).toContain("xn--pple-43d.com");
  expect(screen.host.textContent).toContain("(shown as “аpple.com”)");
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
});

it("declines at once without allowing anything", async () => {
  await using screen = await card(async () => ({ ok: true }));
  await screen.press("Not now");
  expect(screen.declined()).toBe(1);
  expect(screen.asked).toEqual([]);
});

it("after a refusal says why and offers only Not now, never Allow again", async () => {
  await using screen = await card(async () => ({
    cause: new KinChatError({ reason: "not_allowed", message: "Only the owner can allow hosts." }),
  }));
  await screen.settle();
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.host.textContent).toContain("Only the owner can allow hosts.");
  expect(screen.buttons()).toEqual(["Not now"]);
  await screen.press("Not now");
  expect(screen.declined()).toBe(1);
});

it("after no answer offers Try again, which asks again in one tap with the warning still shown", async () => {
  await using screen = await card(async () => ({ cause: new Error("socket closed") }));
  await screen.settle();
  await screen.press(KIN_CARD_COPY.visualAllowAll);
  expect(screen.buttons()).toEqual(["Try again", "Not now"]);
  expect(screen.host.textContent).toContain(KIN_CARD_COPY.allowHostDetail);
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
        <KinVisual
          key={attachmentId}
          environmentId={EnvironmentId.make("env-1")}
          orgId={KinOrgId.make("org-1")}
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
      (each) => each.textContent === KIN_CARD_COPY.visualAllowAll,
    )!;
  return {
    host,
    allow,
    // What a page posts up, forged here as a hostile page can forge it.
    post: (index: number, data: Record<string, unknown>) =>
      act(async () => {
        const onMessage = frames.get(uri(index))!.onMessage as (event: unknown) => void;
        onMessage({
          nativeEvent: { url: uri(index), data: JSON.stringify({ kinVisual: true, ...data }) },
        });
      }),
    frameHeight: (index: number) =>
      host.querySelector(`[data-frame="${uri(index)}"]`)!.parentElement!.parentElement!.style
        .height,
    show: (next: ReadonlyArray<Shown>) => act(async () => root.render(visuals(next))),
    tap: () => act(async () => allow().click()),
    wait: (ms: number) => act(async () => vi.advanceTimersByTime(ms)),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it("keeps every visual still while one asks, so a visual above can't slide the armed Allow", async () => {
  await using screen = await stack(two("still"));
  await screen.post(0, { type: "height", height: 700 });
  await screen.post(1, { type: "blocked", host: "evil.example" });
  await screen.wait(KIN_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
  await screen.post(0, { type: "height", height: 80 });
  expect(screen.frameHeight(0)).toBe("700px");
  expect(screen.allow().disabled).toBe(false);
});

it("takes no tap when a visual above moves anyway, until the row has sat still again", async () => {
  const shown = two("forced");
  await using screen = await stack(shown);
  await screen.post(1, { type: "blocked", host: "evil.example" });
  await screen.wait(KIN_SETTLE_MS);
  expect(screen.allow().disabled).toBe(false);
  // The upper visual never measured itself, so a new card height still reaches its frame.
  await screen.show([{ ...shown[0]!, height: 120 }, shown[1]!]);
  expect(screen.frameHeight(0)).toBe("120px");
  expect(screen.allow().disabled).toBe(true);
  await screen.tap();
  expect(allowed).toEqual([]);
  await screen.wait(KIN_SETTLE_MS);
  await screen.tap();
  expect(allowed).toEqual(["evil.example"]);
});

it("lets the other visuals move again once an open ask is gone", async () => {
  const shown = two("released");
  await using screen = await stack(shown);
  await screen.post(0, { type: "height", height: 700 });
  await screen.post(1, { type: "blocked", host: "evil.example" });
  await screen.post(0, { type: "height", height: 300 });
  expect(screen.frameHeight(0)).toBe("700px");
  await screen.show([shown[0]!]);
  expect(screen.frameHeight(0)).toBe("300px");
  await screen.post(0, { type: "height", height: 200 });
  expect(screen.frameHeight(0)).toBe("200px");
});
