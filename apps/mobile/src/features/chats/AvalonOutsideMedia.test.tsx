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
    ActivityIndicator: () => null,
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

vi.mock("./state/avalonClient", async () =>
  (await import("./avalonOwnServer.testkit")).avalonClientModule(),
);
vi.mock("../../state/session", async () =>
  (await import("./avalonOwnServer.testkit")).sessionModule(),
);
vi.mock("../../state/workspace", async () =>
  (await import("./avalonOwnServer.testkit")).workspaceModule(),
);
vi.mock("../../state/use-atom-query-runner", async () =>
  (await import("./avalonOwnServer.testkit")).queryRunnerModule(),
);

const { PullRequestImageAttachment, PullRequestMedia } =
  await import("../pull-requests/PullRequestMedia");
const { ownServer } = await import("./avalonOwnServer.testkit");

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
    ["a video", () => <PullRequestMedia url={VIDEO} kind="video" />],
    ["a compact video", () => <PullRequestMedia url={VIDEO} kind="video" compact />],
    ["a link of unknown kind", () => <PullRequestMedia url={IMAGE} kind="unknown" />],
    ["a picture", () => <PullRequestMedia url={IMAGE} kind="image" caption="shot" />],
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
    ],
  ])("%s is its link with a plain line, and nothing is asked or loaded", async (_name, element) => {
    ownServer.asked.length = 0;
    using screen = await draw(element());
    await act(async () => {});
    expect(loads).toEqual([]);
    expect(ownServer.asked).toEqual([]);
    expect(screen.container.textContent).toContain(
      "Outside pictures, video and audio load only in chat messages; here it's a link.",
    );
  });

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
