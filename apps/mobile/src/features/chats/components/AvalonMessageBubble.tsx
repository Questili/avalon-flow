import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { AvalonAttachmentImage } from "./AvalonAttachmentImage";
import { AVALON_FOLD_MESSAGE, avalonFoldStart } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonFoldText } from "./AvalonFold";
import {
  avalonPageShape,
  AVALON_REACTION_EMOJI,
  type EnvironmentId,
  type AvalonAttachment,
  type AvalonMessage,
  type AvalonPersonId,
  type AvalonReactionEmoji,
  type AvalonDocFile,
  type AvalonWidget,
  avalonWhenFormat,
  type AvalonMessageLinkTarget,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { Atom } from "effect/reactivity";
import {
  AccessibilityInfo,
  Animated,
  type GestureResponderEvent,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal";
import { FilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { avalonHaptics } from "../avalonHaptics";

import { cn } from "../../../lib/cn";
import { copyTextWithHaptic, tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../../native/SelectableMarkdownText";
import {
  avalonBodyMarkdown,
  avalonChangedAfterReading,
  avalonChangedMark,
  avalonImageSource,
  avalonImageText,
  avalonIsRawDiagnosticNoise,
  avalonFoldedWords,
  avalonMessageLabel,
  avalonMessageLinks,
  avalonPlainText,
  avalonViaCodingAgentBadge,
  avalonWithdrawnLine,
  type AvalonFeedRow,
  AVALON_CHAT_COPY,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import {
  AVALON_UNSENT_OUTSIDE_MEDIA,
  avalonLinkHostsShown,
  avalonMessageOutsideMedia,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import {
  AVALON_OUTBOX_STATUS,
  avalonOutboxRetractable,
  avalonPendingStatus,
  type AvalonOutboxEntry,
} from "@t3tools/client-runtime/avalon/avalonOutbox";
import {
  AVALON_CHECK_CONNECTION,
  AVALON_RETRY,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { Menu } from "./AvalonMenu";
import { AVALON_ACTION_ICONS } from "./avalonMenus";
import {
  AVALON_REACTION_COPY,
  AVALON_PICKER_REACTIONS,
  AVALON_REACTION_NAMES,
  type AvalonReactionChip,
} from "@t3tools/client-runtime/avalon/avalonReactions";
import {
  avalonAgentAvatar,
  avalonSentences,
  type AvalonAvatarView,
  avalonTableWiderThan,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  avalonAuthorAvatar,
  avalonSystemLineText,
} from "@t3tools/client-runtime/avalon/avalonGroups";
import { avalonSettledRunLine } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { msg, useGT, useMessages, type M } from "gt-react-native";
import { avalonMessageSummary } from "@t3tools/client-runtime/avalon/avalonAttachments";
import {
  avalonTurnReceiptOpen,
  avalonTurnReceiptLine,
} from "@t3tools/client-runtime/avalon/avalonTurnReceipt";
import { avalonCardDraws } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  avalonAskInPlace,
  avalonAskRefStatus,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  avalonDraftMarkdown,
  avalonMessageCopyText,
  avalonMessageLayout,
  avalonPageHead,
  avalonStreamLayout,
  type AvalonMessageLayout,
} from "@t3tools/client-runtime/avalon/avalonMessagePage";
import { avalonNoticeParts } from "@t3tools/client-runtime/avalon/avalonNotice";
import { AVALON_VISUAL_CARD_TYPE } from "@t3tools/shared/avalonVisual";
import { AgentMessageFoldHeader, MessageAttachmentList } from "../../threads/ThreadFeed";
import { attachmentImageGallery } from "../../threads/messageImageGallery";
import { sentImageHandoff } from "../../../lib/sentImageHandoff";
import { Image as ExpoImage } from "expo-image";
import { useResolveClassNames } from "uniwind";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useViewabilityAmount } from "@legendapp/list/react-native";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

import { avalonFramesInView } from "./avalonFramesInView";
import { AvalonOutsideMediaPlaceContext } from "./avalonOutsidePlace";
import { avalonOutbox } from "../state/avalonOutboxDelivery";
import { AvalonVisualInView } from "../widgets/AvalonVisual";
import { AvalonWidgetView } from "../widgets/AvalonWidgetView";
import { AVALON_ASK_PHONE_COPY } from "../widgets/AvalonAskBlocks";
import { AvalonAskSheet } from "./AvalonAskSheet";
import { AvalonCardGroup } from "../widgets/AvalonCardGroup";
import { AvalonSettledRun } from "./AvalonReviewStatusLine";
import { AvalonHold } from "./AvalonHold";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonLines, useAvalonTextGrows } from "./avalonTextGrows";
import { AvalonDocRefs } from "./AvalonDocRefs";
import {
  AvalonLinkedText,
  AvalonMessagePage,
  useAvalonInlineImages,
  useAvalonOpenTarget,
} from "./AvalonMessagePage";

type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;
type SystemRow = Extract<AvalonFeedRow, { readonly type: "system" }>;
type DayRow = Extract<AvalonFeedRow, { readonly type: "day" }>;
type DraftRow = Extract<AvalonFeedRow, { readonly type: "draft" }>;
type RelayRow = Extract<AvalonFeedRow, { readonly type: "relay" }>;

const timeFormat = avalonWhenFormat("time");
const formatTime = (iso: string) => timeFormat.format(new Date(iso));

// The viewer's message in the thread feed's user bubble; everyone else's on a quieter surface.
// The width cap sits on the wrapper, so the long-press target is exactly the bubble.
const OWN_WIDTH_CLASS_NAME = "max-w-[85%]";
const OTHER_WIDTH_CLASS_NAME = "max-w-[88%]";
const OWN_BUBBLE_CLASS_NAME = "rounded-[20px] bg-user-bubble px-4 py-2.5";
const OTHER_BUBBLE_CLASS_NAME = "rounded-[20px] bg-grouped-card px-4 py-2.5";
// An agent's progress update: in the column its next bubble's words take, with no fill.
const UPDATE_CLASS_NAME = "px-4 py-1";
// Words passed between chats: always on the left, on a neutral bordered surface, never a bubble's fill.
const RELAY_CLASS_NAME = "rounded-[20px] border border-separator bg-subtle";
/** A card that is one of a reply's figures, drawn as wide as the reply's page. */
const avalonFigureCard = (widget: AvalonWidget | undefined) =>
  widget?.type === "ui" || widget?.type === "chart" || widget?.type === AVALON_VISUAL_CARD_TYPE;

// The layout a streamed reply settled on, by row key: the posted message takes the draft row's key,
// so it keeps that layout and never snaps when the stream ends.
const streamLayouts = new Map<string, AvalonMessageLayout>();
const STREAM_LAYOUTS_KEPT = 200;
function avalonHoldStreamLayout(key: string, layout: AvalonMessageLayout) {
  streamLayouts.delete(key);
  streamLayouts.set(key, layout);
  const oldest = streamLayouts.keys().next();
  if (streamLayouts.size > STREAM_LAYOUTS_KEPT && oldest.done !== true)
    streamLayouts.delete(oldest.value);
}
// Tight inside one author's run, a clear step between authors.
const rowSpacing = (continues: boolean) => (continues ? "pt-0.5" : "pt-3");

const renderImageAsText: MarkdownImageRenderer = (image) => (
  <Text textRole="body" className="italic text-foreground-muted">
    {avalonImageText(image)}
  </Text>
);

/** The message a reply answers, quoted above it; tapping it brings that message into view. */
export interface AvalonQuoted {
  readonly author: string | null;
  readonly line: string;
  readonly onOpen: (() => void) | null;
}

export function AvalonReplyQuote(props: { readonly quote: AvalonQuoted; readonly own: boolean }) {
  const gt = useGT();
  const { author, line } = props.quote;
  const label =
    author === null ? gt`Replying to: ${{ line }}` : gt`Replying to ${{ author }}: ${{ line }}`;
  const content = (
    <View className="flex-row items-center gap-1.5">
      <SymbolView
        name="arrow.uturn.backward"
        size={11}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <Text textRole="caption" numberOfLines={1} className="min-w-0 shrink text-foreground-muted">
        {author === null ? line : `${author}: ${line}`}
      </Text>
    </View>
  );
  const className = cn(
    "max-w-[85%] rounded-xl border border-separator bg-subtle px-2.5 py-1.5",
    props.own ? "self-end" : "self-start",
  );
  return props.quote.onOpen === null ? (
    <View accessible accessibilityLabel={label} className={className}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
      onPress={props.quote.onOpen}
      className={cn(className, "active:opacity-60")}
    >
      {content}
    </Pressable>
  );
}

// A swipe this far left replies; the row springs back as soon as it does.
const REPLY_SWIPE_WIDTH = 64;

/**
 * A message a swipe left answers: the swipe only fills the reply, nothing is sent. Only a clearly
 * sideways drag claims the touch, so the feed still scrolls and the bubble's own press and long
 * press still work; the row springs back either way.
 */
function AvalonReplySwipe(props: { readonly onReply: () => void; readonly children: ReactNode }) {
  const [x] = useState(() => new Animated.Value(0));
  // Where the touch began, read by the responder's handlers in the same gesture.
  const startRef = useRef({ x: 0, y: 0 });
  const dragged = (event: GestureResponderEvent) => ({
    dx: event.nativeEvent.pageX - startRef.current.x,
    dy: event.nativeEvent.pageY - startRef.current.y,
  });
  const settle = () =>
    Animated.spring(x, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();
  return (
    <View>
      <Animated.View
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        className="absolute inset-y-0 right-0 items-center justify-center"
        style={{
          width: REPLY_SWIPE_WIDTH,
          opacity: x.interpolate({
            inputRange: [-REPLY_SWIPE_WIDTH, 0],
            outputRange: [1, 0],
            extrapolate: "clamp",
          }),
        }}
      >
        <SymbolView
          name="arrow.uturn.backward"
          size={18}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Animated.View>
      <Animated.View
        onStartShouldSetResponderCapture={(event) => {
          startRef.current = { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY };
          return false;
        }}
        onMoveShouldSetResponder={(event) => {
          const { dx, dy } = dragged(event);
          return dx < -12 && Math.abs(dx) > Math.abs(dy) * 2;
        }}
        onResponderMove={(event) =>
          x.setValue(Math.max(-REPLY_SWIPE_WIDTH, Math.min(0, dragged(event).dx)))
        }
        onResponderRelease={(event) => {
          if (dragged(event).dx <= -REPLY_SWIPE_WIDTH / 2) {
            avalonHaptics.selection();
            props.onReply();
          }
          settle();
        }}
        onResponderTerminate={settle}
        onResponderTerminationRequest={() => true}
        style={{ transform: [{ translateX: x }] }}
      >
        {props.children}
      </Animated.View>
    </View>
  );
}

const NO_PLAYBACK = () => undefined;
// A reply still being written has no links yet.
const NO_TARGET = () => undefined;

/** A message's files, drawn by the thread feed's own attachment views at a bubble's width. */
export function AvalonAttachments(props: {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly unposted?: boolean;
}) {
  if (props.unposted === true) return <AvalonUnpostedAttachments attachments={props.attachments} />;
  return (
    <View className="w-[280px] max-w-full">
      <FilePreviewGallery value={attachmentImageGallery(props.attachments, props.environmentId)}>
        <MessageAttachmentList
          ImageComponent={AvalonAttachmentImage}
          attachments={props.attachments}
          environmentId={props.environmentId}
          onPressPreview={props.onPressPreview}
          onPlaybackStart={NO_PLAYBACK}
        />
      </FilePreviewGallery>
    </View>
  );
}

/**
 * Files of a message the host doesn't have yet. It can't serve their bytes, so each shows the
 * picture this phone still holds or, failing that, its name: never a blank box with a spinner.
 */
function AvalonUnpostedAttachments(props: {
  readonly attachments: ReadonlyArray<AvalonAttachment>;
}) {
  return (
    <View className="w-[280px] max-w-full gap-1.5">
      {props.attachments.map((attachment) => (
        <AvalonUnpostedFile key={attachment.id} attachment={attachment} />
      ))}
    </View>
  );
}

/** One unsent file: its local picture, or its name once that picture is gone or can't load. */
function AvalonUnpostedFile(props: { readonly attachment: AvalonAttachment }) {
  const { attachment } = props;
  const grows = useAvalonTextGrows();
  const [broken, setBroken] = useState(false);
  const local =
    attachment.type === "image" && !broken ? sentImageHandoff("", 0, attachment.id) : undefined;
  if (local !== undefined)
    return (
      <ExpoImage
        source={{ uri: local.uri }}
        accessibilityLabel={attachment.name}
        contentFit="cover"
        onError={() => setBroken(true)}
        style={{ width: "100%", aspectRatio: local.aspectRatio, borderRadius: 18 }}
      />
    );
  return (
    <View className="min-h-11 flex-row items-center gap-2 rounded-[14px] bg-subtle-strong px-3 py-2">
      <SymbolView
        name={attachment.type === "image" ? "photo" : "doc"}
        size={16}
        tintColorClassName="accent-icon-muted"
      />
      <Text
        textRole="footnote"
        numberOfLines={avalonLines(2, grows)}
        className="min-w-0 flex-1 text-foreground"
      >
        {attachment.name}
      </Text>
    </View>
  );
}

/** Who wrote the messages under it, in a chat with more than one other author. */
function AvalonAuthorLine(props: {
  readonly label: string;
  readonly avatar: AvalonAvatarView;
  readonly onPress?: (() => void) | undefined;
  /** When the message was sent, where the time changed since the line above. */
  readonly time?: string | null;
}) {
  const line = (
    <>
      <AvalonAvatar avatar={props.avatar} size="mini" />
      <Text textRole="caption" className="font-t3-medium text-foreground-muted">
        {props.label}
      </Text>
      {props.time == null ? null : (
        <Text textRole="caption" className="text-foreground-tertiary">
          {props.time}
        </Text>
      )}
    </>
  );
  return props.onPress === undefined ? (
    <View
      className="flex-row items-center gap-1.5 px-1"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
    >
      {line}
    </View>
  ) : (
    <Pressable
      className="flex-row items-center gap-1.5 px-1"
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, profile`}
      hitSlop={8}
      onPress={props.onPress}
    >
      {line}
    </Pressable>
  );
}

/** One message: the viewer's own in the user bubble on the right, everyone else's in a bubble on the left. */
export function AvalonMessageBubble(props: Parameters<typeof AvalonMessageBubbleRow>[0]) {
  const withdrawn = avalonWithdrawnLine(props.row);
  return (
    <AvalonOutsideMediaPlaceContext
      value={{
        place: avalonMessageOutsideMedia(props.row.message),
        environmentId: props.environmentId,
      }}
    >
      {withdrawn === null ? (
        <AvalonMessageBubbleRow {...props} />
      ) : (
        <AvalonWithdrawnLine line={withdrawn} said={props.row.message.withdrawn?.said ?? null} />
      )}
    </AvalonOutsideMediaPlaceContext>
  );
}

/**
 * A message its agent took back: one quiet line in its place. The owner side may open what it
 * said; the server sends those words to no one else.
 */
function AvalonWithdrawnLine(props: { readonly line: string; readonly said: string | null }) {
  const [open, setOpen] = useState(false);
  return (
    <View className="items-center gap-2 px-8 py-2">
      <Text textRole="caption" className="text-center text-foreground-muted">
        {props.line}
      </Text>
      {props.said === null ? null : (
        <Chip
          label={open ? AVALON_CHAT_COPY.hideWithdrawn : AVALON_CHAT_COPY.showWithdrawn}
          size="small"
          icon={open ? "chevron.up" : "chevron.down"}
          onPress={() => setOpen(!open)}
        />
      )}
      {open && props.said !== null ? (
        <Text textRole="body" selectable className="text-foreground-muted">
          {avalonPlainText(props.said)}
        </Text>
      ) : null}
    </View>
  );
}

function AvalonMessageBubbleRow(props: {
  readonly row: MessageRow;
  /** `useMarkdownPreviewStyles().nativeTextStyle`, read once by the screen. */
  readonly markdownStyle: NativeMarkdownTextStyle;
  /** The same, recoloured for text on the user bubble. */
  readonly ownMarkdownStyle: NativeMarkdownTextStyle;
  /** The same in muted text, for an agent's progress update. */
  readonly updateMarkdownStyle: NativeMarkdownTextStyle;
  /** Gets any link the author wrote; the screen opens web links only (`avalonLinkToOpen`). */
  readonly onLinkPress: (href: string) => void;
  /** The widget `row.message.widgetId` points at, if the feed holds it. */
  readonly widget: AvalonWidget | undefined;
  /** Files a mail card opens itself (`avalonMailedPapers`). */
  readonly papers?: ReadonlyArray<AvalonDocFile> | undefined;
  /** The environment hosting the chat. */
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  /** The card's agent by name when it is retired. */
  readonly heldFor?: string | null;
  /** The viewer may only read this chat: its cards offer nothing that writes in it. */
  readonly readOnly?: boolean;
  /** The chat's agents by id, for a doc card's "by Growth". */
  readonly agentNames?: ReadonlyMap<string, string>;
  readonly reactions: ReadonlyArray<AvalonReactionChip>;
  /** Toggles the viewer's reaction; null where they can't react, such as a privileged card. */
  readonly onReact: ((emoji: AvalonReactionEmoji) => void) | null;
  /** Opens the long-press sheet; null where it would offer nothing. */
  readonly onOpenActions: (() => void) | null;
  /** A direct chat has one other author, so it shows no author lines; undefined until read. */
  readonly direct: boolean | undefined;
  /** Opens an attached image or PDF full screen. */
  readonly onPressPreview: (source: FilePreviewSource) => void;
  /** Opens a teammate's profile from their name. */
  readonly onOpenPerson?: (personId: AvalonPersonId) => void;
  /** The reader's first name, for a brief's greeting. */
  readonly firstName?: string | null;
  /** Opens the sheet of what this reply's turn changed. */
  readonly onOpenReceipt: () => void;
  /** The cards this row leads, drawn as one (`avalonGroupCardRows`); `widget` is the first's. */
  readonly group?: {
    readonly question: AvalonWidget | undefined;
    readonly cards: ReadonlyArray<AvalonWidget | undefined>;
    /** Each mail card's own files, by its widget id. */
    readonly papers: ReadonlyMap<string, ReadonlyArray<AvalonDocFile>>;
  };
  /** When it was sent, shown quietly where the time changed since the message above. */
  readonly time?: string | null;
  /** The message this one answers. */
  readonly replyQuote?: AvalonQuoted | null;
  /** Fills the composer's reply with this message; a swipe left does it. Null where it can't. */
  readonly onReply?: (() => void) | null;
  /** Opens editing for the viewer's own message; exposed as an accessibility action. */
  readonly onEdit?: (() => void) | null;
  /** Opens delete confirmation for the viewer's own message; exposed as an accessibility action. */
  readonly onDelete?: (() => void) | null;
  /** A long brief was folded back: the feed brings its top into view. */
  readonly onJumpToStart?: () => void;
}) {
  const { row, onReact, onOpenActions } = props;
  const onOpenTarget = useAvalonOpenTarget(props.environmentId, row.message.orgId);
  const m = useMessages();
  const gt = useGT();
  const { message } = row;
  const deleted = message.status === "deleted";
  const suggested = message.status === "suggested";
  const rawChanged = avalonChangedMark(message, formatTime);
  const changed =
    rawChanged === null ? null : message.author._tag === "agent" ? rawChanged : gt`Edited`;
  const afterReading =
    deleted || message.afterReading === undefined
      ? null
      : m(avalonChangedAfterReading(message.afterReading));
  const viaCodingAgent = avalonViaCodingAgentBadge(row);
  const hasBody = !deleted && message.body.trim().length > 0;
  const update = hasBody && !row.own && message.progress === true;
  const window = useWindowDimensions();
  const layout =
    row.own || !hasBody || update
      ? "bubble"
      : message.ui?.length
        ? avalonMessageLayout(message)
        : (streamLayouts.get(row.key) ?? avalonMessageLayout(message));
  // A wide table scrolls sideways; its bar shows only mid-swipe, so a line says so. The box is the
  // bubble's share of the screen less its padding, or the page's width beside the screen margins.
  const wideTable =
    hasBody &&
    avalonTableWiderThan(message.body, {
      width: layout === "bubble" ? window.width * 0.88 - 64 : window.width - 32,
      fontSize: 17 * window.fontScale,
    });
  // The bubble reads as one element, so its links are reachable as VoiceOver actions.
  const links = hasBody ? avalonMessageLinks(message.body) : [];
  const inApp = hasBody ? (message.links ?? []) : [];
  const hasCard =
    !deleted &&
    message.widgetId !== null &&
    avalonCardDraws(props.widget, props.environmentId, hasBody);
  // A private ask's line: the asked person taps it to read the card here; everyone else, the line.
  const inPlace = deleted ? null : avalonAskInPlace(message, { personId: props.viewerPersonId });
  const askId = inPlace?.kind === "card" ? message.askRef?.askId : undefined;
  const askStatus = deleted ? null : avalonAskRefStatus(message);
  const [asking, setAsking] = useState(false);
  const [whole, setWhole] = useState(false);
  const openAsk = askId === undefined ? undefined : () => setAsking(true);
  const attachments = deleted ? [] : (message.attachments ?? []);
  const refs = deleted ? [] : (message.refs ?? []);
  // Files alone need no empty bubble under them.
  const hasBubble =
    (!hasCard && attachments.length === 0) || hasBody || suggested || message.editedAt !== null;
  // Nothing else on the row would take the touch and hold.
  const filesAlone = attachments.length > 0 && !hasBubble && !hasCard;
  const mine = new Set(props.reactions.flatMap((chip) => (chip.mine ? [chip.emoji] : [])));
  // The sheet's actions, reachable without the long press.
  const sheetActions = [
    ...(onReact === null || deleted
      ? []
      : AVALON_PICKER_REACTIONS.map((emoji) => ({
          name: `react-${emoji}`,
          label: `${mine.has(emoji) ? "Remove" : "React"} ${AVALON_REACTION_NAMES[emoji]}`,
        }))),
    ...(hasBody ? [{ name: "copy", label: "Copy" }] : []),
    ...(props.onReply == null ? [] : [{ name: "reply", label: gt`Reply` }]),
    ...(props.onEdit == null ? [] : [{ name: "edit", label: gt`Edit` }]),
    ...(props.onDelete == null ? [] : [{ name: "delete", label: gt`Delete` }]),
  ];
  const actions = [
    ...inApp.map((link, index) => ({
      name: `avalon-${index}`,
      label: `Open ${link.name === undefined ? link.text : `${link.name}, ${link.text}`}`,
    })),
    ...links.map((link, index) => ({ name: `link-${index}`, label: `Open ${link.label}` })),
    ...sheetActions,
  ];
  const onAction = (name: string) => {
    if (name === "fold") return setWhole(!whole);
    if (name === "reply") return props.onReply?.();
    if (name === "edit") return props.onEdit?.();
    if (name === "delete") return props.onDelete?.();
    if (name === "copy") {
      copyTextWithHaptic(avalonMessageCopyText(message), { target: "avalon-message" });
      return;
    }
    if (name.startsWith("react-")) {
      const emoji = AVALON_REACTION_EMOJI.find((candidate) => name === `react-${candidate}`);
      if (emoji !== undefined) onReact?.(emoji);
      return;
    }
    if (name.startsWith("avalon-")) {
      const target = inApp[Number(name.slice("avalon-".length))];
      if (target !== undefined) onOpenTarget(target.to);
      return;
    }
    const link = links[Number(name.slice("link-".length))];
    if (link !== undefined) props.onLinkPress(link.href);
  };

  // A page's card is its foot, across the page's width.
  const longPress =
    onOpenActions === null
      ? {}
      : {
          onLongPress: () => {
            avalonHaptics.longPress();
            onOpenActions();
          },
        };
  const drawCard = (
    widget: AvalonWidget | undefined,
    papers: ReadonlyArray<AvalonDocFile> | undefined,
  ) => (
    <AvalonWidgetView
      widget={widget}
      postedAt={message.createdAt}
      papers={papers}
      environmentId={props.environmentId}
      viewerPersonId={props.viewerPersonId}
      onOpenLink={props.onLinkPress}
      heldFor={props.heldFor ?? null}
      readOnly={props.readOnly === true}
      direct={props.direct}
      {...(props.agentNames === undefined ? {} : { agentNames: props.agentNames })}
      {...longPress}
    />
  );
  const { group } = props;
  const settled = group === undefined ? null : avalonSettledRunLine(group.cards, m);
  const card =
    group === undefined ? (
      drawCard(props.widget, props.papers)
    ) : settled !== null ? (
      <AvalonSettledRun line={settled}>
        {group.cards.map((widget) =>
          widget === undefined ? null : (
            <Fragment key={widget.widgetId}>
              {drawCard(widget, group.papers.get(widget.widgetId))}
            </Fragment>
          ),
        )}
      </AvalonSettledRun>
    ) : (
      <AvalonCardGroup
        readOnly={props.readOnly === true}
        question={group.question}
        tasks={group.cards}
        environmentId={props.environmentId}
        viewerPersonId={props.viewerPersonId}
        onOpenLink={props.onLinkPress}
        {...longPress}
      />
    );
  const openPage = openAsk ?? onOpenActions;
  const page =
    hasBubble && layout !== "bubble" ? (
      <View className="w-full gap-1">
        {/* The page's own headings and text stay VoiceOver's; this stop before them holds what a
            touch and hold offers. */}
        <View
          accessible
          accessibilityRole={openPage === null ? "text" : "button"}
          accessibilityLabel={avalonSentences([
            viaCodingAgent ?? `${row.authorLabel}, ${row.authorKind}`,
            formatTime(message.createdAt),
            askStatus,
          ])}
          {...(openAsk === undefined ? {} : { accessibilityHint: AVALON_ASK_PHONE_COPY.openHint })}
          accessibilityActions={[...actions, ...(openPage === null ? [] : [{ name: "activate" }])]}
          onAccessibilityAction={({ nativeEvent }) =>
            nativeEvent.actionName === "activate" ? openPage?.() : onAction(nativeEvent.actionName)
          }
          className="absolute inset-x-0 top-0 h-6"
        />
        <AvalonMessagePage
          body={message.body}
          links={message.links}
          embeds={message.embeds}
          ui={message.ui}
          where={{ environmentId: props.environmentId, orgId: message.orgId }}
          textStyle={props.markdownStyle}
          onLinkPress={props.onLinkPress}
          onOpenTarget={onOpenTarget}
          head={avalonPageHead(message, props.firstName ?? null)}
          foot={hasCard ? card : null}
          onCollapse={props.onJumpToStart}
          // As in a bubble: the long press opens the sheet, not the system's text menu too.
          selectable={onOpenActions === null}
        />
        {wideTable ? (
          <Text textRole="caption" className="text-foreground-muted">
            Swipe the table sideways to see all of it
          </Text>
        ) : null}
        {changed === null ? null : (
          <Text textRole="caption" className="text-foreground-muted">
            {changed}
          </Text>
        )}
        {afterReading === null ? null : (
          <Text textRole="caption" className="text-foreground-muted">
            {afterReading}
          </Text>
        )}
      </View>
    ) : null;
  const folds = hasBody && avalonFoldStart(message.body, AVALON_FOLD_MESSAGE) !== null;
  const bubble =
    hasBubble && page === null ? (
      <View
        accessible
        accessibilityLabel={[
          avalonMessageLabel(row, formatTime(message.createdAt), whole),
          askStatus,
          afterReading,
        ]
          .filter((part) => part !== null)
          .join(" ")}
        {...(openAsk === undefined
          ? {}
          : {
              accessibilityRole: "button" as const,
              accessibilityHint: AVALON_ASK_PHONE_COPY.openHint,
            })}
        accessibilityActions={[
          ...(folds ? [{ name: "fold", label: whole ? gt`Show less` : gt`Show more` }] : []),
          ...actions,
          ...(openAsk === undefined ? [] : [{ name: "activate" }]),
        ]}
        onAccessibilityAction={({ nativeEvent }) =>
          nativeEvent.actionName === "activate" ? openAsk?.() : onAction(nativeEvent.actionName)
        }
        className={cn(
          "gap-1",
          update ? UPDATE_CLASS_NAME : row.own ? OWN_BUBBLE_CLASS_NAME : OTHER_BUBBLE_CLASS_NAME,
        )}
      >
        {hasBody ? (
          <AvalonFoldText
            text={message.body}
            fold={AVALON_FOLD_MESSAGE}
            held={{ whole, onWhole: setWhole }}
          >
            {(shown) => (
              <AvalonLinkedText
                markdown={shown}
                links={message.links}
                textStyle={
                  row.own
                    ? props.ownMarkdownStyle
                    : update
                      ? props.updateMarkdownStyle
                      : props.markdownStyle
                }
                // A long press opens the sheet, whose Select text offers selection instead.
                selectable={onOpenActions === null}
                onLinkPress={props.onLinkPress}
                onOpenTarget={onOpenTarget}
              />
            )}
          </AvalonFoldText>
        ) : deleted ? (
          <Text
            textRole="body"
            className={cn(
              "italic",
              row.own ? "text-user-bubble-foreground-muted" : "text-foreground-muted",
            )}
          >
            {gt`Message deleted`}
          </Text>
        ) : null}
        {wideTable ? (
          <Text
            textRole="caption"
            className={row.own ? "text-user-bubble-foreground-muted" : "text-foreground-muted"}
          >
            Swipe the table sideways to see all of it
          </Text>
        ) : null}
        {suggested || changed !== null ? (
          <Text
            textRole="caption"
            className={row.own ? "text-user-bubble-foreground-muted" : "text-foreground-muted"}
          >
            {suggested ? AVALON_CHAT_COPY.suggestion : changed}
          </Text>
        ) : null}
        {afterReading === null ? null : (
          <Text
            textRole="caption"
            className={row.own ? "text-user-bubble-foreground-muted" : "text-foreground-muted"}
          >
            {afterReading}
          </Text>
        )}
        {askStatus === null ? null : (
          <Text textRole="caption" className="font-t3-medium text-foreground-muted">
            {askStatus}
          </Text>
        )}
      </View>
    ) : null;

  const pressablePage =
    page === null ? null : onOpenActions === null && openAsk === undefined ? (
      page
    ) : (
      // The page's own headings and text stay VoiceOver's, in order; this takes the presses.
      <Pressable
        accessible={false}
        onPress={openAsk}
        onLongPress={
          onOpenActions === null
            ? undefined
            : () => {
                avalonHaptics.longPress();
                onOpenActions();
              }
        }
        className="w-full"
      >
        {page}
      </Pressable>
    );
  const framed = message.embeds?.some((embed) => embed._tag === "visual") === true;
  const interactiveRow =
    wideTable ||
    avalonFigureCard(props.widget) ||
    (message.ui?.length ?? 0) > 0 ||
    (message.embeds?.some((embed) => embed._tag === "chart" || embed._tag === "visual") ?? false);
  const files =
    attachments.length === 0 ? null : (
      <AvalonAttachments
        attachments={attachments}
        environmentId={props.environmentId}
        onPressPreview={props.onPressPreview}
      />
    );
  const time = props.time ?? null;
  const authorLine = row.showAuthor && props.direct === false && message.author._tag !== "system";
  const content = (
    <View
      className={cn(
        "gap-1 px-4",
        // A page starts a new block even inside one author's run.
        layout === "bubble" ? rowSpacing(row.continues) : "pt-5",
        row.own ? "items-end" : "items-start",
      )}
    >
      {time !== null && !authorLine ? (
        <Text
          textRole="caption"
          className="px-1 text-foreground-tertiary"
          importantForAccessibility="no"
          accessibilityElementsHidden
        >
          {time}
        </Text>
      ) : null}
      {authorLine ? (
        <AvalonAuthorLine
          time={time}
          label={row.authorLabel}
          avatar={avalonAuthorAvatar(message.author)}
          onPress={
            message.author._tag === "human" && props.onOpenPerson !== undefined
              ? () =>
                  message.author._tag === "human" && props.onOpenPerson?.(message.author.personId)
              : undefined
          }
        />
      ) : null}
      {viaCodingAgent === null ? null : (
        <View
          accessible
          accessibilityLabel={viaCodingAgent}
          className="max-w-full flex-row items-center gap-1 rounded-full border border-border-subtle bg-subtle px-2.5 py-0.5"
        >
          <SymbolView name="terminal" size={11} tintColorClassName="accent-icon-muted" />
          <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
            {viaCodingAgent}
          </Text>
        </View>
      )}
      {props.replyQuote == null ? null : (
        <AvalonReplyQuote quote={props.replyQuote} own={row.own} />
      )}
      {files === null || !filesAlone || onOpenActions === null ? (
        files
      ) : (
        <AvalonHold
          onHold={() => {
            avalonHaptics.longPress();
            onOpenActions();
          }}
        >
          {/* The files stay VoiceOver's to open; this stop before them holds the message's menu. */}
          <View
            accessible
            accessibilityRole="button"
            accessibilityLabel={avalonMessageLabel(row, formatTime(message.createdAt))}
            accessibilityHint={gt`Opens the message actions`}
            accessibilityActions={[...actions, { name: "activate" }]}
            onAccessibilityAction={({ nativeEvent }) =>
              nativeEvent.actionName === "activate"
                ? onOpenActions()
                : onAction(nativeEvent.actionName)
            }
            className="absolute inset-x-0 top-0 h-6"
          />
          {files}
        </AvalonHold>
      )}
      {refs.length === 0 ? null : (
        <AvalonDocRefs
          refs={refs}
          environmentId={props.environmentId}
          orgId={message.orgId}
          own={row.own}
        />
      )}
      {page === null ? null : framed ? (
        <AvalonFramesInView>{pressablePage}</AvalonFramesInView>
      ) : (
        pressablePage
      )}
      {bubble === null ? null : onOpenActions === null && openAsk === undefined ? (
        <View className={row.own ? OWN_WIDTH_CLASS_NAME : OTHER_WIDTH_CLASS_NAME}>{bubble}</View>
      ) : (
        // The bubble inside stays the VoiceOver element; this takes the press and long press.
        <Pressable
          accessible={false}
          onPress={openAsk}
          onLongPress={
            onOpenActions === null
              ? undefined
              : () => {
                  avalonHaptics.longPress();
                  onOpenActions();
                }
          }
          className={cn(
            "active:opacity-60",
            row.own ? OWN_WIDTH_CLASS_NAME : OTHER_WIDTH_CLASS_NAME,
          )}
        >
          {bubble}
        </Pressable>
      )}
      {hasCard && page === null ? <View className="w-full">{card}</View> : null}
      {asking && askId !== undefined ? (
        <AvalonAskSheet
          askId={askId}
          ended={message.askRef?.ended?.ending ?? null}
          environmentId={props.environmentId}
          viewerPersonId={props.viewerPersonId}
          chatId={message.chatId}
          direct={props.direct}
          onOpenLink={props.onLinkPress}
          onClose={() => setAsking(false)}
        />
      ) : null}
      {row.footerInFeed === true ? null : (
        <AvalonReplyFooter message={message} onOpenReceipt={props.onOpenReceipt} />
      )}
      {props.reactions.length > 0 ? (
        <View
          className={cn("flex-row flex-wrap gap-x-1.5 gap-y-5.5 px-1", row.own && "justify-end")}
        >
          {props.reactions.map((chip) => (
            <Chip
              key={chip.emoji}
              size="small"
              label={`${chip.emoji} ${chip.count}`}
              selected={chip.mine}
              disabled={onReact === null}
              accessibilityLabel={
                onReact === null
                  ? chip.label
                  : `${chip.label}. ${chip.mine ? AVALON_REACTION_COPY.remove : AVALON_REACTION_COPY.add}`
              }
              onPress={
                onReact === null
                  ? undefined
                  : () => {
                      avalonHaptics.selection();
                      onReact(chip.emoji);
                    }
              }
            />
          ))}
        </View>
      ) : null}
    </View>
  );
  return props.onReply == null || interactiveRow ? (
    content
  ) : (
    <AvalonReplySwipe onReply={props.onReply}>{content}</AvalonReplySwipe>
  );
}

/** What changed in a reply's turn, under it; what the reply names opens from its message menu. */
export function AvalonReplyFooter(props: {
  readonly message: AvalonMessage;
  readonly onOpenReceipt: () => void;
  readonly standalone?: boolean;
}) {
  const { message } = props;
  const grows = useAvalonTextGrows();
  const receipt = message.status === "deleted" ? null : avalonTurnReceiptLine(message.turnChanges);
  if (receipt === null) return null;
  const content = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={avalonTurnReceiptOpen(receipt)}
      hitSlop={8}
      onPress={props.onOpenReceipt}
      className="max-w-full px-1 active:opacity-60"
    >
      <Text
        textRole="caption"
        numberOfLines={avalonLines(1, grows)}
        className="text-foreground-muted"
      >
        {receipt}
      </Text>
    </Pressable>
  );
  return props.standalone ? (
    <View className={cn("items-start gap-1 px-4", rowSpacing(true))}>{content}</View>
  ) : (
    content
  );
}

/** Tells a page's frames whether its row is on screen, so only those keep a WebView. */
function AvalonFramesInView(props: { readonly children: ReactNode }) {
  const [inView, setInView] = useState(false);
  const [frames] = useState(() => avalonFramesInView(setInView, Platform.OS === "android"));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pending unload timer on unmount
  useEffect(() => frames.dispose, [frames]);
  useViewabilityAmount(frames.onToken);
  return <AvalonVisualInView value={inView}>{props.children}</AvalonVisualInView>;
}

/**
 * A reply still streaming, laid out exactly as its message will be: the list keeps this row's
 * key and slot when the message lands, so nothing moves or flashes.
 */
/** A reply still being written: its outside pictures wait until the server has decided them. */
export function AvalonDraftBubble(props: Parameters<typeof AvalonDraftBubbleBody>[0]) {
  return (
    <AvalonOutsideMediaPlaceContext
      value={{ place: AVALON_UNSENT_OUTSIDE_MEDIA, environmentId: null }}
    >
      <AvalonDraftBubbleBody {...props} />
    </AvalonOutsideMediaPlaceContext>
  );
}

const noDraftTextAtom = Atom.make<string | null>(null);

function AvalonDraftBubbleBody(props: {
  readonly row: DraftRow;
  readonly markdownStyle: NativeMarkdownTextStyle;
  readonly onLinkPress: (href: string) => void;
  readonly direct: boolean | undefined;
  /** The draft's live text, so each token draws this row alone; the row's own text without it. */
  readonly draftTextAtom?: Atom.Atom<string | null>;
}) {
  const { row } = props;
  const liveText = useAtomValue(props.draftTextAtom ?? noDraftTextAtom);
  const [lastLive, setLastLive] = useState<{
    readonly draftId: string;
    readonly text: string;
  } | null>(null);
  if (
    props.draftTextAtom !== undefined &&
    liveText !== null &&
    (lastLive?.draftId !== row.draft.draftId || lastLive.text !== liveText)
  ) {
    setLastLive({ draftId: row.draft.draftId, text: liveText });
  }
  const rawText =
    props.draftTextAtom === undefined
      ? row.draft.text
      : (liveText ?? (lastLive?.draftId === row.draft.draftId ? lastLive.text : row.draft.text));
  const text = avalonDraftMarkdown(rawText);
  // Decided once and held, so a streaming reply never changes width or type mid-stream.
  const [held, setHeld] = useState<AvalonMessageLayout | null>(null);
  const layout = avalonStreamLayout(held ?? (text !== rawText ? "page" : null), rawText);
  if (layout !== held) setHeld(layout);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the held layout to the message row that takes this row's key when the reply posts
  useEffect(() => {
    if (layout !== null) avalonHoldStreamLayout(row.key, layout);
  }, [row.key, layout]);
  const page = layout === "page";
  return (
    <View className={cn("items-start gap-1 px-4", rowSpacing(row.continues))}>
      {row.showAuthor && props.direct === false ? (
        <AvalonAuthorLine label={row.authorLabel} avatar={avalonAgentAvatar(row.draft.agentId)} />
      ) : null}
      <View
        accessible
        accessibilityLabel={avalonSentences([
          `${row.authorLabel}, agent`,
          avalonPlainText(text),
          "Still writing",
        ])}
        className={page ? "w-full" : cn("gap-1", OTHER_WIDTH_CLASS_NAME, OTHER_BUBBLE_CLASS_NAME)}
      >
        {page ? (
          <AvalonMessagePage
            body={text}
            links={undefined}
            embeds={undefined}
            where={null}
            textStyle={props.markdownStyle}
            onLinkPress={props.onLinkPress}
            onOpenTarget={NO_TARGET}
            head={null}
          />
        ) : (
          <SelectableMarkdownText
            markdown={avalonBodyMarkdown(text)}
            textStyle={props.markdownStyle}
            preserveSoftBreaks
            onLinkPress={props.onLinkPress}
            renderImage={renderImageAsText}
            resolveImageSource={avalonImageSource}
          />
        )}
      </View>
    </View>
  );
}

/** A line from Avalon itself, such as a reply that failed. */
export function AvalonSystemLine(props: {
  readonly row: SystemRow;
  readonly onRetry: (() => void) | null;
  readonly retryDisabled: boolean;
  /** Opens what the line names. */
  readonly onOpen: (to: AvalonMessageLinkTarget) => void;
  /** Opens a web address in the line, as one in an agent's message opens. */
  readonly onLinkPress: (href: string) => void;
  /** Opens Agents, for the notice that no agent is running. */
  readonly onOpenAgents: () => void;
  /** When this notice points to a private ask addressed to the viewer, lets them open its card. */
  readonly askContext?: {
    readonly environmentId: EnvironmentId;
    readonly viewerPersonId: AvalonPersonId | null;
    readonly direct: boolean | undefined;
  };
}) {
  const { title } = props.row;
  const resolve = useMessages();
  const [asking, setAsking] = useState(false);
  if (props.onRetry === null && avalonIsRawDiagnosticNoise(props.row.message.body)) return null;
  const inPlace =
    props.askContext === undefined
      ? { kind: "line" as const }
      : avalonAskInPlace(props.row.message, { personId: props.askContext.viewerPersonId });
  const askId = inPlace.kind === "card" ? inPlace.askId : undefined;
  if (title !== null)
    return (
      <View className="px-4 py-2">
        <View className="items-start gap-3 rounded-[20px] border border-border bg-card-alt p-4">
          <View className="gap-1">
            <Text textRole="headline" className="font-t3-bold text-foreground">
              {title}
            </Text>
            <Text textRole="body" className="text-foreground-muted">
              {props.row.text}
            </Text>
          </View>
          {props.row.openAgents ? (
            <Button label="Open agents" size="compact" onPress={props.onOpenAgents} />
          ) : null}
        </View>
      </View>
    );
  const text = avalonSystemLineText(props.row, resolve);
  const { whole, parts } = avalonNoticeParts(text, props.row.message.links);
  const inline = whole !== null && askId === undefined;
  const lineText = (
    <Text
      textRole="caption"
      className={cn("text-center text-foreground-muted", inline && "underline")}
    >
      {parts.map((part, index) => {
        const { href, link } = part;
        const open =
          href !== null
            ? () => props.onLinkPress(href)
            : link !== null && !inline
              ? () => props.onOpen(link.to)
              : null;
        return open === null ? (
          part.text
        ) : (
          <Text
            // oxlint-disable-next-line react/no-array-index-key -- a note's parts never move
            key={index}
            accessibilityRole="link"
            className="underline"
            onPress={open}
          >
            {part.text}
          </Text>
        );
      })}
    </Text>
  );
  return (
    <View className="items-center gap-2 px-8 py-2">
      {inline ? (
        <Pressable
          accessibilityRole="link"
          className="min-h-11 justify-center active:opacity-70"
          onPress={() => props.onOpen(whole.to)}
        >
          {lineText}
        </Pressable>
      ) : askId === undefined ? (
        lineText
      ) : (
        <Pressable accessibilityRole="button" onPress={() => setAsking(true)}>
          {lineText}
        </Pressable>
      )}
      {props.onRetry === null ? null : (
        <Chip
          label={AVALON_RETRY}
          icon="arrow.clockwise"
          disabled={props.retryDisabled}
          onPress={props.onRetry}
        />
      )}
      {asking && askId !== undefined && props.askContext !== undefined ? (
        <AvalonAskSheet
          askId={askId}
          ended={props.row.message.askRef?.ended?.ending ?? null}
          environmentId={props.askContext.environmentId}
          viewerPersonId={props.askContext.viewerPersonId}
          chatId={props.row.message.chatId}
          direct={props.askContext.direct}
          onOpenLink={props.onLinkPress}
          onClose={() => setAsking(false)}
        />
      ) : null}
    </View>
  );
}

/**
 * One agent's words in another's chat. What it asked sits on the viewer's side and the answer on
 * the other, each folded to its first line as the thread feed folds a message from another
 * thread; a Team-room outcome keeps its way to the discussion in view, folded or not.
 */
export function AvalonRelayBubble(props: Parameters<typeof AvalonRelayBubbleBody>[0]) {
  return (
    <AvalonOutsideMediaPlaceContext
      value={{
        place: avalonMessageOutsideMedia(props.row.message),
        environmentId: props.environmentId,
      }}
    >
      <AvalonRelayBubbleBody {...props} />
    </AvalonOutsideMediaPlaceContext>
  );
}

function AvalonRelayBubbleBody(props: {
  readonly row: RelayRow;
  readonly environmentId: EnvironmentId;
  readonly markdownStyle: NativeMarkdownTextStyle;
  readonly onLinkPress: (href: string) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly direct?: boolean | undefined;
  readonly onOpenPerson?: ((personId: AvalonPersonId) => void) | undefined;
}) {
  const { row } = props;
  const [expanded, setExpanded] = useState(false);
  const renderImage = useAvalonInlineImages();
  const iconSubtleColor =
    StyleSheet.flatten(useResolveClassNames("text-icon-subtle"))?.color ?? "gray";
  const time = formatTime(row.message.createdAt);
  const text = avalonPlainText(row.message.body);
  // Files an agent sent with it, drawn as on any message; a fold leaves them in view.
  const attachments = row.message.attachments ?? [];
  const files =
    attachments.length === 0 ? null : (
      <AvalonAttachments
        attachments={attachments}
        environmentId={props.environmentId}
        onPressPreview={props.onPressPreview}
      />
    );
  // A person's words an agent passed on: whose they are and who brought them, the words open.
  if (row.personLabel !== undefined) {
    const words = avalonPlainText(row.text ?? row.message.body);
    const showVia = props.direct !== true;
    const personId = row.message.relay?.personId;
    const canOpenPerson = personId !== undefined && props.onOpenPerson !== undefined;
    const meta = showVia ? `via ${row.agentLabel} · ${time}` : time;
    return (
      <View className="items-start gap-1 px-4 pt-3">
        <View
          accessible={!canOpenPerson}
          accessibilityLabel={
            canOpenPerson
              ? undefined
              : `Sent by ${row.personLabel}${showVia ? `, via ${row.agentLabel}` : ""}, ${time}: ${words}${row.afterReading === undefined ? "" : `. ${row.afterReading}`}`
          }
          className={cn("w-full", RELAY_CLASS_NAME, "gap-1 px-4 py-2.5")}
        >
          <View className="flex-row flex-wrap items-center gap-1.5">
            <SymbolView
              name="arrow.right"
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <View className="flex-row flex-wrap items-center">
              <Text textRole="caption" className="text-foreground">
                Sent by {canOpenPerson ? "" : row.personLabel}
              </Text>
              {canOpenPerson ? (
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={row.personLabel}
                  hitSlop={8}
                  className="active:opacity-60"
                  onPress={() => props.onOpenPerson?.(personId)}
                >
                  <Text textRole="caption" className="font-t3-medium text-primary-text">
                    {row.personLabel}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            <Text textRole="caption" className="text-foreground-muted">
              {meta}
            </Text>
          </View>
          <Text textRole="body" selectable className="text-foreground">
            {words}
          </Text>
          {row.afterReading === undefined ? null : (
            <Text textRole="footnote" className="text-foreground-muted">
              {row.afterReading}
            </Text>
          )}
        </View>
        {files}
      </View>
    );
  }
  const body = row.message.body;
  const sent = row.relay === "sent_by";
  const label = sent ? `Sent by ${row.agentLabel}` : `${row.agentLabel} replied`;
  const words = sent ? (
    <Text textRole="body" selectable className="text-foreground">
      {text}
    </Text>
  ) : (
    <SelectableMarkdownText
      markdown={avalonBodyMarkdown(
        avalonLinkHostsShown(body, avalonMessageOutsideMedia(row.message)),
      )}
      textStyle={props.markdownStyle}
      preserveSoftBreaks
      onLinkPress={props.onLinkPress}
      renderImage={renderImage}
      resolveImageSource={avalonImageSource}
    />
  );
  // Folded as the thread feed folds a message from another thread: all of it is in its own chat.
  if (row.summary !== null)
    return (
      <View className="items-start gap-1 px-4 pt-3">
        <View
          className={cn(OTHER_WIDTH_CLASS_NAME, "min-w-0", RELAY_CLASS_NAME, expanded && "w-[85%]")}
        >
          <AgentMessageFoldHeader
            environmentId={props.environmentId}
            senderTitle={label}
            summary={row.summary}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
            iconSubtleColor={iconSubtleColor}
            // Plain-surface colors both ways: the label says which way the words went.
            reply
          />
          {row.afterReading === undefined ? null : (
            <Text textRole="footnote" className="px-3.5 pb-2 text-foreground-muted">
              {row.afterReading}
            </Text>
          )}
          {expanded ? <View className="gap-1 px-3.5 pb-2.5">{words}</View> : null}
        </View>
        {files}
      </View>
    );
  // Held open: a reply holding a card, a figure, or a question to answer.
  return (
    <View className="items-start gap-1 px-4 pt-3">
      <View className={cn(OTHER_WIDTH_CLASS_NAME, RELAY_CLASS_NAME, "gap-1 px-4 py-2.5")}>
        <View accessible accessibilityLabel={`${label}, ${time}: ${text}`} className="gap-1">
          <View className="flex-row items-center gap-1.5">
            <SymbolView
              name={sent ? "arrow.right" : "arrow.uturn.backward"}
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            <Text textRole="caption" className="text-foreground-muted">
              {label} · {time}
            </Text>
          </View>
          {avalonPageShape(body) === "page" ? (
            // Its figures draw in place, as they do in the chat it came from.
            <AvalonMessagePage
              body={body}
              links={undefined}
              embeds={undefined}
              where={null}
              textStyle={props.markdownStyle}
              onLinkPress={props.onLinkPress}
              onOpenTarget={NO_TARGET}
              head={null}
            />
          ) : (
            words
          )}
        </View>
      </View>
      {files}
    </View>
  );
}

/** The owner's message before the host has it: sending, waiting for a connection, or refused. */
export function AvalonPendingBubble(props: {
  readonly entry: AvalonOutboxEntry;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly connected: boolean;
  /** The row above is the viewer's own bubble. */
  readonly continues: boolean;
  /** Puts the body back in the draft and drops the unsent message. */
  readonly onEdit: (() => void) | null;
  readonly onDiscard: (canUndo: boolean) => void;
  /** Retry acts across chats, so only the head of this chat's queue offers it. */
  readonly queueHead: boolean;
  /** The message it answers. */
  readonly replyQuote?: AvalonQuoted | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const { entry } = props;
  const failed = entry.state === "failed";
  const [now, setNow] = useState(() => Date.now());
  const pending = avalonPendingStatus(entry, props.connected, now, m);
  const stuck = pending.kind === "stuck";
  const queued = pending.kind === "waiting" || stuck;
  const status = pending.text;
  const turnsIn = pending.kind === "failed" || stuck ? null : (pending.stuckInMs ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one repaint when a wait turns into "Not sent yet"
  useEffect(() => {
    if (turnsIn === null) return;
    return scheduleAvalonBounded({ delayMs: turnsIn, maxRuns: 1 }, () => setNow(Date.now()));
  }, [turnsIn]);
  const attachments = entry.attachments ?? [];
  const refs = entry.refs ?? [];
  // Only while it reads as refused or waiting: a "Sending…" bubble is on its way.
  const editable = (failed || queued) && avalonOutboxRetractable(entry);
  // Edit restores text plus at most one doc ref and a resolvable reply quote; messages with
  // files, multiple refs, or an unavailable quote offer Copy and confirmed Delete instead.
  const hasBody = entry.body.trim().length > 0;
  const canRestoreQuote = entry.replyTo === undefined || props.replyQuote != null;
  const edit =
    editable && hasBody && attachments.length === 0 && refs.length <= 1 && canRestoreQuote
      ? props.onEdit
      : null;
  const [copied, setCopied] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restore Copy after the clipboard acknowledgement
  useEffect(() => {
    if (!copied) return;
    return scheduleAvalonBounded({ delayMs: 2_000, maxRuns: 1 }, () => setCopied(false));
  }, [copied]);
  const copy = async () => {
    const ok = await tryCopyTextWithHaptic(entry.body, { target: "avalon-message" });
    setCopied(ok);
    if (ok) AccessibilityInfo.announceForAccessibility(m(AVALON_OUTBOX_STATUS.copied));
    else Dialog.alert(gt`Couldn't copy the text.`);
  };
  const remove = () => {
    if (edit !== null && refs.length === 0) return props.onDiscard(true);
    Dialog.confirm({
      title: m(AVALON_SCREEN_COPY.deleteThisMessage),
      message: failed ? m(AVALON_SCREEN_COPY.itWasNeverSent) : m(AVALON_SCREEN_COPY.notSentYet),
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () => props.onDiscard(false),
    });
  };
  const actions = [
    ...(edit === null ? [] : [{ id: "edit", title: gt`Edit`, image: AVALON_ACTION_ICONS.edit }]),
    ...(hasBody && (editable || queued)
      ? [{ id: "copy", title: m(AVALON_OUTBOX_STATUS.copy), image: AVALON_ACTION_ICONS.copy }]
      : []),
    ...(editable
      ? [
          {
            id: "delete",
            title: gt`Delete`,
            image: AVALON_ACTION_ICONS.remove,
            attributes: { destructive: true },
          },
        ]
      : []),
  ];
  const act = (id: string) => {
    if (id === "edit") edit?.();
    if (id === "copy") void copy();
    if (id === "delete" && editable) remove();
  };
  const words = hasBody ? (
    <Pressable
      onPress={edit ?? undefined}
      accessibilityRole={edit === null ? undefined : "button"}
      accessibilityLabel={avalonSentences([
        gt`You: ${{ text: avalonFoldedWords(entry.body) }}`,
        status,
      ])}
      accessibilityHint={edit === null ? undefined : gt`Edit it in the message box.`}
      accessibilityActions={actions.map(({ id, title }) => ({ name: id, label: title }))}
      onAccessibilityAction={({ nativeEvent }) => act(nativeEvent.actionName)}
      className={cn(
        OWN_BUBBLE_CLASS_NAME,
        "min-h-[48px] min-w-[48px] justify-center",
        !failed && "opacity-70",
      )}
    >
      <AvalonFoldText text={entry.body} fold={AVALON_FOLD_MESSAGE}>
        {(shown) => (
          <Text textRole="body" className="text-user-bubble-foreground">
            {shown}
          </Text>
        )}
      </AvalonFoldText>
    </Pressable>
  ) : null;
  return (
    <View className={cn("items-end gap-1 px-4", rowSpacing(props.continues))}>
      {props.replyQuote == null ? null : <AvalonReplyQuote quote={props.replyQuote} own />}
      {attachments.length > 0 ? (
        <View className={failed ? undefined : "opacity-70"}>
          <AvalonAttachments
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            unposted
          />
        </View>
      ) : null}
      {refs.length === 0 ? null : (
        <AvalonDocRefs refs={refs} environmentId={props.environmentId} orgId={props.orgId} own />
      )}
      {words === null ? null : (
        <View className={OWN_WIDTH_CLASS_NAME}>
          {actions.length === 0 ? (
            words
          ) : (
            <Menu
              shouldOpenOnLongPress
              actions={actions}
              onPressAction={({ nativeEvent }) => act(nativeEvent.event)}
            >
              {words}
            </Menu>
          )}
        </View>
      )}
      <Text
        textRole="caption"
        accessible={!hasBody}
        accessibilityElementsHidden={hasBody}
        importantForAccessibility={hasBody ? "no" : "yes"}
        accessibilityLabel={
          hasBody
            ? undefined
            : avalonSentences([gt`You: ${{ text: avalonMessageSummary(entry) }}`, status])
        }
        className={cn(
          "max-w-full px-1 text-right",
          failed ? "text-danger-foreground" : "text-foreground-muted",
        )}
      >
        {status}
      </Text>
      {actions.length === 0 ? null : (
        <View className="max-w-full flex-row flex-wrap justify-end gap-x-2">
          {actions.map(({ id, title }) => (
            <Pressable
              key={id}
              onPress={() => act(id)}
              accessibilityRole="button"
              accessibilityLabel={title}
              className="min-h-[48px] min-w-[48px] max-w-full items-center justify-center px-2 active:opacity-70"
            >
              <Text
                textRole="footnote"
                className={cn(
                  "text-center font-t3-medium",
                  id === "delete" ? "text-danger-foreground" : "text-foreground",
                )}
              >
                {id === "copy" && copied ? m(AVALON_OUTBOX_STATUS.copied) : title}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {stuck && props.queueHead ? <AvalonPendingRetry environmentId={props.environmentId} /> : null}
    </View>
  );
}

const AVALON_OUTBOX_SENT = msg("Message sent.");

/** How a screen reader last heard an unsent message; `opened` ones were there when the chat opened. */
export type AvalonOutboxHeard = "opened" | "pending" | "failed" | "sent";

/** After a failure's own words: Try again where the bubble offers it, nothing after a refusal for good. */
const avalonOutboxNext = (entry: AvalonOutboxEntry) =>
  entry.state === "failed" ? null : entry.stopped === true ? AVALON_CHECK_CONNECTION : AVALON_RETRY;

const avalonOutboxHeard = (
  entry: AvalonOutboxEntry,
  carried: ReadonlySet<string>,
): AvalonOutboxHeard =>
  entry.state === "sent" || carried.has(entry.clientMessageId)
    ? "sent"
    : entry.state === "failed" ||
        (entry.state === "waiting" && (entry.refusal !== undefined || entry.stopped === true))
      ? "failed"
      : "pending";

/**
 * What a screen reader says when this chat's unsent messages change: once when one is refused,
 * stops trying or is sent, never for one the chat opened with. `heard` is null on opening.
 */
export function avalonOutboxAnnouncement(
  heard: ReadonlyMap<string, AvalonOutboxHeard> | null,
  outbox: ReadonlyArray<AvalonOutboxEntry>,
  echoed: ReadonlyArray<string>,
  resolve: M,
): { readonly heard: ReadonlyMap<string, AvalonOutboxHeard>; readonly say: string | null } {
  const carried = new Set(echoed);
  const next = new Map<string, AvalonOutboxHeard>();
  let say: string | null = null;
  for (const entry of outbox) {
    const before = heard === null ? "opened" : heard.get(entry.clientMessageId);
    const now = before === "opened" ? before : avalonOutboxHeard(entry, carried);
    next.set(entry.clientMessageId, now);
    if (now === before || now === "opened" || now === "pending") continue;
    const then = avalonOutboxNext(entry);
    say =
      now === "sent"
        ? resolve(AVALON_OUTBOX_SENT)
        : avalonSentences([
            avalonPendingStatus(entry, true, 0, resolve).text,
            then === null ? null : resolve(then),
          ]);
  }
  return { heard: next, say };
}

/** Speaks `avalonOutboxAnnouncement` for the open chat; `echoedKey` is its echoed ids, one a line. */
export function useAvalonOutboxAnnouncements(
  outbox: ReadonlyArray<AvalonOutboxEntry>,
  echoedKey: string,
) {
  const heard = useRef<ReadonlyMap<string, AvalonOutboxHeard> | null>(null);
  const resolve = useMessages();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the platform screen reader after the change commits
  useEffect(() => {
    const echoed = echoedKey === "" ? [] : echoedKey.split("\n");
    const next = avalonOutboxAnnouncement(heard.current, outbox, echoed, resolve);
    heard.current = next.heard;
    if (next.say !== null) AccessibilityInfo.announceForAccessibility(next.say);
  }, [outbox, echoedKey, resolve]);
}

function AvalonPendingRetry({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const count = useAtomValue(avalonOutbox.retryCountAtom(environmentId));
  const [busy, setBusy] = useState(false);
  if (count === 0)
    return (
      <Text textRole="caption" className="max-w-full px-1 text-right text-foreground-muted">
        {gt`Reconnect to retry pending messages.`}
      </Text>
    );
  const label = count > 1 ? gt`Retry pending messages (${{ count }})` : gt`Retry pending messages`;
  const scope = gt`Across your chats on this computer, oldest first.`;
  const retry = async () => {
    if (busy) return;
    setBusy(true);
    AccessibilityInfo.announceForAccessibility(gt`Retry requested.`);
    await avalonOutbox
      .deliver(environmentId)
      .catch(() => Dialog.alert(gt`Couldn't retry pending messages.`))
      .finally(() => setBusy(false));
  };
  return (
    <Pressable
      onPress={() => void retry()}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      accessibilityHint={scope}
      className="min-h-[48px] min-w-[48px] max-w-full justify-center px-2 active:opacity-70"
    >
      <Text textRole="footnote" className="text-right font-t3-medium text-foreground">
        {label}
      </Text>
      {count > 1 ? (
        <Text textRole="caption" className="text-right text-foreground-muted">
          {scope}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** A centred time divider: "Today 12:55 PM". */
export function AvalonDayLine(props: { readonly row: DayRow }) {
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={props.row.label}
      className="items-center px-8 pt-5"
    >
      <Text textRole="caption" className="text-foreground-muted">
        {props.row.label}
      </Text>
    </View>
  );
}
