import { kinIsDealKey } from "@t3tools/client-runtime/kin/kinDeals";
import { useNavigation } from "@react-navigation/native";
import {
  kinBodyMarkdown,
  kinImageSource,
  kinImageText,
} from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinFromOutside } from "../kinFromOutside";
import { kinDocPieceKey, kinMessagePieces } from "@t3tools/client-runtime/kin/kinDocs";
import { kinLinkHostsShown } from "@t3tools/client-runtime/kin/kinOutsideMedia";
import {
  kinBriefFold,
  kinLinkedMarkdown,
  kinLinkOf,
  kinPageCut,
  kinPageView,
} from "@t3tools/client-runtime/kin/kinMessagePage";
import {
  KinOrgId,
  type EnvironmentId,
  type KinEmbed,
  type KinUiRef,
  type KinUiSubscribeInput,
  type KinMessageLink,
  type KinMessageLinkTarget,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Fragment, use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../../native/SelectableMarkdownText";
import { ThreadMarkdownImageUnavailable } from "../../threads/ThreadMarkdownImage";
import { KinEmbedView } from "../widgets/KinEmbedView";
import { KinOutsideMediaPlaceContext } from "./kinOutsidePlace";
import { KinRemoteImage } from "./KinRemoteImage";

/**
 * A message's pictures drawn in place: an outside one through our own server, as the place allows,
 * tapped to preview. A message has no file of its own to show for any other source, so it shows
 * the picture's frame with its words; outside a message a picture stays its words.
 */
export function useKinInlineImages(): MarkdownImageRenderer {
  const { place, environmentId } = use(KinOutsideMediaPlaceContext);
  return (image) =>
    place._tag === "message" && kinFromOutside(image.href, false) ? (
      <KinRemoteImage key={image.href} image={image} environmentId={environmentId ?? undefined} />
    ) : place._tag === "message" ? (
      <ThreadMarkdownImageUnavailable key={image.href} alt={image.alt} />
    ) : (
      <Text textRole="body" className="italic text-foreground-muted">
        {kinImageText(image)}
      </Text>
    );
}

/** Opens what a name in a message points at, in the app's own screens. */
export function useKinOpenTarget(environmentId: EnvironmentId, orgId: string) {
  const navigation = useNavigation();
  return (to: KinMessageLinkTarget) => {
    const where = { environmentId, orgId };
    switch (to._tag) {
      case "chat":
        return navigation.navigate("KinChat", { ...where, chatId: to.chatId });
      case "person":
        return navigation.navigate("KinProfile", { ...where, personId: to.personId });
      case "settings":
        return navigation.navigate("SettingsKin");
      case "record":
        if (to.space !== undefined)
          return navigation.navigate("KinEngineRecord", {
            ...where,
            space: to.space,
            record: to.key,
          });
        return to.kind === "client"
          ? navigation.navigate("KinClient", { ...where, party: to.key })
          : to.kind === "project"
            ? navigation.navigate("KinProject", { ...where, project: to.key })
            : to.kind === "doc"
              ? navigation.navigate("KinDoc", { ...where, doc: to.key })
              : kinIsDealKey(to.key)
                ? navigation.navigate("KinDeal", { ...where, deal: to.key })
                : navigation.navigate("KinWorkItem", { ...where, task: to.key });
    }
  };
}

/** Markdown whose names open in the app; a long press on one shows its entry's line first. */
export function KinLinkedText(props: {
  readonly markdown: string;
  readonly links: ReadonlyArray<KinMessageLink> | undefined;
  readonly textStyle: NativeMarkdownTextStyle;
  readonly onLinkPress: (href: string) => void;
  readonly onOpenTarget: (to: KinMessageLinkTarget) => void;
  readonly selectable?: boolean;
}) {
  const { links } = props;
  const { place } = use(KinOutsideMediaPlaceContext);
  const renderImage = useKinInlineImages();
  const fileContextMenu = (href: string): MarkdownFileContextMenu | undefined => {
    const link = kinLinkOf(href, links);
    if (link === null) return undefined;
    return {
      title: link.note ?? link.text,
      actions: [
        ...(link.note === null ? [] : [{ id: "kin-note", title: link.note, disabled: true }]),
        { id: "enriched-open-link", title: "Open" },
      ],
    };
  };
  return (
    <SelectableMarkdownText
      markdown={kinLinkedMarkdown(
        kinBodyMarkdown(kinLinkHostsShown(props.markdown, place)),
        links,
        "plain",
      )}
      textStyle={props.textStyle}
      {...(props.selectable === undefined ? {} : { selectable: props.selectable })}
      preserveSoftBreaks
      inlineWebLinks
      onLinkPress={(href) => {
        const link = kinLinkOf(href, links);
        if (link === null) props.onLinkPress(href);
        else props.onOpenTarget(link.to);
      }}
      fileContextMenu={fileContextMenu}
      renderImage={renderImage}
      resolveImageSource={kinImageSource}
    />
  );
}

type PageText = Omit<Parameters<typeof KinLinkedText>[0], "markdown"> & {
  /** The whole body and its figures, so a block in any part finds the figure drawn for it. */
  readonly body: string;
  readonly embeds: ReadonlyArray<KinEmbed> | undefined;
  readonly ui?: readonly KinUiRef[] | undefined;
  readonly uiTarget?: Pick<KinUiSubscribeInput, "chatId" | "messageId"> | undefined;
  readonly onUiReply?: ((text: string) => void) | undefined;
  /** Where a figure's file is; null draws figures as their titles, as a draft does. */
  readonly where: { readonly environmentId: EnvironmentId; readonly orgId: string } | null;
};

/** A stretch of a page: its words with their links, and each figure in its place. */
function KinPageText(props: PageText & { readonly markdown: string }) {
  const { where } = props;
  return kinMessagePieces(props.markdown, props).map((piece, index) => (
    <Fragment key={kinDocPieceKey(piece, index)}>
      {piece.type === "text" ? (
        <KinLinkedText {...props} markdown={piece.text} />
      ) : where === null ? null : (
        <KinEmbedView
          environmentId={where.environmentId}
          orgId={KinOrgId.make(where.orgId)}
          embed={piece.embed}
          uiTarget={props.uiTarget}
          onUiReply={props.onUiReply}
        />
      )}
    </Fragment>
  ));
}

/** One titled part of a page; tapping its heading folds it away and back. */
function KinPageSection(
  props: PageText & {
    readonly title: string;
    readonly markdown: string;
    /** Past a long page's cut: it starts folded, as a heading row like the others. */
    readonly folded?: boolean;
  },
) {
  const [open, setOpen] = useState(props.folded !== true);
  return (
    <View className="gap-1.5 border-t border-border-subtle pt-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.title}
        accessibilityState={{ expanded: open }}
        accessibilityHint={open ? "Folds this part away." : "Shows this part."}
        onPress={() => setOpen(!open)}
        hitSlop={8}
        className="min-h-8 flex-row items-center justify-between gap-2 active:opacity-60"
      >
        <Text textRole="body" className="font-t3-bold text-foreground">
          {props.title}
        </Text>
        <SymbolView
          name={open ? "chevron.down" : "chevron.right"}
          size={12}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      {open ? <KinPageText {...props} /> : null}
    </View>
  );
}

const KIN_PAGE_READ_MORE = "Read more";

/** A page's lead and sections, laid out from `shown`: the whole body, or only its first lines. */
function KinPageBody(
  props: PageText & {
    readonly brief: boolean;
    readonly shown?: string;
    /** Sections from here on start folded, so no frame loads in them until opened. */
    readonly foldFrom?: number;
  },
) {
  const { brief, shown, foldFrom, ...text } = props;
  const view = kinPageView(shown ?? props.body, brief);
  return (
    <>
      {view.lead === null ? null : <KinPageText {...text} markdown={view.lead} />}
      {view.sections.map((section, index) => (
        <KinPageSection
          key={`${section.title}:${section.markdown.slice(0, 48)}`}
          {...text}
          title={section.title}
          markdown={section.markdown}
          {...(foldFrom !== undefined && index >= foldFrom ? { folded: true } : {})}
        />
      ))}
    </>
  );
}

/**
 * An agent's long message as a page: sections under headings that fold, figures in place, a long
 * page's later sections folded, a too-long first one shown by its first lines with a Read more.
 * A brief is a calm card instead; the turn's card, when it has one, closes either.
 */
export function KinMessagePage(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string } | null;
    readonly foot?: ReactNode;
    /** A long brief was folded back: the feed brings its top into view. */
    readonly onCollapse?: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, ...text } = props;
  const [expanded, setExpanded] = useState(false);
  if (head !== null)
    return <KinBriefCard {...text} head={head} foot={foot} onCollapse={onCollapse} />;
  const cut = expanded ? null : kinPageCut(props.body);
  const sections = kinPageView(props.body).sections.length;
  const folded = cut?.clip === true ? kinBriefFold(props.body, false) : null;
  return (
    <View className="w-full gap-3">
      {folded === null ? (
        <KinPageBody {...text} brief={false} foldFrom={cut?.shown ?? sections} />
      ) : (
        <KinPageBody {...text} brief={false} shown={folded.preview} />
      )}
      {folded === null ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded(true)}
          hitSlop={8}
          className="min-h-11 justify-center self-start active:opacity-60"
        >
          <Text textRole="body" className="font-t3-medium text-primary">
            {KIN_PAGE_READ_MORE}
          </Text>
        </Pressable>
      )}
      {foot === undefined || foot === null ? null : <View className="pt-1">{foot}</View>}
    </View>
  );
}

/**
 * A brief as a calm card: its greeting and date on one line, its first lines, and the rest behind
 * Read brief. Collapsing a long brief hands back to the feed, which brings the card's top into view.
 */
function KinBriefCard(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string };
    readonly foot: ReactNode;
    readonly onCollapse: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, ...text } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const fold = kinBriefFold(props.body);
  const folded = fold.hidden > 0 && !open;
  return (
    <View
      className="w-full gap-3 rounded-2xl border border-separator bg-grouped-card px-4 py-3"
      style={{ borderCurve: "continuous" }}
    >
      <View className="flex-row items-baseline justify-between gap-3">
        <Text
          accessibilityRole="header"
          textRole="body"
          numberOfLines={1}
          className="min-w-0 shrink font-t3-bold text-foreground"
        >
          {head.greeting}
        </Text>
        <Text textRole="caption" className="shrink-0 text-foreground-muted">
          {head.date}
        </Text>
      </View>
      {folded ? (
        <KinPageBody {...text} brief shown={fold.preview} />
      ) : (
        <KinPageBody {...text} brief />
      )}
      {fold.hidden === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: !folded }}
          onPress={() => {
            setOpen(folded);
            if (!folded) onCollapse?.();
          }}
          hitSlop={8}
          className="min-h-11 justify-center self-start active:opacity-60"
        >
          <Text textRole="body" className="font-t3-medium text-primary">
            {folded ? gt`Read brief` : gt`Collapse`}
          </Text>
        </Pressable>
      )}
      {foot === undefined || foot === null ? null : <View className="pt-1">{foot}</View>}
    </View>
  );
}
