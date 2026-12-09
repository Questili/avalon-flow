import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useContext } from "react";
import { Alert } from "react-native";

import type {
  MarkdownImageRequest,
  SelectableMarkdownTextProps,
} from "../../../native/SelectableMarkdownText.types";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { PullRequestMediaContext } from "../../pull-requests/PullRequestMedia";
import { kinOutsideAddress } from "./KinOutsideCard";
import { KinOutsideMediaView, useKinOutsideInlineSource } from "./KinOutsideMedia";
import { kinFromOutside } from "../kinFromOutside";

// An empty source keeps the renderer's placeholder and requests nothing.
const NO_REQUEST = { uri: "" };

/** A math block's own view: it holds no picture, so it loads none, whatever an agent wrote. */
export const kinNoImages = () => NO_REQUEST;

/**
 * The image props every phone markdown view renders with. An image from outside the app loads
 * only through our own server: on a line of its own it is drawn here, and inside a sentence the
 * native view gets our server's address, or an empty source while it may not load.
 */
export function useKinRemoteImages(
  props: SelectableMarkdownTextProps,
): SelectableMarkdownTextProps {
  const gt = useGT();
  const { renderImage, resolveImageSource } = props;
  // A pull request's own media come through the host, as on the web.
  const pullRequest = useContext(PullRequestMediaContext);
  const viaHost = pullRequest !== null;
  const outside = (href: string) => kinFromOutside(href, viaHost);
  const inline = useKinOutsideInlineSource(pullRequest?.environmentId);
  const open = props.onImagePress ?? props.onLinkPress;
  return {
    ...props,
    renderImage: (image: MarkdownImageRequest) =>
      outside(image.href) ? (
        <KinRemoteImage key={image.href} image={image} environmentId={pullRequest?.environmentId} />
      ) : (
        renderImage?.(image)
      ),
    resolveImageSource: (image: MarkdownImageRequest) =>
      outside(image.href) ? inline(image.href) : (resolveImageSource?.(image) ?? null),
    // A picture inside a sentence opens from our server; one that may not load yet opens its
    // address in the browser, after asking, showing it whole.
    onImagePress:
      open === undefined
        ? undefined
        : async (href: string) => {
            if (!outside(href)) return open(href);
            const own = (await inline(href)).uri;
            if (own !== "") return open(own);
            Alert.alert(gt`Open this address?`, kinOutsideAddress(href), [
              { text: gt`Cancel`, style: "cancel" },
              {
                text: gt({ context: "verb, opens an address" })`Open`,
                onPress: () => void tryOpenWebLink(kinOutsideAddress(href)),
              },
            ]);
          },
  };
}

/** An outside image on a line of its own, loaded through our own server. */
export function KinRemoteImage(props: {
  readonly image: MarkdownImageRequest;
  readonly environmentId: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const alt = props.image.alt?.trim();
  return (
    <KinOutsideMediaView
      address={props.image.href}
      label={alt ? gt`Image: ${{ alt }}` : gt`Image`}
      environmentId={props.environmentId}
    />
  );
}
