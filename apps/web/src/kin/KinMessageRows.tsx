import {
  kinBodyMarkdown,
  kinChangedAfterReading,
  kinChangedMark,
  kinFoldDecision,
  kinFoldTalk,
  kinMessageLabel,
  kinNoteParts,
  kinViaCodingAgentBadge,
  kinWithdrawnLine,
  kinPlainText,
  type KinFeedRow,
  type KinNoticeOpen,
  KIN_CHAT_COPY,
} from "@t3tools/client-runtime/kin/kinChatFeed";
import { kinMessageSummary } from "@t3tools/client-runtime/kin/kinAttachments";
import { kinTurnReceiptLine } from "@t3tools/client-runtime/kin/kinTurnReceipt";
import { kinCardDraws, KIN_CARD_COPY } from "@t3tools/client-runtime/kin/kinCardPresentation";
import { kinAskInPlace, kinAskRefStatus } from "@t3tools/client-runtime/kin/kinAskBlocks";
import {
  kinDraftMarkdown,
  kinMessageLayout,
  kinPageHead,
  kinStreamLayout,
  type KinMessageLayout,
} from "@t3tools/client-runtime/kin/kinMessagePage";
import {
  KIN_UNSENT_OUTSIDE_MEDIA,
  kinMessageOutsideMedia,
  type KinOutsideMediaPlace,
} from "@t3tools/client-runtime/kin/kinOutsideMedia";
import { kinDocRefLabel } from "@t3tools/client-runtime/kin/kinDocs";
import {
  KIN_OUTBOX_STATUS,
  kinPendingStatus,
  type KinOutboxEntry,
} from "@t3tools/client-runtime/kin/kinOutbox";
import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import {
  KIN_REACTION_COPY,
  KIN_REACTION_NAMES,
  type KinReactionChip,
} from "@t3tools/client-runtime/kin/kinReactions";
import { kinAuthorAvatar } from "@t3tools/client-runtime/kin/kinGroups";
import { kinMentionMarkdown, type KinMentionName } from "@t3tools/client-runtime/kin/kinMentions";
import {
  kinAgentAvatar,
  kinSentences,
  type KinAvatarView,
} from "@t3tools/client-runtime/kin/kinScreenState";
import { KinAvatar } from "./KinAvatar";
import type { kinDeveloperHint } from "@t3tools/client-runtime/kin/kinDeveloper";
import { KinDeveloperRowHint } from "./KinDeveloper";
import { kinOutbox } from "./kinOutbox";
import { openKinProfile } from "./kinProfileState";
import {
  kinPageShape,
  KIN_REACTION_EMOJI,
  KinOrgId,
  type EnvironmentId,
  type KinChatId,
  type KinMessage,
  type KinMessageRef,
  KinPersonId,
  type KinReactionEmoji,
  type KinWidget,
  kinWhenFormat,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react";
import { ArrowRightIcon, FileTextIcon, ReplyIcon, SmilePlusIcon, TerminalIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";

import { KIN_VISUAL_CARD_TYPE } from "@t3tools/shared/kinVisual";
import { KinMarkdown } from "./KinMarkdown";
import { KinFoldText } from "./KinFold";
import { KIN_FOLD_MESSAGE } from "@t3tools/client-runtime/kin/kinFold";
import { KinOutsideMediaPlaceContext } from "./KinOutsideMedia";
import { FoldedMessageHeader } from "../components/chat/TimelineUserMessageRow";
import { WorkGroupHeader } from "../components/chat/TimelineWorkGroupRows";
import { Button } from "../components/ui/button";
import { Menu, MenuCheckboxItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { cn } from "../lib/utils";
import { KinCard } from "./KinCards";
import { KinCardGroup } from "./KinCardGroup";
import { kinClient } from "./kinClient";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { KinMessageAttachments } from "./KinMessageAttachments";
import { KinLinkedMarkdown, KinMessagePage } from "./KinMessagePage";
import { kinRecordPlace } from "./kinPlaces";
import { useKinChatOpen } from "./KinSidePanel";
import { KinTurnReceipt } from "./KinTurnReceipt";

type MessageRow = Extract<KinFeedRow, { readonly type: "message" }>;
type DraftRow = Extract<KinFeedRow, { readonly type: "draft" }>;
type FoldRow = Extract<KinFeedRow, { readonly type: "fold" }>;
type RelayRow = Extract<KinFeedRow, { readonly type: "relay" }>;

const timeFormat = kinWhenFormat("time");
export const formatKinMessageTime = (iso: string) => timeFormat.format(new Date(iso));
const formatTime = formatKinMessageTime;

const ROW = "mx-auto flex w-full max-w-4xl flex-col gap-1 px-4";
/** A card that is one of a reply's figures, drawn as wide as the reply's page. */
const kinFigureCard = (widget: KinWidget | undefined) =>
  widget?.type === "chart" || widget?.type === KIN_VISUAL_CARD_TYPE;
// Tight inside one author's run, a clear step between authors.
const rowSpacing = (continues: boolean) => (continues ? "pt-0.5" : "pt-3");
// The viewer's message in the thread's user bubble; everyone else's on a quieter surface.
const BUBBLE =
  "min-w-0 max-w-[85%] rounded-2xl bg-message px-3.5 py-2 text-sm text-message-foreground";
// Dark accent is a 4% hover wash that vanishes on the black canvas, so dark takes the raised tone.
const OTHER_BUBBLE =
  "min-w-0 max-w-[85%] rounded-2xl bg-accent px-3.5 py-2 text-sm text-foreground dark:bg-card";
// An agent's progress update: in the column its next bubble's words take, muted, with no fill.
const UPDATE_LINE = "min-w-0 max-w-[85%] px-3.5 py-1 text-sm text-muted-foreground";
// One agent's words relayed into another's chat: always on the left, on a quiet bordered surface,
// never in the viewer's own bubble fill.
const RELAY_SURFACE =
  "flex min-w-0 max-w-[85%] flex-col rounded-2xl border border-border bg-muted/40 text-sm text-foreground";

// A streamed reply's layout by the row key its message takes, so posting never re-lays it out.
const streamLayouts = new Map<string, KinMessageLayout>();
const STREAM_LAYOUTS_KEPT = 200;
function kinHoldStreamLayout(key: string, layout: KinMessageLayout) {
  streamLayouts.delete(key);
  streamLayouts.set(key, layout);
  const oldest = streamLayouts.keys().next();
  if (streamLayouts.size > STREAM_LAYOUTS_KEPT && oldest.done !== true)
    streamLayouts.delete(oldest.value);
}

/** Who and when, over the first bubble of a group. The bubble's own label reads both aloud. */
function HeadLine(props: {
  readonly label: string;
  readonly avatar?: KinAvatarView | null;
  /** A person's name opens their profile. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const content = (
    <>
      {props.avatar == null ? null : <KinAvatar avatar={props.avatar} size="xs" />}
      {props.label}
    </>
  );
  const line = "flex items-center gap-1.5 px-1 text-xs text-muted-foreground tabular-nums";
  if (props.onOpen === undefined)
    return (
      <p aria-hidden className={line}>
        {content}
      </p>
    );
  return (
    <button
      type="button"
      onClick={props.onOpen}
      aria-label="Open profile"
      className={cn(
        line,
        "rounded-md outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset",
      )}
    >
      {content}
    </button>
  );
}

function KinBody(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly outsideMedia?: KinOutsideMediaPlace;
}) {
  return (
    <KinMarkdown
      {...(props.outsideMedia === undefined ? {} : { outsideMedia: props.outsideMedia })}
      text={kinBodyMarkdown(props.markdown)}
      cwd={undefined}
      environmentId={props.environmentId}
      lineBreaks
    />
  );
}

/** What a message is about, by name: "Launch plan › Pricing". */
export function KinDocRefMark(props: { readonly label: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground">
      <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{props.label}</span>
    </span>
  );
}

/** The doc sections a message points at; each opens the doc there, in place in Files. */
function KinDocRefs(props: {
  readonly refs: ReadonlyArray<KinMessageRef>;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  return (
    <div className="flex max-w-[85%] flex-wrap gap-1">
      {props.refs.map((ref) => {
        const label = kinDocRefLabel(ref);
        return (
          <Link
            key={`${ref.key}:${ref.section ?? ""}`}
            to="/kin/$environmentId/$orgId/files"
            params={{ environmentId: props.environmentId, orgId: props.orgId }}
            search={{ doc: ref.key, ...(ref.section === null ? {} : { section: ref.section }) }}
            aria-label={`Open ${label}`}
            className="min-w-0 rounded-md outline-none ring-ring hover:opacity-80 focus-visible:ring-2 focus-visible:ring-inset"
          >
            <KinDocRefMark label={label} />
          </Link>
        );
      })}
    </div>
  );
}

/** One message: the viewer's own sit right, others left; `head` names who and when over a group. */
export function KinMessageRow(props: {
  readonly row: MessageRow;
  readonly head: string | null;
  /** A direct chat names nobody over a bubble, so it draws no author's face either; undefined until read. */
  readonly direct: boolean | undefined;
  readonly widget: KinWidget | undefined;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: KinPersonId | null;
  /** The card's agent by name when it is retired, so its reminders and schedules read as on hold. */
  readonly heldFor: string | null;
  /** The viewer may only read this chat: its cards offer nothing that writes in it. */
  readonly readOnly?: boolean;
  readonly reactions: ReadonlyArray<KinReactionChip>;
  /** Toggles the viewer's reaction; null where they can't react, such as a privileged card. */
  readonly onReact: ((emoji: KinReactionEmoji) => void) | null;
  readonly previewKey: string;
  /** The reader's first name, for a brief's greeting. */
  readonly firstName?: string | null;
  readonly connected: boolean;
  /** Developer mode on and permitted: this reply's turn, or this message that got no reply. */
  readonly developer?: {
    readonly chatId: KinChatId;
    readonly hint: ReturnType<typeof kinDeveloperHint>;
  } | null;
  /** The cards this row leads, drawn as one (`kinGroupCardRows`); `widget` is the first's. */
  readonly group?: {
    readonly question: KinWidget | undefined;
    readonly tasks: ReadonlyArray<KinWidget | undefined>;
  };
  /** Every name the host reads `@` against here; who it named (`mentions`) shows in bold. */
  readonly mentionNames?: ReadonlyArray<KinMentionName>;
  /** Under the viewer's own latest message in a group: who has read it. */
  readonly seenBy?: ReactNode;
  /** The message this one answers, quoted over it. */
  readonly replyQuote?: KinQuoted | null;
  /** Puts this message in the composer's reply line; null where the viewer can't reply here. */
  readonly onReply?: (() => void) | null;
  /** A long brief was folded back: the feed brings its top into view. */
  readonly onJumpToStart?: () => void;
}) {
  const { row, onReact } = props;
  const m = useMessages();
  const { message } = row;
  const { author } = message;
  const withdrawn = kinWithdrawnLine(row);
  if (withdrawn !== null)
    return (
      <KinWithdrawnRow
        line={withdrawn}
        said={message.withdrawn?.said ?? null}
        environmentId={props.environmentId}
        outsideMedia={kinMessageOutsideMedia(message)}
      />
    );
  const changed = kinChangedMark(message, formatTime);
  const deleted = message.status === "deleted";
  const suggested = message.status === "suggested";
  const afterReading =
    deleted || message.afterReading === undefined
      ? null
      : m(kinChangedAfterReading(message.afterReading));
  const viaCodingAgent = kinViaCodingAgentBadge(row);
  const hasBody = !deleted && message.body.trim().length > 0;
  const update = hasBody && !row.own && message.progress === true;
  const hasCard =
    !deleted &&
    message.widgetId !== null &&
    kinCardDraws(props.widget, props.environmentId, hasBody);
  // A private ask's line: the asked person reads the card here, by id; everyone else the line.
  const inPlace = kinAskInPlace(message, { personId: props.viewerPersonId });
  const askStatus = deleted ? null : kinAskRefStatus(message);
  const attachments = deleted ? [] : (message.attachments ?? []);
  const refs = deleted ? [] : (message.refs ?? []);
  // Files alone need no bubble; a deleted or edited message still says so in one.
  const hasBubble =
    hasBody ||
    suggested ||
    message.editedAt !== null ||
    (!hasCard && (deleted || attachments.length === 0));
  const mine = new Set(props.reactions.flatMap((chip) => (chip.mine ? [chip.emoji] : [])));
  const canReact = onReact !== null && !deleted;
  const onReply = deleted || suggested ? null : (props.onReply ?? null);
  const layout =
    row.own || !hasBody || update
      ? "bubble"
      : (streamLayouts.get(row.key) ?? kinMessageLayout(message));
  const label = `${kinMessageLabel(row, formatTime(message.createdAt))}${afterReading === null ? "" : ` ${afterReading}`}`;
  // A page's card is its foot, across the page's width.
  const onPage = hasBubble && layout !== "bubble";
  const card =
    props.group === undefined ? (
      <KinCard
        widget={props.widget}
        environmentId={props.environmentId}
        orgId={props.orgId}
        viewerPersonId={props.viewerPersonId}
        heldFor={props.heldFor}
        readOnly={props.readOnly === true}
        direct={props.direct}
      />
    ) : (
      <KinCardGroup
        readOnly={props.readOnly === true}
        question={props.group.question}
        tasks={props.group.tasks}
        environmentId={props.environmentId}
        viewerPersonId={props.viewerPersonId}
      />
    );

  const developer = props.developer ?? null;
  const developerHint =
    developer === null || developer.hint === null ? null : (
      <KinDeveloperRowHint
        environmentId={props.environmentId}
        chatId={developer.chatId}
        wakeupId={developer.hint.wakeupId}
        messageId={developer.hint.messageId}
      />
    );
  return (
    <KinOutsideMediaPlaceContext
      value={{ place: kinMessageOutsideMedia(message), environmentId: props.environmentId }}
    >
      <div
        className={cn(
          ROW,
          // A page starts a new block even inside one author's run.
          layout === "bubble" ? rowSpacing(row.continues) : "pt-5",
          "group/kin-message",
          row.own ? "items-end" : "items-start",
        )}
      >
        {props.head === null ? null : (
          <HeadLine
            label={props.head}
            avatar={
              row.showAuthor && !props.direct && message.author._tag !== "system"
                ? kinAuthorAvatar(message.author)
                : null
            }
            onOpen={
              author._tag === "human" && !row.own
                ? () =>
                    openKinProfile({
                      environmentId: props.environmentId,
                      orgId: KinOrgId.make(props.orgId),
                      personId: author.personId,
                    })
                : undefined
            }
          />
        )}
        {viaCodingAgent === null ? null : (
          <span
            data-slot="kin-via-coding-agent"
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-2xs font-medium text-muted-foreground"
          >
            <TerminalIcon aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{viaCodingAgent}</span>
          </span>
        )}
        {props.replyQuote == null ? null : <KinReplyQuote quote={props.replyQuote} own={row.own} />}
        {attachments.length === 0 ? null : (
          <div
            role={hasBubble ? undefined : "article"}
            aria-label={hasBubble ? undefined : kinMessageLabel(row, formatTime(message.createdAt))}
            className="max-w-full"
          >
            <KinMessageAttachments
              environmentId={props.environmentId}
              attachments={attachments}
              previewKey={props.previewKey}
              clientMessageId={message.clientMessageId}
              own={row.own}
            />
          </div>
        )}
        {refs.length === 0 ? null : (
          <KinDocRefs refs={refs} environmentId={props.environmentId} orgId={props.orgId} />
        )}
        <div className={cn("flex w-full items-center gap-1", row.own && "flex-row-reverse")}>
          {onPage ? (
            <div className="min-w-0 flex-1">
              <KinMessagePage
                environmentId={props.environmentId}
                orgId={props.orgId}
                body={message.body}
                links={message.links}
                embeds={message.embeds}
                label={label}
                head={kinPageHead(message, props.firstName ?? null)}
                foot={hasCard ? card : null}
                onCollapse={props.onJumpToStart}
              />
              {changed === null ? null : (
                <p className="pt-0.5 text-xs text-muted-foreground">{changed}</p>
              )}
              {afterReading === null ? null : (
                <p className="pt-0.5 text-xs text-muted-foreground">{afterReading}</p>
              )}
            </div>
          ) : hasBubble ? (
            <div
              role="article"
              aria-label={label}
              className={update ? UPDATE_LINE : row.own ? BUBBLE : OTHER_BUBBLE}
            >
              {hasBody ? (
                <KinFoldText text={message.body} fold={KIN_FOLD_MESSAGE}>
                  {(shown) => (
                    <KinLinkedMarkdown
                      markdown={
                        props.mentionNames === undefined
                          ? shown
                          : kinMentionMarkdown(shown, props.mentionNames, message.mentions)
                      }
                      links={message.links}
                      environmentId={props.environmentId}
                      orgId={props.orgId}
                    />
                  )}
                </KinFoldText>
              ) : deleted ? (
                <p className="italic text-muted-foreground">Message deleted</p>
              ) : null}
              {suggested || changed !== null ? (
                <p className="pt-0.5 text-xs text-muted-foreground">
                  {suggested ? KIN_CHAT_COPY.suggestion : changed}
                </p>
              ) : null}
              {afterReading === null ? null : (
                <p className="pt-0.5 text-xs text-muted-foreground">{afterReading}</p>
              )}
              {askStatus === null ? null : (
                <p className="pt-0.5 text-xs font-medium text-muted-foreground">{askStatus}</p>
              )}
            </div>
          ) : null}
          {canReact && (hasBubble || !hasCard) ? (
            <KinReactMenu mine={mine} onReact={onReact} />
          ) : null}
          {onReply !== null && (hasBubble || !hasCard) ? (
            <KinReplyAction onReply={onReply} />
          ) : null}
          {developerHint}
        </div>
        {inPlace.kind === "card" && !deleted ? (
          <div className="min-w-0 w-full max-w-[85%]">
            <KinAskInPlaceCard
              askId={inPlace.askId}
              ended={message.askRef?.ended?.ending ?? null}
              environmentId={props.environmentId}
              orgId={props.orgId}
              viewerPersonId={props.viewerPersonId}
              chatId={message.chatId}
              direct={props.direct}
            />
          </div>
        ) : null}
        {hasCard && !onPage ? (
          <div className="flex w-full items-start gap-1">
            {/* A chart or visual after a reply lines up with the reply's own figures. */}
            <div className={cn("min-w-0 flex-1", !kinFigureCard(props.widget) && "max-w-[85%]")}>
              {card}
            </div>
            {canReact && !hasBubble ? <KinReactMenu mine={mine} onReact={onReact} /> : null}
          </div>
        ) : null}
        {row.footerInFeed === true ? null : (
          <KinReplyFooter
            message={message}
            environmentId={props.environmentId}
            orgId={props.orgId}
            connected={props.connected}
          />
        )}
        {props.reactions.length > 0 ? (
          <div className={cn("flex flex-wrap gap-1 px-1", row.own && "justify-end")}>
            {props.reactions.map((chip) => (
              <Button
                key={chip.emoji}
                size="micro"
                variant={chip.mine ? "secondary" : "outline"}
                aria-pressed={chip.mine}
                aria-label={
                  onReact === null
                    ? chip.label
                    : `${chip.label}. ${chip.mine ? KIN_REACTION_COPY.remove : KIN_REACTION_COPY.add}`
                }
                disabled={onReact === null}
                onClick={() => onReact?.(chip.emoji)}
              >
                {chip.emoji} {chip.count}
              </Button>
            ))}
          </div>
        ) : null}
        {props.seenBy}
      </div>
    </KinOutsideMediaPlaceContext>
  );
}

/** A private ask drawn where its group line is, read once from the host for the asked person. */
export function KinAskInPlaceCard(props: {
  readonly askId: string;
  /** How the line says the ask ended; a change reads the card again, so it drops its buttons. */
  readonly ended: string | null;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: KinPersonId | null;
  /** The chat this line sits in, and whether it is direct: the card may live in another chat. */
  readonly chatId: string;
  readonly direct: boolean | undefined;
}) {
  const read = kinClient.askCard({
    environmentId: props.environmentId,
    input:
      props.ended === null ? { askId: props.askId } : { askId: props.askId, ended: props.ended },
  });
  const card = Option.getOrNull(AsyncResult.value(useAtomValue(read)));
  if (card?.kind !== "card") return null;
  return (
    <KinCard
      widget={card.ask.widget}
      environmentId={props.environmentId}
      orgId={props.orgId}
      viewerPersonId={props.viewerPersonId}
      heldFor={null}
      direct={card.ask.chatId === props.chatId ? props.direct : undefined}
      onTapped={() => appAtomRegistry.refresh(read)}
    />
  );
}

/** What an agent's turn changed, as one line under its reply. Names it opens are links in its words. */
export function KinReplyFooter(props: {
  readonly message: KinMessage;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly connected: boolean;
  readonly standalone?: boolean;
}) {
  const { message } = props;
  const receipt = message.status === "deleted" ? null : kinTurnReceiptLine(message.turnChanges);
  if (receipt === null) return null;
  const content = (
    <KinTurnReceipt
      line={receipt}
      turnChanges={message.turnChanges}
      links={message.links}
      environmentId={props.environmentId}
      orgId={props.orgId}
      connected={props.connected}
    />
  );
  return props.standalone ? (
    <div className={cn(ROW, "items-start", rowSpacing(true))}>{content}</div>
  ) : (
    content
  );
}

/** The message a reply answers, as its row quotes it; `author` null for one not loaded here. */
export interface KinQuoted {
  readonly author: string | null;
  readonly line: string;
  /** Brings the quoted message into view; null where it isn't in the feed. */
  readonly onOpen: (() => void) | null;
}

/** The quoted line over a reply: who it answers and their first words. */
export function KinReplyQuote(props: { readonly quote: KinQuoted; readonly own: boolean }) {
  const gt = useGT();
  const { quote } = props;
  const words =
    quote.author === null ? (
      <span className="min-w-0 truncate">{quote.line}</span>
    ) : (
      <>
        <span className="shrink-0 font-medium text-foreground">{quote.author}</span>
        <span className="min-w-0 truncate">{quote.line}</span>
      </>
    );
  const look =
    "flex min-w-0 max-w-[85%] items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground";
  const label =
    quote.author === null
      ? quote.line
      : gt`Replying to ${{ author: quote.author }}: ${{ line: quote.line }}`;
  if (quote.onOpen === null)
    return (
      <p aria-label={label} className={cn(look, props.own && "self-end")}>
        <ReplyIcon aria-hidden className="size-3 shrink-0" />
        {words}
      </p>
    );
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        look,
        "text-left outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset",
        props.own && "self-end",
      )}
      onClick={quote.onOpen}
    >
      <ReplyIcon aria-hidden className="size-3 shrink-0" />
      {words}
    </button>
  );
}

function KinReplyAction(props: { readonly onReply: () => void }) {
  const gt = useGT();
  return (
    <span className="opacity-0 group-hover/kin-message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Button size="icon-xs" variant="ghost-muted" aria-label={gt`Reply`} onClick={props.onReply}>
        <ReplyIcon />
      </Button>
    </span>
  );
}

function KinReactMenu(props: {
  readonly mine: ReadonlySet<KinReactionEmoji>;
  readonly onReact: (emoji: KinReactionEmoji) => void;
}) {
  return (
    <span className="opacity-0 group-hover/kin-message:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
      <Menu>
        <MenuTrigger render={<Button size="icon-xs" variant="ghost-muted" aria-label="React" />}>
          <SmilePlusIcon />
        </MenuTrigger>
        <MenuPopup align="start">
          {KIN_REACTION_EMOJI.map((emoji) => (
            <MenuCheckboxItem
              key={emoji}
              checked={props.mine.has(emoji)}
              onCheckedChange={() => props.onReact(emoji)}
            >
              {emoji} {KIN_REACTION_NAMES[emoji]}
            </MenuCheckboxItem>
          ))}
        </MenuPopup>
      </Menu>
    </span>
  );
}

const noDraftTextAtom: Atom.Atom<string | null> = Atom.make<string | null>(null);

/** A reply still streaming, laid out as its message will be so nothing moves when it lands. */
export function KinDraftRow(props: {
  readonly row: DraftRow;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  /** A direct chat has one lead, so its reply needs no name. */
  readonly direct: boolean;
  /** Live streaming text for this draft; falls back to `row.draft.text` when omitted. */
  readonly draftTextAtom?: Atom.Atom<string | null>;
}) {
  const { row } = props;
  const liveText = useAtomValue(props.draftTextAtom ?? noDraftTextAtom);
  const rawText = liveText ?? row.draft.text;
  const text = kinDraftMarkdown(rawText);
  const label = kinSentences([`${row.authorLabel}, agent`, kinPlainText(text), "Still writing"]);
  // Decided once and held, so the reply never jumps from bubble to page as it streams.
  const [held, setHeld] = useState<KinMessageLayout | null>(null);
  const layout = kinStreamLayout(held ?? (text !== rawText ? "page" : null), rawText);
  if (layout !== held) setHeld(layout);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the held layout to the message row that takes this row's key when the reply posts
  useEffect(() => {
    if (layout !== null) kinHoldStreamLayout(row.key, layout);
  }, [row.key, layout]);
  return (
    <KinOutsideMediaPlaceContext
      value={{ place: KIN_UNSENT_OUTSIDE_MEDIA, environmentId: props.environmentId }}
    >
      <div className={cn(ROW, rowSpacing(row.continues), "items-start")}>
        {row.showAuthor && !props.direct ? (
          <HeadLine label={row.authorLabel} avatar={kinAgentAvatar(row.draft.agentId)} />
        ) : null}
        {layout === "page" ? (
          <KinMessagePage
            environmentId={props.environmentId}
            orgId={props.orgId}
            body={text}
            links={undefined}
            embeds={undefined}
            label={label}
            head={null}
          />
        ) : (
          <div role="article" aria-label={label} className={OTHER_BUBBLE}>
            <KinBody markdown={text} environmentId={props.environmentId} />
          </div>
        )}
      </div>
    </KinOutsideMediaPlaceContext>
  );
}

/**
 * A message its agent took back: one quiet line in its place. The owner side may open what it
 * said; the server sends those words to no one else.
 */
function KinWithdrawnRow(props: {
  readonly line: string;
  readonly said: string | null;
  readonly environmentId: EnvironmentId;
  readonly outsideMedia: KinOutsideMediaPlace;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto flex max-w-4xl flex-col items-center gap-1 px-4 py-1">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <p className="text-center text-xs text-muted-foreground">{props.line}</p>
        {props.said === null ? null : (
          <Button size="xs" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? KIN_CHAT_COPY.hideWithdrawn : KIN_CHAT_COPY.showWithdrawn}
          </Button>
        )}
      </div>
      {open && props.said !== null ? (
        <div className="w-full max-w-xl text-sm text-muted-foreground">
          <KinBody
            markdown={props.said}
            environmentId={props.environmentId}
            outsideMedia={props.outsideMedia}
          />
        </div>
      ) : null}
    </div>
  );
}

type Assignment = {
  readonly target: KinNoticeOpen;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
};

function KinAssignmentLink(props: Assignment & { readonly children: string }) {
  const { target, environmentId, orgId } = props;
  const place = kinRecordPlace(target);
  const open = useKinChatOpen(props);
  return (
    <Link
      to={place.to}
      params={{ environmentId, orgId }}
      search={place.search}
      preload={false}
      title={target.label}
      onClick={(event) => open(target, target.key, event)}
      className="rounded-sm px-1.5 py-2 text-center text-xs wrap-anywhere text-muted-foreground underline underline-offset-2 outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset pointer-coarse:min-h-11"
    >
      {props.children}
    </Link>
  );
}

/** A line from Kin itself, such as a reply that failed: muted, centred, never a bubble. */
export function KinSystemRow(props: {
  /** A notice's heading: the line then reads as a small card, its heading first. */
  readonly title?: string | null;
  readonly body: string;
  /** Opens Settings on Agents, for the notice that no agent is running; null offers nothing. */
  readonly onOpenAgents?: (() => void) | null;
  readonly onRetry: (() => void) | null;
  readonly retryDisabled: boolean;
  readonly open?: Assignment | null;
  /** The Team-room discussion the notice names, opened there; null for none. */
  readonly discussion?: {
    readonly discussionId: string;
    readonly teamRoomId: string;
    readonly environmentId: EnvironmentId;
    readonly orgId: string;
  } | null;
}) {
  const m = useMessages();
  const open = props.open ?? null;
  const discussion = props.discussion ?? null;
  const title = props.title ?? null;
  const onOpenAgents = props.onOpenAgents ?? null;
  if (title !== null)
    return (
      <div className="mx-auto w-full max-w-4xl px-4 py-2">
        <div className="flex flex-col items-start gap-3 rounded-lg border border-border bg-card p-4">
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-foreground">{title}</p>
            <p className="text-sm text-muted-foreground">{props.body}</p>
          </div>
          {onOpenAgents === null ? null : (
            <Button size="sm" onClick={onOpenAgents}>
              Open agents
            </Button>
          )}
        </div>
      </div>
    );
  const parts = kinNoteParts(props.body);
  const inline = open !== null && parts[0]?.text === props.body && parts[0].href === null;
  return (
    <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2 px-4 py-1">
      {inline ? null : (
        <p className="text-center text-xs text-muted-foreground">
          {parts.map((part, index) =>
            part.href === null ? (
              part.text
            ) : (
              <a
                // oxlint-disable-next-line react/no-array-index-key -- a note's parts never move
                key={index}
                href={part.href}
                target="_blank"
                rel="noreferrer noopener"
                className="underline underline-offset-2 hover:text-foreground"
              >
                {part.text}
              </a>
            ),
          )}
        </p>
      )}
      {open === null ? null : (
        <KinAssignmentLink {...open}>{inline ? props.body : open.target.label}</KinAssignmentLink>
      )}
      {discussion === null ? null : (
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/kin/$environmentId/$orgId/$chatId"
              params={{
                environmentId: discussion.environmentId,
                orgId: discussion.orgId,
                chatId: discussion.teamRoomId,
              }}
              search={{ message: discussion.discussionId }}
            />
          }
        >
          {KIN_CARD_COPY.openDiscussion}
        </Button>
      )}
      {props.onRetry === null ? null : (
        <Button size="sm" variant="outline" disabled={props.retryDisabled} onClick={props.onRetry}>
          {m(KIN_RETRY)}
        </Button>
      )}
    </div>
  );
}

/**
 * One agent's words in another's chat, on the left on a quiet bordered surface whichever way they
 * went: an arrow says sent, a reply arrow says answered. Each folds to its first line as T3 folds
 * a message from another thread; a Team-room outcome keeps its way to the discussion in view.
 */
export function KinRelayRow(props: {
  readonly row: RelayRow;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly teamRoomId: string | null;
  readonly previewKey: string;
}) {
  const { row } = props;
  const [expanded, setExpanded] = useState(false);
  const time = formatTime(row.message.createdAt);
  // Files an agent sent with it, drawn as on any message; a fold leaves them in view.
  const attachments = row.message.attachments ?? [];
  const files =
    attachments.length === 0 ? null : (
      <div className="max-w-full">
        <KinMessageAttachments
          environmentId={props.environmentId}
          attachments={attachments}
          previewKey={props.previewKey}
          own={false}
        />
      </div>
    );
  // A person's words an agent passed on: the header T3 gives a message from another thread,
  // naming whose words they are and who brought them; the words themselves stay open.
  if (row.personLabel !== undefined) {
    const words = row.text ?? row.message.body;
    return (
      <div className={cn(ROW, "pt-3", "items-start")}>
        <div
          role="article"
          aria-label={`Sent by ${row.personLabel}, via ${row.agentLabel}, ${time}: ${kinPlainText(words)}${row.afterReading === undefined ? "" : `. ${row.afterReading}`}`}
          className={RELAY_SURFACE}
        >
          <p
            aria-hidden
            className="flex flex-wrap items-center gap-x-1.5 px-3.5 pt-2 text-xs text-muted-foreground"
          >
            <ArrowRightIcon className="size-3.5 shrink-0" />
            <span className="font-medium text-foreground">Sent by {row.personLabel}</span>
            <span>
              via {row.agentLabel} · <span className="tabular-nums">{time}</span>
            </span>
          </p>
          <div className="px-3.5 pb-2 pt-1">
            <KinBody
              markdown={words}
              environmentId={props.environmentId}
              outsideMedia={kinMessageOutsideMedia(row.message)}
            />
          </div>
          {row.afterReading === undefined ? null : (
            <p aria-hidden className="px-3.5 pb-2 text-xs text-muted-foreground">
              {row.afterReading}
            </p>
          )}
        </div>
        {files}
      </div>
    );
  }
  const body = row.message.body;
  const seeHow =
    row.discussionId === null || props.teamRoomId === null ? null : (
      <Link
        to="/kin/$environmentId/$orgId/$chatId"
        params={{
          environmentId: props.environmentId,
          orgId: props.orgId,
          chatId: props.teamRoomId,
        }}
        search={{ message: row.discussionId }}
        className="self-start rounded-sm text-xs text-foreground underline underline-offset-2 outline-none ring-ring hover:text-primary focus-visible:ring-2 focus-visible:ring-inset dark:hover:text-info-foreground"
      >
        {KIN_CARD_COPY.seeHow}
      </Link>
    );
  // A Team-room outcome is its decision line, then "Done: …" quieter under it.
  const [line, ...rest] = body.split("\n");
  const done = row.discussionId === null ? "" : rest.join("\n").trim();
  const words =
    row.discussionId === null ? (
      <KinBody
        markdown={body}
        environmentId={props.environmentId}
        outsideMedia={kinMessageOutsideMedia(row.message)}
      />
    ) : (
      <>
        <KinBody
          markdown={line ?? ""}
          environmentId={props.environmentId}
          outsideMedia={kinMessageOutsideMedia(row.message)}
        />
        {done === "" ? null : <p className="text-xs text-muted-foreground">{done}</p>}
      </>
    );
  const sent = row.relay === "sent_by";
  const label = sent ? `Sent by ${row.agentLabel}` : `${row.agentLabel} replied`;
  // Folded as T3 folds a message from another thread: the whole of it is in the chat it came from.
  if (row.summary !== null)
    return (
      <div className={cn(ROW, "pt-3", "items-start")}>
        <div
          role="article"
          aria-label={`${label}, ${time}: ${kinPlainText(body)}${row.afterReading === undefined ? "" : `. ${row.afterReading}`}`}
          className={cn(RELAY_SURFACE, expanded && "w-full")}
        >
          <FoldedMessageHeader
            icon={sent ? ArrowRightIcon : ReplyIcon}
            label={label}
            summary={row.summary}
            expanded={expanded}
            onToggle={() => setExpanded((value) => !value)}
          />
          {row.afterReading === undefined ? null : (
            <p aria-hidden className="-mt-1 px-3 pb-2 text-xs text-muted-foreground">
              {row.afterReading}
            </p>
          )}
          {expanded ? (
            <div className="flex max-h-96 flex-col gap-1 overflow-auto px-3 pb-3">{words}</div>
          ) : null}
          {seeHow === null ? null : <div className="flex px-3 pb-2">{seeHow}</div>}
        </div>
        {files}
      </div>
    );
  // Held open: a reply holding a card, a figure, or a question to answer.
  return (
    <div className={cn(ROW, "pt-3", "items-start")}>
      <div
        role="article"
        aria-label={`${label}, ${time}: ${kinPlainText(body)}`}
        className={cn(RELAY_SURFACE, "gap-1 px-3.5 py-2")}
      >
        <p aria-hidden className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {sent ? (
            <ArrowRightIcon className="size-3.5 shrink-0" />
          ) : (
            <ReplyIcon className="size-3.5 shrink-0" />
          )}
          {label}
          <span className="tabular-nums">· {time}</span>
        </p>
        {row.discussionId === null && kinPageShape(body) === "page" ? (
          // Its figures draw in place, as they do in the chat it came from.
          <KinMessagePage
            environmentId={props.environmentId}
            orgId={props.orgId}
            body={body}
            links={undefined}
            embeds={undefined}
            label={label}
            head={null}
          />
        ) : (
          words
        )}
        {seeHow}
      </div>
      {files}
    </div>
  );
}

export function KinDayRow(props: { readonly label: string }) {
  return (
    <p
      role="separator"
      className="mx-auto max-w-4xl px-4 pt-4 text-center text-xs font-medium text-muted-foreground"
    >
      {props.label}
    </p>
  );
}

/** Folded agent talk, as T3's work-group row: who talked, what they settled, how much. */
export function KinFoldRow(props: { readonly row: FoldRow; readonly onToggle: () => void }) {
  const { row } = props;
  const label = [kinFoldTalk(row), kinFoldDecision(row), `${row.count} messages`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-1">
      <WorkGroupHeader
        label={label}
        iconName="message-circle"
        expanded={row.expanded}
        onToggle={props.onToggle}
      />
    </div>
  );
}

/** The viewer's message before the host has it: sending, waiting for a connection, or refused. */
export function KinPendingRow(props: {
  readonly entry: KinOutboxEntry;
  readonly connected: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly previewKey: string;
  /** The row above is the viewer's own bubble. */
  readonly continues: boolean;
  /** Puts the body back in the composer and drops the refused send. */
  readonly onEdit: () => void;
  readonly onDiscard: () => void;
  /** The message this send answers, quoted over it. */
  readonly replyQuote?: KinQuoted | null;
}) {
  const { entry } = props;
  const m = useMessages();
  const failed = entry.state === "failed";
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const pending = kinPendingStatus(entry, props.connected, now, m);
  const status = pending.text;
  const stuck = pending.kind === "stuck";
  const turnsIn = pending.kind === "failed" || stuck ? null : (pending.stuckInMs ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one repaint when a wait turns into "Not sent yet"
  useEffect(() => {
    if (turnsIn === null) return;
    const timer = window.setTimeout(() => setNow(Date.now()), turnsIn);
    return () => window.clearTimeout(timer);
  }, [turnsIn]);
  const attachments = entry.attachments ?? [];
  const hasBody = entry.body.trim().length > 0;
  const label = kinSentences([`You: ${kinPlainText(kinMessageSummary(entry))}`, status]);
  return (
    <div className={cn(ROW, rowSpacing(props.continues), "items-end")}>
      {props.replyQuote == null ? null : <KinReplyQuote quote={props.replyQuote} own />}
      {attachments.length === 0 ? null : (
        <div
          role={hasBody ? undefined : "article"}
          aria-label={hasBody ? undefined : label}
          className={cn("max-w-full", !failed && "opacity-70")}
        >
          <KinMessageAttachments
            environmentId={props.environmentId}
            attachments={attachments}
            previewKey={props.previewKey}
            clientMessageId={entry.clientMessageId}
            unposted
            own
          />
        </div>
      )}
      {entry.refs === undefined ? null : (
        <KinDocRefs refs={entry.refs} environmentId={props.environmentId} orgId={props.orgId} />
      )}
      {hasBody ? (
        <div
          role="article"
          aria-label={label}
          className={cn(BUBBLE, "whitespace-pre-wrap", !failed && "opacity-70")}
        >
          <KinFoldText text={entry.body} fold={KIN_FOLD_MESSAGE}>
            {(shown) => shown}
          </KinFoldText>
        </div>
      ) : null}
      <div className="flex items-center gap-1 px-1">
        <span
          role={failed || stuck ? "alert" : undefined}
          className={cn(
            "text-xs",
            failed ? "text-destructive-foreground" : "text-muted-foreground",
          )}
        >
          {status}
        </span>
        {stuck ? (
          <>
            {hasBody ? (
              <Button
                size="micro"
                variant="ghost"
                onClick={() =>
                  void navigator.clipboard.writeText(entry.body).then(() => setCopied(true))
                }
              >
                {m(copied ? KIN_OUTBOX_STATUS.copied : KIN_OUTBOX_STATUS.copy)}
              </Button>
            ) : null}
            <Button
              size="micro"
              variant="ghost"
              onClick={() => void kinOutbox.deliver(props.environmentId)}
            >
              {m(KIN_RETRY)}
            </Button>
          </>
        ) : null}
        {failed ? (
          <>
            {hasBody ? (
              <Button size="micro" variant="ghost" onClick={props.onEdit}>
                Edit
              </Button>
            ) : null}
            <Button size="micro" variant="ghost-destructive" onClick={props.onDiscard}>
              Delete
            </Button>
          </>
        ) : null}
      </div>
    </div>
  );
}
