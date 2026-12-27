import { useNavigation } from "@react-navigation/native";
import {
  avalonBodyMarkdown,
  avalonImageSource,
  avalonImageText,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonFromOutside } from "../avalonFromOutside";
import { avalonDocPieceKey, avalonMessagePieces } from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonLinkHostsShown } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import {
  avalonBriefFold,
  avalonLinkedMarkdown,
  avalonLinkOf,
  avalonPageView,
} from "@t3tools/client-runtime/avalon/avalonMessagePage";
import {
  AvalonOrgId,
  type EnvironmentId,
  type AvalonBellTarget,
  type AvalonEmbed,
  type AvalonUiRef,
  type AvalonMessageLink,
  type AvalonMessageLinkTarget,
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
import { AvalonEmbedView } from "../widgets/AvalonEmbedView";
import { AvalonOutsideMediaPlaceContext } from "./avalonOutsidePlace";
import { AvalonRemoteImage } from "./AvalonRemoteImage";
import { resolveAvalonRegularPageState } from "./avalonMessagePageState";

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
        return navigation.navigate("SettingsAvalon");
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
  const { place } = use(AvalonOutsideMediaPlaceContext);
  const renderImage = useAvalonInlineImages();
  const fileContextMenu = (href: string): MarkdownFileContextMenu | undefined => {
    const link = avalonLinkOf(href, links);
    if (link === null) return undefined;
    return {
      title: link.note ?? link.text,
      actions: [
        ...(link.note === null ? [] : [{ id: "avalon-note", title: link.note, disabled: true }]),
        { id: "enriched-open-link", title: "Open" },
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

type PageText = Omit<Parameters<typeof AvalonLinkedText>[0], "markdown"> & {
  /** The whole body and its figures, so a block in any part finds the figure drawn for it. */
  readonly body: string;
  readonly embeds: ReadonlyArray<AvalonEmbed> | undefined;
  readonly ui?: readonly AvalonUiRef[] | undefined;
  /** Where a figure's file is; null draws figures as their titles, as a draft does. */
  readonly where: { readonly environmentId: EnvironmentId; readonly orgId: string } | null;
};

/** A stretch of a page: its words with their links, and each figure in its place. */
function AvalonPageText(props: PageText & { readonly markdown: string }) {
  const { where } = props;
  return avalonMessagePieces(props.markdown, props).map((piece, index) => (
    <Fragment key={avalonDocPieceKey(piece, index)}>
      {piece.type === "text" ? (
        <AvalonLinkedText {...props} markdown={piece.text} />
      ) : where === null ? null : (
        <AvalonEmbedView
          environmentId={where.environmentId}
          orgId={AvalonOrgId.make(where.orgId)}
          embed={piece.embed}
        />
      )}
    </Fragment>
  ));
}

/** One titled part of a page; tapping its heading folds it away and back. */
function AvalonPageSection(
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
      {open ? <AvalonPageText {...props} /> : null}
    </View>
  );
}

/** A page's lead and sections, laid out from `shown`: the whole body, or only its first lines. */
function AvalonPageBody(
  props: PageText & {
    readonly brief: boolean;
    readonly shown?: string;
    /** Sections from here on start folded, so no frame loads in them until opened. */
    readonly foldFrom?: number;
  },
) {
  const { brief, shown, foldFrom, ...text } = props;
  const source = shown !== undefined && shown.trim() !== "" ? shown : props.body;
  const view = avalonPageView(source, brief);
  const lead =
    view.lead ?? (view.sections.length === 0 && source.trim() !== "" ? source.trim() : null);
  return (
    <>
      {lead === null ? null : <AvalonPageText {...text} markdown={lead} />}
      {view.sections.map((section, index) => (
        <AvalonPageSection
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
 * page's later sections folded, a too-long first one shown by its first lines with a Read more
 * and Show less toggle. A brief is a calm card instead; the turn's card, when it has one, closes
 * either.
 */
export function AvalonMessagePage(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string } | null;
    readonly foot?: ReactNode;
    /** A long page or brief was folded back: the feed brings its top into view. */
    readonly onCollapse?: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, ...text } = props;
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  if (head !== null)
    return <AvalonBriefCard {...text} head={head} foot={foot} onCollapse={onCollapse} />;
  const page = resolveAvalonRegularPageState(props.body, expanded);
  const { toggle } = page;
  return (
    <View className="w-full gap-3">
      {page.shown !== undefined ? (
        <AvalonPageBody {...text} brief={false} shown={page.shown} />
      ) : (
        <AvalonPageBody {...text} brief={false} foldFrom={page.foldFrom} />
      )}
      {toggle === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: toggle.expanded }}
          onPress={() => {
            setExpanded(toggle.nextExpanded);
            if (toggle.notifyCollapse) onCollapse?.();
          }}
          hitSlop={8}
          className="min-h-11 justify-center self-start active:opacity-60"
        >
          <Text textRole="body" className="font-t3-medium text-primary-text">
            {toggle.action === "readMore" ? gt`Read more` : gt`Show less`}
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
function AvalonBriefCard(
  props: PageText & {
    readonly head: { readonly greeting: string; readonly date: string };
    readonly foot: ReactNode;
    readonly onCollapse: (() => void) | undefined;
  },
) {
  const { head, foot, onCollapse, ...text } = props;
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const fold = avalonBriefFold(props.body);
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
        <AvalonPageBody {...text} brief shown={fold.preview} />
      ) : (
        <AvalonPageBody {...text} brief />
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
          <Text textRole="body" className="font-t3-medium text-primary-text">
            {folded ? gt`Read brief` : gt`Collapse`}
          </Text>
        </Pressable>
      )}
      {foot === undefined || foot === null ? null : <View className="pt-1">{foot}</View>}
    </View>
  );
}
