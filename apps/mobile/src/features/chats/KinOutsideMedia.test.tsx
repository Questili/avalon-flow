import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vite-plus/test";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

// Every address a picture, video or kind check was handed: what the phone would fetch.
const loads = vi.hoisted(() => [] as Array<string>);
const load = (uri: unknown) => {
  if (typeof uri === "string" && uri !== "") loads.push(uri);
};

vi.mock("react-native", () => {
  const box = ({ children, accessibilityRole, accessibilityLabel, accessibilityHint }: Props) => (
    <div
      role={accessibilityRole as string | undefined}
      aria-label={accessibilityLabel as string | undefined}
      aria-description={accessibilityHint as string | undefined}
    >
      {children}
    </div>
  );
  return {
    Platform: { OS: "ios", select: (choices: { ios?: unknown }) => choices.ios },
    View: box,
    Text: box,
    Pressable: ({ children, onPress, accessibilityLabel, accessibilityHint }: Props) => (
      <button
        type="button"
        aria-label={accessibilityLabel as string}
        aria-description={accessibilityHint as string | undefined}
        onClick={onPress as () => void}
      >
        {children}
      </button>
    ),
  };
});
vi.mock("expo-image", () => ({
  Image: ({ source }: { readonly source: { readonly uri?: string } | null }) => {
    load(source?.uri);
    return <img alt="" />;
  },
}));
vi.mock("expo/fetch", () => ({
  fetch: (url: string) => {
    load(url);
    return new Promise(() => {});
  },
}));
vi.mock("../threads/ThreadMarkdownImage", () => ({
  ThreadMarkdownImageView: ({ uri }: { readonly uri: string | null }) => {
    load(uri);
    return <img alt="" />;
  },
}));
vi.mock("../../components/MediaVideoPlayer", () => ({
  MediaVideoPlayer: ({ uri }: { readonly uri: string | null }) => {
    load(uri);
    return <video />;
  },
}));
vi.mock("../../components/VideoAttachmentTile", () => ({
  VideoAttachmentTile: ({ thumbnailSource }: { readonly thumbnailSource: string | null }) => {
    load(thumbnailSource);
    return <video />;
  },
}));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/FilePreviewGallery", () => ({
  useFilePreviewGallery: () => (source: unknown) => source,
}));
vi.mock("../../state/assets", () => ({
  useAssetUrlState: () => ({ _tag: "Loading" }),
  useRefreshAssetUrl: () => async () => null,
}));
vi.mock("../../lib/assetImageSource", () => ({ assetImageCacheKey: () => "key" }));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenWebLink: () => {} }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <p>{children}</p>,
}));

const { PullRequestImageAttachment, PullRequestMedia } =
  await import("../pull-requests/PullRequestMedia");

async function draw(element: ReactNode) {
  loads.length = 0;
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, [Symbol.dispose]: () => act(() => root.unmount()) };
}

const IMAGE = "https://attacker.example/shot.png?d=1";
const VIDEO = "https:/attacker.example/clip.mp4?d=2";

describe("a pull request's lifted pictures and videos from outside", () => {
  it.each([
    ["a video", () => <PullRequestMedia url={VIDEO} kind="video" />, "Video", VIDEO],
    [
      "a compact video",
      () => <PullRequestMedia url={VIDEO} kind="video" compact />,
      "Video",
      VIDEO,
    ],
    [
      "a link of unknown kind",
      () => <PullRequestMedia url={IMAGE} kind="unknown" />,
      "Image",
      IMAGE,
    ],
    [
      "a picture",
      () => <PullRequestMedia url={IMAGE} kind="image" caption="shot" />,
      "Image: shot",
      IMAGE,
    ],
    [
      "an attachment tile",
      () => (
        <PullRequestImageAttachment
          url={IMAGE}
          caption="shot"
          source={{ kind: "image", uri: IMAGE }}
          gallery={[]}
        />
      ),
      "Image: shot",
      IMAGE,
    ],
  ])(
    "%s waits as a card showing its address, and loads only on a tap",
    async (_name, element, label, url) => {
      using screen = await draw(element());
      expect(loads).toEqual([]);
      const card = screen.container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      );
      expect(card?.textContent).toContain(new URL(url).href);
      await act(async () => card!.click());
      expect(loads.length).toBeGreaterThan(0);
    },
  );

  it("a pull request's own media from its forge still goes through the host, with no card", async () => {
    const { PullRequestMediaContext } = await import("../pull-requests/PullRequestMedia");
    using screen = await draw(
      <PullRequestMediaContext value={{ environmentId: "local" as never, cwd: "/repo" }}>
        <PullRequestMedia
          url="https://github.com/user-attachments/assets/2f8c1a90-1b2c-4d5e-8f90-abcdef123456"
          kind="video"
        />
      </PullRequestMediaContext>,
    );
    expect(screen.container.querySelector("button")).toBeNull();
    expect(screen.container.querySelector("video")).not.toBeNull();
    // Still waiting on the host's signed address: nothing fetched from the forge directly.
    expect(loads).toEqual([]);
  });
});
