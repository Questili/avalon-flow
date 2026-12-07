import { EnvironmentId } from "@t3tools/contracts";
import type { ComponentProps, ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import type { MessageImage } from "../../threads/ThreadFeed";
import { KinAttachmentImage } from "./KinAttachmentImage";

const original = "https://host.example/api/assets/one.signature/photo.png";
const renewed = "https://host.example/api/assets/two.signature/photo.png";
let uri = original;
let image: ComponentProps<typeof MessageImage>;
let forceTile = false;
const refresh = vi.fn(async () => {
  uri = renewed;
});

vi.mock("react-native", () => ({ View: () => null }));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/FilePreviewGallery", () => ({
  useFilePreviewGallery: () => vi.fn(),
}));
vi.mock("../../../components/ui/NativePresentation", () => ({
  PresentationSource: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../lib/filePreviewGallery", () => ({
  remoteAttachmentImageSource: () => ({
    resource: { _tag: "attachment", attachmentId: "kin-photo" },
  }),
  filePreviewSourceIdentifier: () => "kin-photo",
}));
vi.mock("../../../state/assets", () => ({
  useAssetUrl: () => uri,
  useRefreshAssetUrl: () => refresh,
}));
vi.mock("../../threads/ThreadFeed", () => ({
  MessageImage: (props: ComponentProps<typeof MessageImage>) => {
    image = props;
    return null;
  },
}));
vi.mock("../state/kinAttachmentTile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../state/kinAttachmentTile")>();
  return {
    ...actual,
    useKinImageTile: (
      ...[environment, resource, signedUrl, mime, preferTile]: Parameters<
        typeof actual.useKinImageTile
      >
    ) => actual.useKinImageTile(environment, resource, signedUrl, mime, forceTile || preferTile),
  };
});

function renderAttachment(tile = false) {
  forceTile = tile;
  uri = original;
  refresh.mockClear();
  const globals = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean | undefined };
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  const render = () =>
    act(() =>
      root.render(
        <KinAttachmentImage
          environmentId={EnvironmentId.make("device")}
          attachmentId="kin-photo"
          name="photo.png"
          mimeType="image/png"
          className=""
          onPressPreview={vi.fn()}
        />,
      ),
    );
  render();
  return {
    render,
    [Symbol.dispose]() {
      act(() => root.unmount());
      globals.IS_REACT_ACT_ENVIRONMENT = previous;
    },
  };
}

it("refreshes an expired signed image when its tile and original both fail", () => {
  using screen = renderAttachment(true);
  expect(image.source).toMatchObject({ uri: original + "?kinTile=256" });
  act(() => image.onError?.());
  expect(image.source).toMatchObject({ uri: original });
  expect(refresh).not.toHaveBeenCalled();
  act(() => image.onError?.());
  expect(refresh).toHaveBeenCalledTimes(1);
  screen.render();
  expect(image.source).toMatchObject({ uri: renewed + "?kinTile=256" });
  act(() => image.onError?.());
  act(() => image.onError?.());
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("requests the signed original for a phone chat bubble", () => {
  using screen = renderAttachment();
  expect(image.source).toMatchObject({ uri: original });
  act(() => image.onError?.());
  expect(refresh).toHaveBeenCalledTimes(1);
  screen.render();
  expect(image.source).toMatchObject({ uri: renewed });
});
