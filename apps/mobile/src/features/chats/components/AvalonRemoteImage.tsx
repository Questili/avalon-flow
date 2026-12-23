import { AVALON_OUTSIDE_MEDIA_COPY } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useContext, useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import { FilePreviewModal } from "../../../components/ui/FilePreviewModal";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal.types";
import type {
  MarkdownImageRequest,
  SelectableMarkdownTextProps,
} from "../../../native/SelectableMarkdownText.types";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { PullRequestMediaContext } from "../../pull-requests/PullRequestMedia";
import { avalonOutsideAddress } from "./AvalonOutsideCard";
import { AvalonOutsideMediaView, useAvalonOutsideInlineSource } from "./AvalonOutsideMedia";
import { avalonFromOutside } from "../avalonFromOutside";

// An empty source keeps the renderer's placeholder and requests nothing.
const NO_REQUEST = { uri: "" };

/** A math block's own view: it holds no picture, so it loads none, whatever an agent wrote. */
export const avalonNoImages = () => NO_REQUEST;

/**
 * The image props every phone markdown view renders with. An image from outside the app loads
 * only through our own server: on a line of its own it is drawn here, and inside a sentence the
 * native view gets our server's address, or an empty source while it may not load. Tapped, it
 * opens in the app's own preview: our server's address never reaches the browser.
 */
export function useAvalonRemoteImages(
  props: SelectableMarkdownTextProps,
): SelectableMarkdownTextProps & { readonly outsidePreview: ReactNode } {
  const gt = useGT();
  const m = useMessages();
  const { renderImage, resolveImageSource } = props;
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  // A pull request's own media come through the host, as on the web.
  const pullRequest = useContext(PullRequestMediaContext);
  const viaHost = pullRequest !== null;
  const outside = (href: string) => avalonFromOutside(href, viaHost);
  const inline = useAvalonOutsideInlineSource(pullRequest?.environmentId);
  const open = props.onImagePress ?? props.onLinkPress;
  const show = (href: string, uri: string) =>
    setPreview({ kind: "image", uri, name: avalonOutsideAddress(href) });
  return {
    ...props,
    renderImage: (image: MarkdownImageRequest) =>
      outside(image.href) ? (
        <AvalonRemoteImage
          key={image.href}
          image={image}
          environmentId={pullRequest?.environmentId}
        />
      ) : (
        renderImage?.(image)
      ),
    resolveImageSource: (image: MarkdownImageRequest) =>
      outside(image.href) ? inline(image.href) : (resolveImageSource?.(image) ?? null),
    // One that waits for a tap asks first: load it here through our server, or open its own
    // address, shown whole, in the browser.
    onImagePress:
      open === undefined
        ? undefined
        : async (href: string) => {
            if (!outside(href)) return open(href);
            const own = (await inline(href)).uri;
            if (own !== "") return show(href, own);
            Dialog.alert(
              gt`Open this address?`,
              avalonOutsideAddress(href),
              [
                { text: gt`Cancel`, style: "cancel" },
                {
                  text: m(AVALON_OUTSIDE_MEDIA_COPY.load.image),
                  onPress: () =>
                    void inline(href, true).then(({ uri }) => {
                      if (uri !== "") show(href, uri);
                    }),
                },
                {
                  text: gt({ context: "verb, opens an address" })`Open`,
                  onPress: () => void tryOpenWebLink(avalonOutsideAddress(href)),
                },
              ],
              { cancelable: true },
            );
          },
    outsidePreview: <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />,
  };
}

/** An outside image on a line of its own, loaded through our own server. */
export function AvalonRemoteImage(props: {
  readonly image: MarkdownImageRequest;
  readonly environmentId: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const alt = props.image.alt?.trim();
  return (
    <AvalonOutsideMediaView
      address={props.image.href}
      label={alt ? gt`Image: ${{ alt }}` : gt`Image`}
      environmentId={props.environmentId}
    />
  );
}
