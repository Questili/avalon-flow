import { useNavigation } from "@react-navigation/native";
import {
  avalonBodyMarkdown,
  avalonImageSource,
  avalonImageText,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonFromOutside } from "../avalonFromOutside";
import {
  avalonDocPieceKey,
  type AvalonMessagePiece,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonLinkHostsShown } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import {
  avalonLinkedMarkdown,
  avalonLinkOf,
} from "@t3tools/client-runtime/avalon/avalonMessageText";
import type { AvalonBellTarget } from "@t3tools/contracts/avalonBell";
import {
  AvalonOrgId,
  type AvalonMessageLink,
  type AvalonMessageLinkTarget,
} from "@t3tools/contracts/avalonChat";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { Fragment, use, type ReactNode } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../../native/SelectableMarkdownText";
import { ThreadMarkdownImageUnavailable } from "../../threads/ThreadMarkdownImage";
import { AvalonEmbedView } from "../widgets/AvalonEmbedView";
import { AvalonOutsideMediaPlaceContext } from "./avalonOutsidePlace";
import { AvalonRemoteImage } from "./AvalonRemoteImage";

/**
 * A message's pictures drawn in place: an outside one through our own server, as the place allows,
 * tapped to preview. A message has no file of its own to show for any other source, so it shows
 * the picture's frame with its words; outside a message a picture stays its words.
 */
export function useAvalonInlineImages(): MarkdownImageRenderer {
  const { place, environmentId } = use(AvalonOutsideMediaPlaceContext);
  return (image) =>
    place._tag === "message" && avalonFromOutside(image.href, false) ? (
      <AvalonRemoteImage
        key={image.href}
        image={image}
        environmentId={environmentId ?? undefined}
      />
    ) : place._tag === "message" ? (
      <ThreadMarkdownImageUnavailable key={image.href} alt={image.alt} />
    ) : (
      <Text textRole="body" className="italic text-foreground-muted">
        {avalonImageText(image)}
      </Text>
    );
}

/** Opens what a name in a message points at, in the app's own screens. */
export function useAvalonOpenTarget(environmentId: EnvironmentId, orgId: string) {
  const navigation = useNavigation();
  return (to: AvalonBellTarget) => {
    const where = { environmentId, orgId };
    switch (to._tag) {
      case "chat":
        return navigation.navigate("AvalonChat", { ...where, chatId: to.chatId });
      case "person":
        return navigation.navigate("AvalonProfile", { ...where, personId: to.personId });
      case "device":
        return navigation.navigate("AvalonDevices", { ...where, personId: to.personId });
      case "space":
        return navigation.navigate("AvalonEngine", { ...where, space: to.space });
      case "file":
        return to.folder === true
          ? navigation.navigate("AvalonFiles", { ...where, folder: to.id })
          : navigation.navigate("AvalonFile", { ...where, file: to.id });
      case "settings":
        return to.page === "ai_accounts"
          ? navigation.navigate("SettingsProviderAccounts")
          : navigation.navigate("SettingsAvalon");
      case "record":
        if (to.space !== undefined)
          return navigation.navigate("AvalonEngineRecord", {
            ...where,
            space: to.space,
            record: to.key,
          });
        return to.kind === "doc"
          ? navigation.navigate("AvalonDoc", { ...where, doc: to.key })
          : navigation.navigate("AvalonRecordLanding", { ...where, key: to.key });
    }
  };
}

/** Markdown whose names open in the app; a long press on one shows its entry's line first. */
export function AvalonLinkedText(props: {
  readonly markdown: string;
  readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly onLinkPress: (href: string) => void;
  readonly onOpenTarget: (to: AvalonMessageLinkTarget) => void;
  readonly selectable?: boolean;
}) {
  const { links } = props;
  const gt = useGT();
  const { place } = use(AvalonOutsideMediaPlaceContext);
  const renderImage = useAvalonInlineImages();
  const fileContextMenu = (href: string): MarkdownFileContextMenu | undefined => {
    const link = avalonLinkOf(href, links);
    if (link === null) return undefined;
    return {
      title: link.note ?? link.text,
      actions: [
        ...(link.note === null ? [] : [{ id: "avalon-note", title: link.note, disabled: true }]),
        { id: "enriched-open-link", title: gt({ context: "verb, opens an address" })`Open` },
      ],
    };
  };
  return (
    <SelectableMarkdownText
      markdown={avalonLinkedMarkdown(
        avalonBodyMarkdown(avalonLinkHostsShown(props.markdown, place)),
        links,
        "plain",
      )}
      textStyle={props.textStyle}
      {...(props.selectable === undefined ? {} : { selectable: props.selectable })}
      preserveSoftBreaks
      inlineWebLinks
      onLinkPress={(href) => {
        const link = avalonLinkOf(href, links);
        if (link === null) props.onLinkPress(href);
        else props.onOpenTarget(link.to);
      }}
      fileContextMenu={fileContextMenu}
      renderImage={renderImage}
      resolveImageSource={avalonImageSource}
    />
  );
}

/** An agent's message in its order: `words` draws each stretch of text, and a figure stands between. */
export function AvalonMessagePieces(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly pieces: ReadonlyArray<AvalonMessagePiece>;
  readonly words: (markdown: string) => ReactNode;
}) {
  return props.pieces.map((piece, index) => (
    <Fragment key={avalonDocPieceKey(piece, index)}>
      {piece.type === "text" ? (
        props.words(piece.text)
      ) : (
        <View className="w-full">
          <AvalonEmbedView
            environmentId={props.environmentId}
            orgId={AvalonOrgId.make(props.orgId)}
            embed={piece.embed}
          />
        </View>
      )}
    </Fragment>
  ));
}
