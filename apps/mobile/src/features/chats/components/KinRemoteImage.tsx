import { useGT } from "gt-react-native";
import { useContext, useState } from "react";
import { Alert } from "react-native";

import type {
  MarkdownImageRequest,
  SelectableMarkdownTextProps,
} from "../../../native/SelectableMarkdownText.types";
import { PullRequestMediaContext } from "../../pull-requests/PullRequestMedia";
import { ThreadMarkdownImageView } from "../../threads/ThreadMarkdownImage";
import { KinOutsideCard, kinOutsideAddress } from "./KinOutsideCard";
import { kinWaitsForTap } from "../kinWaitsForTap";

// An empty source keeps the renderer's placeholder and requests nothing.
const NO_REQUEST = { uri: "" };

/** A math block's own view: it holds no picture, so it loads none, whatever an agent wrote. */
export const kinNoImages = () => NO_REQUEST;

/**
 * The image props every phone markdown view renders with. An image from outside the app gets no
 * request: in a sentence, list or table it keeps the renderer's placeholder, and on a line of its
 * own it is a card that loads it on a tap. So text an agent writes can't make the phone fetch an
 * address that carries what the agent read.
 */
export function useKinRemoteImages(
  props: SelectableMarkdownTextProps,
): SelectableMarkdownTextProps {
  const gt = useGT();
  const { renderImage, resolveImageSource } = props;
  // A pull request's own media come through the host, as on the web.
  const viaHost = useContext(PullRequestMediaContext) !== null;
  const outside = (href: string) => kinWaitsForTap(href, viaHost);
  const open = props.onImagePress ?? props.onLinkPress;
  return {
    ...props,
    renderImage: (image: MarkdownImageRequest) =>
      outside(image.href) ? (
        <KinRemoteImage key={image.href} image={image} onOpen={open} />
      ) : (
        renderImage?.(image)
      ),
    resolveImageSource: (image: MarkdownImageRequest) =>
      outside(image.href) ? NO_REQUEST : (resolveImageSource?.(image) ?? null),
    // An inline outside image is an empty placeholder: a tap asks first, showing the address.
    onImagePress:
      open === undefined
        ? undefined
        : (href: string) => {
            if (!outside(href)) return open(href);
            Alert.alert(gt`Load this image?`, kinOutsideAddress(href), [
              { text: gt`Cancel`, style: "cancel" },
              { text: gt`Show`, onPress: () => open(href) },
            ]);
          },
  };
}

/** An outside image on a line of its own: its words and its whole address, until tapped. */
export function KinRemoteImage(props: {
  readonly image: MarkdownImageRequest;
  readonly onOpen: ((href: string) => void) | undefined;
}) {
  const gt = useGT();
  const [shown, setShown] = useState(false);
  const address = kinOutsideAddress(props.image.href);
  const alt = props.image.alt?.trim();
  if (shown) {
    return (
      <ThreadMarkdownImageView
        uri={address}
        sourceKey={address}
        unavailable={false}
        alt={props.image.alt}
        onPressPreview={() => props.onOpen?.(props.image.href)}
      />
    );
  }
  return (
    <KinOutsideCard
      address={props.image.href}
      label={alt ? gt`Image: ${{ alt }}` : gt`Image`}
      onLoad={() => setShown(true)}
    />
  );
}
