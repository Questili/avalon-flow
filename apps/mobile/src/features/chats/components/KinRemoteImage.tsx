import { kinImageLoadsOutside } from "@t3tools/client-runtime/kin/kinChatFeed";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { useGT } from "gt-react-native";
import { useContext, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import type {
  MarkdownImageRequest,
  SelectableMarkdownTextProps,
} from "../../../native/SelectableMarkdownText.types";
import { PullRequestMediaContext } from "../../pull-requests/PullRequestMedia";
import { ThreadMarkdownImageView } from "../../threads/ThreadMarkdownImage";

// An empty source keeps the renderer's placeholder and requests nothing.
const NO_REQUEST = { uri: "" };

/**
 * The image props every phone markdown view renders with. An image from outside the app gets no
 * request: in a sentence, list or table it keeps the renderer's placeholder, and on a line of its
 * own it is a card that loads it on a tap. So text an agent writes can't make the phone fetch an
 * address that carries what the agent read.
 */
export function useKinRemoteImages(
  props: Pick<
    SelectableMarkdownTextProps,
    "renderImage" | "resolveImageSource" | "onImagePress" | "onLinkPress"
  >,
) {
  const { renderImage, resolveImageSource } = props;
  // A pull request's own media come through the host, as on the web.
  const viaHost = useContext(PullRequestMediaContext) !== null;
  const outside = (href: string) =>
    kinImageLoadsOutside(href) && !(viaHost && sourceControlClients.mediaUrl(href) !== null);
  const open = props.onImagePress ?? props.onLinkPress;
  return {
    renderImage: (image: MarkdownImageRequest) =>
      outside(image.href) ? (
        <KinRemoteImage key={image.href} image={image} onOpen={open} />
      ) : (
        renderImage?.(image)
      ),
    resolveImageSource: (image: MarkdownImageRequest) =>
      outside(image.href) ? NO_REQUEST : (resolveImageSource?.(image) ?? null),
  };
}

function addressOf(href: string) {
  const trimmed = href.trim();
  return trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
}

function hostOf(address: string) {
  try {
    return new URL(address).host || address;
  } catch {
    return address;
  }
}

/** An outside image on a line of its own: its words and where it would load from, until tapped. */
export function KinRemoteImage(props: {
  readonly image: MarkdownImageRequest;
  readonly onOpen: ((href: string) => void) | undefined;
}) {
  const gt = useGT();
  const [shown, setShown] = useState(false);
  const address = addressOf(props.image.href);
  const host = hostOf(address);
  const alt = props.image.alt?.trim();
  const label = alt ? gt`Image: ${{ alt }}` : gt`Image`;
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
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={gt`Loads it from ${{ host }}`}
      onPress={() => setShown(true)}
      className="flex-row items-center gap-3 self-stretch rounded-[10px] bg-md-code-bg px-3 py-2.5"
    >
      <SymbolView name="photo" size={16} tintColorClassName="accent-icon-subtle" />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" numberOfLines={3} className="text-foreground">
          {label}
        </Text>
        <Text textRole="caption" numberOfLines={2} className="text-foreground-muted">
          {gt`Tap to load from ${{ host }}`}
        </Text>
      </View>
    </Pressable>
  );
}
