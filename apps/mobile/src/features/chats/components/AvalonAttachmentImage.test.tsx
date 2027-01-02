import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ComponentProps, ReactNode } from "react";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";
import type { AssetUrlState } from "../../../state/assets";
import type { MessageImage } from "../../threads/ThreadFeed";
import { AvalonAttachmentImage } from "./AvalonAttachmentImage";
import { AvalonBillPicture } from "./AvalonBillPicture";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

const original = "https://host.example/api/assets/one.signature/photo.png";
const renewed = "https://host.example/api/assets/two.signature/photo.png";
const signed = (url: string): AssetUrlState => ({ _tag: "Success", url, expiresAt: 0 });
let asset: AssetUrlState = signed(original);
/** What the host answers the next time it is asked for a fresh address. */
let answer: AssetUrlState = signed(renewed);
let image: Pick<ComponentProps<typeof MessageImage>, "source" | "onLoad" | "onError">;
let forceTile = false;
// The app's own state: whoever shows the picture draws again when its address changes.
const shown = new Set<() => void>();
const useAsset = () =>
  useSyncExternalStore(
    (changed) => {
      shown.add(changed);
      return () => shown.delete(changed);
    },
    () => asset,
  );
const refresh = vi.fn(async () => {
  asset = answer;
  for (const changed of shown) changed();
  return answer._tag === "Success" ? answer.url : null;
});

vi.mock("react-native", () => {
  const box = ({ children }: Props) => <div>{children}</div>;
  return {
    Platform: { OS: "ios" },
    useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
    View: box,
    Text: ({ children }: Props) => <span>{children}</span>,
    TextInput: () => null,
    ActivityIndicator: () => <progress />,
    Pressable: ({ children, onPress, disabled, accessibilityLabel }: Props) => (
      <button
        type="button"
        aria-label={accessibilityLabel as string}
        disabled={disabled === true}
        onClick={onPress as () => void}
      >
        {children}
      </button>
    ),
  };
});
vi.mock("expo-image", () => ({
  Image: (props: typeof image) => {
    image = props;
    return <img alt="" />;
  },
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/FilePreviewGallery", () => ({
  useFilePreviewGallery: () => (source: unknown) => source,
}));
vi.mock("../../../components/ui/NativePresentation", () => ({
  PresentationSource: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../state/assets", () => ({
  useImageAssetUrlState: () => useAsset(),
  useRefreshAssetUrl: () => refresh,
}));
vi.mock("../../threads/ThreadFeed", () => ({
  MessageImage: (props: ComponentProps<typeof MessageImage>) => {
    image = props;
    return <img alt="" />;
  },
}));
vi.mock("../state/avalonAttachmentTile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/avalonAttachmentTile")>();
  return {
    ...actual,
    useAvalonImageTile: (
      ...[environment, resource, signedUrl, mime, preferTile]: Parameters<
        typeof actual.useAvalonImageTile
      >
    ) => actual.useAvalonImageTile(environment, resource, signedUrl, mime, forceTile || preferTile),
  };
});

beforeEach(() => {
  forceTile = false;
  asset = signed(original);
  answer = signed(renewed);
  refresh.mockClear();
});

async function draw(element: ReactNode) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  const button = (label: string) =>
    container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  return {
    container,
    button,
    show: (next: ReactNode) => act(async () => root.render(next)),
    press: (label: string) => act(async () => button(label)!.click()),
    fail: () => act(async () => image.onError?.()),
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

const opened = vi.fn();
const environmentId = EnvironmentId.make("device");
const attachment = (attachmentId = "avalon-photo", unposted = false) => (
  <AvalonAttachmentImage
    environmentId={environmentId}
    attachmentId={attachmentId}
    unposted={unposted}
    name="photo.png"
    mimeType="image/png"
    className=""
    onPressPreview={opened}
  />
);
const receipt = { attachmentId: "bill", name: "receipt.jpg", mimeType: "image/jpeg" };
const bill = (large: boolean) => (
  <AvalonBillPicture
    file={receipt}
    picture={receipt}
    name="receipt.jpg"
    environmentId={environmentId}
    large={large}
    onPreview={opened}
  />
);

it("refreshes an expired signed image when its tile and original both fail", async () => {
  forceTile = true;
  await using screen = await draw(attachment());
  expect(image.source).toMatchObject({ uri: original + "?avalonTile=256" });
  await screen.fail();
  expect(image.source).toMatchObject({ uri: original });
  expect(refresh).not.toHaveBeenCalled();
  await screen.fail();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(image.source).toMatchObject({ uri: renewed + "?avalonTile=256" });
  await screen.fail();
  await screen.fail();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("requests the signed original for a phone chat bubble", async () => {
  await using screen = await draw(attachment());
  expect(image.source).toMatchObject({ uri: original });
  await screen.fail();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(image.source).toMatchObject({ uri: renewed });
});

const PLACES = [
  ["a chat picture", "photo.png", () => attachment()],
  ["a bill's thumbnail", "receipt.jpg", () => bill(false)],
  ["the Bill Fix picture", "receipt.jpg", () => bill(true)],
] as const;

it.each(PLACES)(
  "%s the host won't sign says so, and Try again brings it",
  async (_, name, view) => {
    asset = { _tag: "Failure", reason: "failed" };
    await using screen = await draw(view());
    expect(screen.container.querySelector("img, progress")).toBeNull();
    expect(screen.container.textContent).toContain(name);
    await screen.press(`Try again: ${name}`);
    expect(screen.button(`Try again: ${name}`)).toBeNull();
    expect(image.source).toMatchObject({ uri: renewed });
  },
);

it.each(PLACES)(
  "%s that won't draw is asked for once more, then keeps its name, Try again and Open",
  async (_, name, view) => {
    opened.mockClear();
    await using screen = await draw(view());
    await screen.fail();
    expect(image.source).toMatchObject({ uri: renewed });
    await screen.fail();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.container.querySelector("img, progress")).toBeNull();
    expect(screen.container.textContent).toContain(name);
    await screen.press(`Open ${name}`);
    expect(opened).toHaveBeenCalledTimes(1);
    // The same address again: it must load anew, not stay on the failure.
    await screen.press(`Try again: ${name}`);
    expect(screen.container.querySelector("img")).not.toBeNull();
  },
);

it("only a picture still on its way shows a spinner", async () => {
  asset = { _tag: "Loading" };
  await using screen = await draw(attachment());
  expect(screen.container.querySelector("progress")).not.toBeNull();
  expect(screen.button("Try again: photo.png")).toBeNull();
});

it("a retry with no connection keeps the picture's place and offers another", async () => {
  asset = { _tag: "Failure", reason: "disconnected" };
  answer = asset;
  await using screen = await draw(attachment());
  await screen.press("Try again: photo.png");
  expect(screen.container.textContent).toContain("Couldn't reach Avalon Flow");
  expect(screen.button("Try again: photo.png")!.disabled).toBe(false);
});

it("an answer that comes after its row took another picture leaves that one alone", async () => {
  await using screen = await draw(attachment());
  let answered: (url: string | null) => void = () => {};
  refresh.mockImplementationOnce(() => new Promise((resolve) => (answered = resolve)));
  await screen.fail();
  expect(screen.container.querySelector("progress")).not.toBeNull();
  await screen.show(attachment("another-photo"));
  // The second picture fails for good while the first is still being asked for.
  await screen.fail();
  await screen.fail();
  expect(screen.button("Try again: photo.png")).not.toBeNull();
  await act(async () => answered(null));
  expect(screen.button("Try again: photo.png")).not.toBeNull();
  expect(screen.container.querySelector("img")).toBeNull();
});

it("a picture on screen isn't loaded anew by the answer for the one its row showed before", async () => {
  await using screen = await draw(attachment());
  let answered: (url: string | null) => void = () => {};
  refresh.mockImplementationOnce(() => new Promise((resolve) => (answered = resolve)));
  await screen.fail();
  await screen.show(attachment("another-photo"));
  const before = screen.container.querySelector("img");
  expect(before).not.toBeNull();
  await act(async () => answered(original));
  expect(screen.container.querySelector("img")).toBe(before);
});

it("a picture still being sent with no connection waits, with no retry that could do nothing", async () => {
  asset = { _tag: "Failure", reason: "disconnected" };
  await using screen = await draw(attachment("avalon-photo", true));
  expect(screen.container.querySelector("progress")).not.toBeNull();
  expect(screen.button("Try again: photo.png")).toBeNull();
});
