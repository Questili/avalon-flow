import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import {
  avalonBodyMarkdown,
  avalonChangedAfterReading,
  avalonChangedMark,
  avalonIsRawDiagnosticNoise,
  avalonMessageLabel,
  avalonViaCodingAgentBadge,
  avalonWithdrawnLine,
  avalonPlainText,
  type AvalonFeedRow,
  AVALON_CHAT_COPY,
} from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonMessageSummary } from "@t3tools/client-runtime/avalon/avalonAttachments";
import {
  avalonReplyTarget,
  type AvalonReplyTarget,
} from "@t3tools/client-runtime/avalon/react/useAvalonComposerState";
import { scheduleAvalonBounded } from "@t3tools/shared/avalonBoundedTimer";
import { avalonTurnReceiptLine } from "@t3tools/client-runtime/avalon/avalonTurnReceipt";
import { avalonCardDraws } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  avalonAskInPlace,
  avalonAskRefStatus,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  avalonDraftMarkdown,
  avalonMessageLayout,
  avalonPageHead,
  avalonStreamLayout,
  type AvalonMessageLayout,
} from "@t3tools/client-runtime/avalon/avalonMessagePage";
import { avalonNoticeParts } from "@t3tools/client-runtime/avalon/avalonNotice";
import {
  AVALON_UNSENT_OUTSIDE_MEDIA,
  avalonMessageOutsideMedia,
  type AvalonOutsideMediaPlace,
} from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { avalonDocRefLabel } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_COMPOSER_COPY,
  AVALON_MESSAGE_MAX_LENGTH,
  AVALON_OUTBOX_STATUS,
  avalonOutboxRetractable,
  avalonPendingStatus,
  type AvalonOutboxEntry,
} from "@t3tools/client-runtime/avalon/avalonOutbox";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_REACTION_COPY,
  AVALON_REACTION_NAMES,
  type AvalonReactionChip,
} from "@t3tools/client-runtime/avalon/avalonReactions";
import { avalonAuthorAvatar } from "@t3tools/client-runtime/avalon/avalonGroups";
import {
  avalonMentionMarkdown,
  type AvalonMentionName,
} from "@t3tools/client-runtime/avalon/avalonMentions";
import {
  avalonAgentAvatar,
  avalonSentences,
  type AvalonAvatarView,
} from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AvalonAvatar } from "./AvalonAvatar";
import { avalonOutbox } from "./avalonOutbox";
import { openAvalonProfile } from "./avalonProfileState";
import {
  avalonPageShape,
  AVALON_REACTION_EMOJI,
  AvalonOrgId,
  type EnvironmentId,
  type AvalonMessage,
  type AvalonMessageLink,
  type AvalonMessageRef,
  AvalonPersonId,
  type AvalonReactionEmoji,
  type AvalonDocFile,
  type AvalonWidget,
  avalonWhenFormat,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { avalonSettledRunLine } from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import { useGT, useMessages } from "gt-react";
import {
  ArrowRightIcon,
  FileTextIcon,
  PencilIcon,
  ReplyIcon,
  SmilePlusIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { Fragment, useEffect, useState, type ReactNode } from "react";

import { AvalonMarkdown } from "./AvalonMarkdown";
import { AvalonConfirm } from "./AvalonConfirm";
import { AvalonFoldText } from "./AvalonFold";
import { AVALON_FOLD_MESSAGE } from "@t3tools/client-runtime/avalon/avalonFold";
import { AvalonOutsideMediaPlaceContext } from "./AvalonOutsideMedia";
import { FoldedMessageHeader } from "../components/chat/TimelineUserMessageRow";
import { Button } from "../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { Skeleton } from "../components/ui/skeleton";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { AvalonCard } from "./AvalonCards";
import { AvalonCardGroup } from "./AvalonCardGroup";
import { AvalonSettledRun } from "./AvalonReviewStatusLine";
import { avalonClient } from "./avalonClient";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonMessageAttachments } from "./AvalonMessageAttachments";
import { AvalonInAppLink, AvalonLinkedMarkdown, AvalonMessagePage } from "./AvalonMessagePage";
import { AVALON_ENGINE_PATH, AVALON_FILES_PATH } from "./avalonPlaceSearch";
import { avalonChatRecordPlace } from "./avalonPlaces";
import { AvalonTurnReceipt } from "./AvalonTurnReceipt";
import { AvalonWait } from "./AvalonWait";
import { AvalonLoadFailed } from "./AvalonWorkParts";

type MessageRow = Extract<AvalonFeedRow, { readonly type: "message" }>;
type DraftRow = Extract<AvalonFeedRow, { readonly type: "draft" }>;
type RelayRow = Extract<AvalonFeedRow, { readonly type: "relay" }>;

const timeFormat = avalonWhenFormat("time");
const lengthFormat = new Intl.NumberFormat();
export const formatAvalonMessageTime = (iso: string) => timeFormat.format(new Date(iso));
const formatTime = formatAvalonMessageTime;

const ROW = "mx-auto flex w-full max-w-4xl flex-col gap-1 px-4";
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
  "flex w-full min-w-0 flex-col rounded-2xl border border-border bg-muted/40 text-sm text-foreground";

// A streamed reply's layout by the row key its message takes, so posting never re-lays it out.
const streamLayouts = new Map<string, AvalonMessageLayout>();
const STREAM_LAYOUTS_KEPT = 200;
function avalonHoldStreamLayout(key: string, layout: AvalonMessageLayout) {
  streamLayouts.delete(key);
  streamLayouts.set(key, layout);
  const oldest = streamLayouts.keys().next();
  if (streamLayouts.size > STREAM_LAYOUTS_KEPT && oldest.done !== true)
    streamLayouts.delete(oldest.value);
}

/** Who and when, over the first bubble of a group. The bubble's own label reads both aloud. */
function HeadLine(props: {
  readonly label: string;
  readonly avatar?: AvalonAvatarView | null;
  /** A person's name opens their profile. */
  readonly onOpen?: (() => void) | undefined;
}) {
  const content = (
    <>
      {props.avatar == null ? null : <AvalonAvatar avatar={props.avatar} size="xs" />}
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

function AvalonBody(props: {
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly outsideMedia?: AvalonOutsideMediaPlace;
}) {
  return (
    <AvalonMarkdown
      {...(props.outsideMedia === undefined ? {} : { outsideMedia: props.outsideMedia })}
      text={avalonBodyMarkdown(props.markdown)}
      cwd={undefined}
      environmentId={props.environmentId}
      lineBreaks
    />
  );
}

/** What a message is about, by name: "Launch plan › Pricing". */
export function AvalonDocRefMark(props: { readonly label: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-xs text-foreground">
      <FileTextIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="truncate">{props.label}</span>
    </span>
  );
}

/** The doc sections, records or Spaces a message points at; each opens on its own page. */
function AvalonDocRefs(props: {
  readonly refs: ReadonlyArray<AvalonMessageRef>;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const link =
    "min-w-0 rounded-md outline-none ring-ring hover:opacity-80 focus-visible:ring-2 focus-visible:ring-inset";
  return (
    <div className="flex max-w-[85%] flex-wrap gap-1">
      {props.refs.map((ref) => {
        const label = avalonDocRefLabel(ref, m);
        const [key, place] =
          ref._tag === "record"
            ? [`record:${ref.key}`, avalonChatRecordPlace(ref)]
            : ref._tag === "space"
              ? [
                  `space:${ref.space}:${ref.page ?? ""}`,
                  // Files is a place of its own, not a Space.
                  ref.space === "files"
                    ? { to: AVALON_FILES_PATH, params: {}, search: {} }
                    : { to: AVALON_ENGINE_PATH, params: { space: ref.space }, search: {} },
                ]
              : [
                  `${ref.key}:${ref.section ?? ""}`,
                  {
                    to: AVALON_FILES_PATH,
                    params: {},
                    search: {
                      doc: ref.key,
                      ...(ref.section === null ? {} : { section: ref.section }),
                    },
                  },
                ];
        return (
          <Link
            key={key}
            to={place.to}
            params={{ ...params, ...place.params }}
            search={place.search}
            aria-label={gt`Open ${{ label }}`}
            className={link}
          >
            <AvalonDocRefMark label={label} />
          </Link>
        );
      })}
    </div>
  );
}

/** One message: the viewer's own sit right, others left; `head` names who and when over a group. */
export function AvalonMessageRow(props: {
  readonly row: MessageRow;
  readonly head: string | null;
  /** A direct chat names nobody over a bubble, so it draws no author's face either; undefined until read. */
  readonly direct: boolean | undefined;
  readonly widget: AvalonWidget | undefined;
  /** Files a mail card opens itself (`avalonMailedPapers`). */
  readonly papers?: ReadonlyArray<AvalonDocFile> | undefined;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: AvalonPersonId | null;
  /** The card's agent by name when it is retired, so its reminders and schedules read as on hold. */
  readonly heldFor: string | null;
  /** The viewer may only read this chat: its cards offer nothing that writes in it. */
  readonly readOnly?: boolean;
  readonly reactions: ReadonlyArray<AvalonReactionChip>;
  /** Toggles the viewer's reaction; null where they can't react, such as a privileged card. */
  readonly onReact: ((emoji: AvalonReactionEmoji) => void) | null;
  readonly previewKey: string;
  /** The reader's first name, for a brief's greeting. */
  readonly firstName?: string | null;
  readonly connected: boolean;
  /** The cards this row leads, drawn as one (`avalonGroupCardRows`); `widget` is the first's. */
  readonly group?: {
    readonly question: AvalonWidget | undefined;
    readonly cards: ReadonlyArray<AvalonWidget | undefined>;
    /** Each mail card's own files, by its widget id. */
    readonly papers: ReadonlyMap<string, ReadonlyArray<AvalonDocFile>>;
  };
  /** Every name the host reads `@` against here; who it named (`mentions`) shows in bold. */
  readonly mentionNames?: ReadonlyArray<AvalonMentionName>;
  /** Under the viewer's own latest message in a group: who has read it. */
  readonly seenBy?: ReactNode;
  /** The message this one answers, quoted over it. */
  readonly replyQuote?: AvalonQuoted | null;
  /** Puts this message in the composer's reply line; null where the viewer can't reply here. */
  readonly onReply?: (() => void) | null;
  /** Starts inline editing for the viewer's own message; null when not editable. */
  readonly onEdit?: (() => void) | null;
  /** Starts delete confirmation for the viewer's own message; null when not deletable. */
  readonly onDelete?: (() => void) | null;
  /** Active inline edit session for this message row. */
  readonly editing?: {
    readonly draft?: string;
    readonly onDraftChange?: (body: string) => void;
    readonly saving: boolean;
    readonly onSave: (body: string) => void;
    readonly onCancel: () => void;
  } | null;
  /** A long brief was folded back: the feed brings its top into view. */
  readonly onJumpToStart?: () => void;
}) {
  const { row, onReact } = props;
  const gt = useGT();
  const m = useMessages();
  const { message } = row;
  const about = avalonReplyTarget(
    { messageId: message.messageId, body: avalonMessageSummary(message) },
    row.own ? gt`You` : row.authorLabel,
  );
  const { author } = message;
  const withdrawn = avalonWithdrawnLine(row);
  if (withdrawn !== null)
    return (
      <AvalonWithdrawnRow
        line={withdrawn}
        said={message.withdrawn?.said ?? null}
        environmentId={props.environmentId}
        outsideMedia={avalonMessageOutsideMedia(message)}
      />
    );
  const rawChanged = avalonChangedMark(message, formatTime);
  const changed =
    rawChanged === null ? null : message.author._tag === "agent" ? rawChanged : gt`Edited`;
  const deleted = message.status === "deleted";
  const suggested = message.status === "suggested";
  const afterReading =
    deleted || message.afterReading === undefined
      ? null
      : m(avalonChangedAfterReading(message.afterReading));
  const viaCodingAgent = avalonViaCodingAgentBadge(row);
  const hasBody = !deleted && message.body.trim().length > 0;
  const update = hasBody && !row.own && message.progress === true;
  const hasCard =
    !deleted &&
    message.widgetId !== null &&
    avalonCardDraws(props.widget, props.environmentId, hasBody);
  // A private ask's line: the asked person reads the card here, by id; everyone else the line.
  const inPlace = avalonAskInPlace(message, { personId: props.viewerPersonId });
  const askStatus = deleted ? null : avalonAskRefStatus(message);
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
  const onEdit = deleted || suggested ? null : (props.onEdit ?? null);
  const onDelete = deleted || suggested ? null : (props.onDelete ?? null);
  const editing = deleted ? null : (props.editing ?? null);
  const layout =
    row.own || !hasBody || update
      ? "bubble"
      : message.ui?.length
        ? "page"
        : (streamLayouts.get(row.key) ?? avalonMessageLayout(message));
  const label = `${avalonMessageLabel(row, formatTime(message.createdAt))}${afterReading === null ? "" : ` ${afterReading}`}`;
  // A page's card is its foot, across the page's width.
  const onPage = hasBubble && layout !== "bubble";
  const drawCard = (
    widget: AvalonWidget | undefined,
    papers: ReadonlyArray<AvalonDocFile> | undefined,
  ) => (
    <AvalonCard
      widget={widget}
      papers={papers}
      environmentId={props.environmentId}
      orgId={props.orgId}
      viewerPersonId={props.viewerPersonId}
      heldFor={props.heldFor}
      readOnly={props.readOnly === true}
      direct={props.direct}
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
      />
    );

  return (
    <AvalonOutsideMediaPlaceContext
      value={{ place: avalonMessageOutsideMedia(message), environmentId: props.environmentId }}
    >
      <div
        className={cn(
          ROW,
          // A page starts a new block even inside one author's run.
          layout === "bubble" ? rowSpacing(row.continues) : "pt-5",
          "group/avalon-message",
          row.own ? "items-end" : "items-start",
        )}
      >
        {props.head === null ? null : (
          <HeadLine
            label={props.head}
            avatar={
              row.showAuthor && props.direct === false && message.author._tag !== "system"
                ? avalonAuthorAvatar(message.author)
                : null
            }
            onOpen={
              author._tag === "human" && !row.own
                ? () =>
                    openAvalonProfile({
                      environmentId: props.environmentId,
                      orgId: AvalonOrgId.make(props.orgId),
                      personId: author.personId,
                    })
                : undefined
            }
          />
        )}
        {viaCodingAgent === null ? null : (
          <span
            data-slot="avalon-via-coding-agent"
            className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-2xs font-medium text-muted-foreground"
          >
            <TerminalIcon aria-hidden className="size-3 shrink-0" />
            <span className="truncate">{viaCodingAgent}</span>
          </span>
        )}
        {props.replyQuote == null ? null : (
          <AvalonReplyQuote quote={props.replyQuote} own={row.own} />
        )}
        {attachments.length === 0 ? null : (
          <div
            role={hasBubble ? undefined : "article"}
            aria-label={
              hasBubble ? undefined : avalonMessageLabel(row, formatTime(message.createdAt))
            }
            className="max-w-full"
          >
            <AvalonMessageAttachments
              environmentId={props.environmentId}
              orgId={props.orgId}
              attachments={attachments}
              previewKey={props.previewKey}
              clientMessageId={message.clientMessageId}
              own={row.own}
            />
          </div>
        )}
        {refs.length === 0 ? null : (
          <AvalonDocRefs refs={refs} environmentId={props.environmentId} orgId={props.orgId} />
        )}
        <div className={cn("flex w-full items-center gap-1", row.own && "flex-row-reverse")}>
          {editing !== null ? (
            <AvalonInlineMessageEditor
              key={message.messageId}
              initialBody={message.body}
              {...(editing.draft === undefined ? {} : { draft: editing.draft })}
              {...(editing.onDraftChange === undefined
                ? {}
                : { onDraftChange: editing.onDraftChange })}
              saving={editing.saving}
              onSave={editing.onSave}
              onCancel={editing.onCancel}
            />
          ) : onPage ? (
            <div className="min-w-0 flex-1">
              <AvalonMessagePage
                environmentId={props.environmentId}
                orgId={props.orgId}
                body={message.body}
                links={message.links}
                embeds={message.embeds}
                ui={message.ui}
                label={label}
                head={avalonPageHead(message, props.firstName ?? null)}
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
                <AvalonFoldText text={message.body} fold={AVALON_FOLD_MESSAGE}>
                  {(shown) => (
                    <AvalonLinkedMarkdown
                      markdown={
                        props.mentionNames === undefined
                          ? shown
                          : avalonMentionMarkdown(shown, props.mentionNames, message.mentions)
                      }
                      links={message.links}
                      environmentId={props.environmentId}
                      orgId={props.orgId}
                    />
                  )}
                </AvalonFoldText>
              ) : deleted ? (
                <p className="italic text-muted-foreground">{gt`Message deleted`}</p>
              ) : null}
              {suggested || changed !== null ? (
                <p className="pt-0.5 text-xs text-muted-foreground">
                  {suggested ? AVALON_CHAT_COPY.suggestion : changed}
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
          {editing === null && canReact && (hasBubble || !hasCard) ? (
            <AvalonReactMenu about={about} mine={mine} onReact={onReact} />
          ) : null}
          {editing === null && onReply !== null && (hasBubble || !hasCard) ? (
            <AvalonReplyAction about={about} onReply={onReply} />
          ) : null}
          {editing === null && onEdit !== null && (hasBubble || !hasCard) ? (
            <AvalonEditAction onEdit={onEdit} />
          ) : null}
          {editing === null && onDelete !== null && (hasBubble || !hasCard) ? (
            <AvalonDeleteAction onDelete={onDelete} />
          ) : null}
        </div>
        {inPlace.kind === "card" && !deleted ? (
          <div className="min-w-0 w-full pe-8 sm:pe-7">
            <AvalonAskInPlaceCard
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
            <div className="min-w-0 flex-1">{card}</div>
            {/* Kept without the menu too, so cards one under another share one width. */}
            <div className="w-7 shrink-0 sm:w-6">
              {canReact && !hasBubble ? <AvalonReactMenu mine={mine} onReact={onReact} /> : null}
            </div>
          </div>
        ) : null}
        {row.footerInFeed === true ? null : (
          <AvalonReplyFooter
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
                    : `${chip.label}. ${chip.mine ? AVALON_REACTION_COPY.remove : AVALON_REACTION_COPY.add}`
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
    </AvalonOutsideMediaPlaceContext>
  );
}

/** A private ask drawn where its group line is, read once from the host for the asked person. */
export function AvalonAskInPlaceCard(props: {
  readonly askId: string;
  /** How the line says the ask ended; a change reads the card again, so it drops its buttons. */
  readonly ended: string | null;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: AvalonPersonId | null;
  /** The chat this line sits in, and whether it is direct: the card may live in another chat. */
  readonly chatId: string;
  readonly direct: boolean | undefined;
}) {
  const read = avalonClient.askCard({
    environmentId: props.environmentId,
    input:
      props.ended === null ? { askId: props.askId } : { askId: props.askId, ended: props.ended },
  });
  const gt = useGT();
  const m = useMessages();
  const result = useAtomValue(read);
  const card = Option.getOrNull(AsyncResult.value(result));
  if (card === null)
    return AsyncResult.isFailure(result) ? (
      <AvalonLoadFailed
        what={m(AVALON_SCREEN_COPY.askCardFailed)}
        cause={result}
        onRetry={() => appAtomRegistry.refresh(read)}
      />
    ) : (
      <AvalonWait role="status" aria-label={gt`Loading`}>
        <Skeleton className="h-24 w-full" />
      </AvalonWait>
    );
  if (card.kind !== "card")
    // Once it ended, the line above already says how.
    return props.ended === null ? (
      <p className="px-1 text-xs text-muted-foreground">{m(AVALON_SCREEN_COPY.askNotYours)}</p>
    ) : null;
  return (
    <AvalonCard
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
export function AvalonReplyFooter(props: {
  readonly message: AvalonMessage;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly connected: boolean;
  readonly standalone?: boolean;
}) {
  const { message } = props;
  const receipt = message.status === "deleted" ? null : avalonTurnReceiptLine(message.turnChanges);
  if (receipt === null) return null;
  const content = (
    <AvalonTurnReceipt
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
export interface AvalonQuoted {
  readonly author: string | null;
  readonly line: string;
  /** Brings the quoted message into view; null where it isn't in the feed. */
  readonly onOpen: (() => void) | null;
}

/** The quoted line over a reply: who it answers and their first words. */
export function AvalonReplyQuote(props: { readonly quote: AvalonQuoted; readonly own: boolean }) {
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

/** Whose message a button is for and its first words: heard whole, a long one hides the button. */
type AvalonAbout = Pick<AvalonReplyTarget, "author" | "line">;

function AvalonReplyAction(props: { readonly about: AvalonAbout; readonly onReply: () => void }) {
  const gt = useGT();
  return (
    <span className="opacity-0 group-hover/avalon-message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={gt`Reply to ${{ author: props.about.author }}: ${{ line: props.about.line }}`}
        onClick={props.onReply}
      >
        <ReplyIcon />
      </Button>
    </span>
  );
}

function AvalonEditAction(props: { readonly onEdit: () => void }) {
  const m = useMessages();
  return (
    <span className="opacity-0 group-hover/avalon-message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={m(AVALON_CHAT_COPY.editMessage)}
        onClick={props.onEdit}
      >
        <PencilIcon />
      </Button>
    </span>
  );
}

function AvalonDeleteAction(props: { readonly onDelete: () => void }) {
  const m = useMessages();
  return (
    <span className="opacity-0 group-hover/avalon-message:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={m(AVALON_CHAT_COPY.deleteMessage)}
        onClick={props.onDelete}
      >
        <Trash2Icon />
      </Button>
    </span>
  );
}

function AvalonInlineMessageEditor(props: {
  readonly initialBody: string;
  readonly draft?: string;
  readonly onDraftChange?: (body: string) => void;
  readonly saving: boolean;
  readonly onSave: (body: string) => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const [localDraft, setLocalDraft] = useState(props.initialBody);
  const draft = props.draft ?? localDraft;
  const setDraft = (next: string) => {
    if (props.onDraftChange !== undefined) props.onDraftChange(next);
    else setLocalDraft(next);
  };
  const tooLong = draft.length > AVALON_MESSAGE_MAX_LENGTH;
  const tooLongNotice = tooLong
    ? AVALON_COMPOSER_COPY.tooLong(
        lengthFormat.format(draft.length),
        lengthFormat.format(AVALON_MESSAGE_MAX_LENGTH),
      )
    : null;
  const canSave =
    !props.saving && !tooLong && draft.trim().length > 0 && draft !== props.initialBody;
  const submit = () => {
    if (!canSave) return;
    props.onSave(draft);
  };
  return (
    <div className="flex w-full max-w-[85%] flex-col gap-2 rounded-2xl border border-border bg-card p-2.5">
      <Textarea
        size="sm"
        rows={2}
        autoFocus
        disabled={props.saving}
        value={draft}
        aria-label={m(AVALON_CHAT_COPY.editMessage)}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            props.onCancel();
          } else if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault();
            submit();
          }
        }}
      />
      {tooLongNotice === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {tooLongNotice}
        </p>
      )}
      <div className="flex items-center justify-end gap-1.5">
        <Button size="xs" variant="ghost" disabled={props.saving} onClick={props.onCancel}>
          {gt`Cancel`}
        </Button>
        <Button size="xs" disabled={!canSave} onClick={submit}>
          {props.saving ? gt`Saving…` : gt`Save`}
        </Button>
      </div>
    </div>
  );
}

function AvalonReactMenu(props: {
  readonly about?: AvalonAbout;
  readonly mine: ReadonlySet<AvalonReactionEmoji>;
  readonly onReact: (emoji: AvalonReactionEmoji) => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  return (
    <span className="opacity-0 group-hover/avalon-message:opacity-100 focus-within:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={
                props.about === undefined
                  ? gt`React`
                  : gt`React to ${{ author: props.about.author }}: ${{ line: props.about.line }}`
              }
            />
          }
        >
          <SmilePlusIcon />
        </PopoverTrigger>
        <PopoverPopup side="top" align="start" padding="compact">
          <ToggleGroup
            multiple
            variant="default"
            aria-label={gt`React`}
            value={[...props.mine]}
            className="flex-wrap max-sm:max-w-59"
          >
            {AVALON_REACTION_EMOJI.map((emoji) => (
              <SharedTooltipTrigger
                key={emoji}
                label={AVALON_REACTION_NAMES[emoji]}
                render={
                  <Toggle
                    value={emoji}
                    aria-label={AVALON_REACTION_NAMES[emoji]}
                    onPressedChange={() => {
                      setOpen(false);
                      props.onReact(emoji);
                    }}
                  />
                }
              >
                {emoji}
              </SharedTooltipTrigger>
            ))}
          </ToggleGroup>
        </PopoverPopup>
      </Popover>
    </span>
  );
}

const noDraftTextAtom: Atom.Atom<string | null> = Atom.make<string | null>(null);

/** A reply still streaming, laid out as its message will be so nothing moves when it lands. */
export function AvalonDraftRow(props: {
  readonly row: DraftRow;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  /** A direct chat has one lead, so its reply needs no name. */
  readonly direct: boolean | undefined;
  /** Live streaming text for this draft; falls back to `row.draft.text` when omitted. */
  readonly draftTextAtom?: Atom.Atom<string | null>;
}) {
  const { row } = props;
  const liveText = useAtomValue(props.draftTextAtom ?? noDraftTextAtom);
  const rawText = liveText ?? row.draft.text;
  const text = avalonDraftMarkdown(rawText);
  const label = avalonSentences([
    `${row.authorLabel}, agent`,
    avalonPlainText(text),
    "Still writing",
  ]);
  // Decided once and held, so the reply never jumps from bubble to page as it streams.
  const [held, setHeld] = useState<AvalonMessageLayout | null>(null);
  const layout = avalonStreamLayout(held ?? (text !== rawText ? "page" : null), rawText);
  if (layout !== held) setHeld(layout);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands the held layout to the message row that takes this row's key when the reply posts
  useEffect(() => {
    if (layout !== null) avalonHoldStreamLayout(row.key, layout);
  }, [row.key, layout]);
  return (
    <AvalonOutsideMediaPlaceContext
      value={{ place: AVALON_UNSENT_OUTSIDE_MEDIA, environmentId: props.environmentId }}
    >
      <div className={cn(ROW, rowSpacing(row.continues), "items-start")}>
        {row.showAuthor && props.direct === false ? (
          <HeadLine label={row.authorLabel} avatar={avalonAgentAvatar(row.draft.agentId)} />
        ) : null}
        {layout === "page" ? (
          <AvalonMessagePage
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
            <AvalonBody markdown={text} environmentId={props.environmentId} />
          </div>
        )}
      </div>
    </AvalonOutsideMediaPlaceContext>
  );
}

/**
 * A message its agent took back: one quiet line in its place. The owner side may open what it
 * said; the server sends those words to no one else.
 */
function AvalonWithdrawnRow(props: {
  readonly line: string;
  readonly said: string | null;
  readonly environmentId: EnvironmentId;
  readonly outsideMedia: AvalonOutsideMediaPlace;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto flex max-w-4xl flex-col items-center gap-1 px-4 py-1">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <p className="text-center text-xs text-muted-foreground">{props.line}</p>
        {props.said === null ? null : (
          <Button size="xs" variant="ghost" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? AVALON_CHAT_COPY.hideWithdrawn : AVALON_CHAT_COPY.showWithdrawn}
          </Button>
        )}
      </div>
      {open && props.said !== null ? (
        <div className="w-full max-w-xl text-sm text-muted-foreground">
          <AvalonBody
            markdown={props.said}
            environmentId={props.environmentId}
            outsideMedia={props.outsideMedia}
          />
        </div>
      ) : null}
    </div>
  );
}

const NOTICE_LINK =
  "rounded-sm underline underline-offset-2 outline-none ring-ring hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset";

/** A line from Avalon itself, such as a reply that failed: muted, centred, never a bubble. */
export function AvalonSystemRow(props: {
  /** A notice's heading: the line then reads as a small card, its heading first. */
  readonly title?: string | null;
  readonly body: string;
  /** Opens Settings on Agents, for the notice that no agent is running; null offers nothing. */
  readonly onOpenAgents?: (() => void) | null;
  readonly onRetry: (() => void) | null;
  readonly retryDisabled: boolean;
  /** Where the line is, and what it names that this reader may open. */
  readonly names?: {
    readonly environmentId: EnvironmentId;
    readonly orgId: string;
    readonly links: ReadonlyArray<AvalonMessageLink> | undefined;
  };
}) {
  const m = useMessages();
  const title = props.title ?? null;
  const onOpenAgents = props.onOpenAgents ?? null;
  if (title === null && props.onRetry === null && avalonIsRawDiagnosticNoise(props.body))
    return null;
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
  const { names } = props;
  const { whole, parts } = avalonNoticeParts(props.body, names?.links);
  return (
    <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-center gap-2 px-4 py-1">
      {whole !== null && names !== undefined ? (
        <AvalonInAppLink
          {...names}
          link={whole}
          label={props.body}
          className={`${NOTICE_LINK} px-1.5 py-2 text-center text-xs wrap-anywhere text-muted-foreground pointer-coarse:min-h-11`}
        />
      ) : (
        <p className="text-center text-xs text-muted-foreground">
          {parts.map((part, index) =>
            part.link !== null && names !== undefined ? (
              <AvalonInAppLink
                {...names}
                // oxlint-disable-next-line react/no-array-index-key -- a note's parts never move
                key={index}
                link={part.link}
                label={part.text}
                className={NOTICE_LINK}
              />
            ) : part.href === null ? (
              part.text
            ) : (
              <a
                // oxlint-disable-next-line react/no-array-index-key -- a note's parts never move
                key={index}
                href={part.href}
                target="_blank"
                rel="noreferrer noopener"
                className={NOTICE_LINK}
              >
                {part.text}
              </a>
            ),
          )}
        </p>
      )}
      {props.onRetry === null ? null : (
        <Button size="sm" variant="outline" disabled={props.retryDisabled} onClick={props.onRetry}>
          {m(AVALON_RETRY)}
        </Button>
      )}
    </div>
  );
}

/**
 * One agent's words in another's chat, on the left on a quiet bordered surface whichever way they
 * went: an arrow says sent, a reply arrow says answered. Each folds to its first line as T3 folds
 * a message from another thread.
 */
export function AvalonRelayRow(props: {
  readonly row: RelayRow;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly previewKey: string;
  readonly direct?: boolean | undefined;
}) {
  const gt = useGT();
  const { row } = props;
  const [expanded, setExpanded] = useState(false);
  const time = formatTime(row.message.createdAt);
  // Files an agent sent with it, drawn as on any message; a fold leaves them in view.
  const attachments = row.message.attachments ?? [];
  const files =
    attachments.length === 0 ? null : (
      <div className="max-w-full">
        <AvalonMessageAttachments
          environmentId={props.environmentId}
          orgId={props.orgId}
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
    const showVia = props.direct !== true;
    const personId = row.message.relay?.personId;
    return (
      <div className={cn(ROW, "pt-3", "items-start")}>
        <div
          role="article"
          aria-label={`Sent by ${row.personLabel}${showVia ? `, via ${row.agentLabel}` : ""}, ${time}: ${avalonPlainText(words)}${row.afterReading === undefined ? "" : `. ${row.afterReading}`}`}
          className={RELAY_SURFACE}
        >
          <p className="flex flex-wrap items-center gap-x-1.5 px-3.5 pt-2 text-xs text-muted-foreground">
            <ArrowRightIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="font-medium text-foreground">
              {gt`Sent by`}{" "}
              {personId === undefined ? (
                row.personLabel
              ) : (
                <button
                  type="button"
                  className="rounded-xs font-medium text-info-foreground outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                  onClick={() =>
                    openAvalonProfile({
                      environmentId: props.environmentId,
                      orgId: AvalonOrgId.make(props.orgId),
                      personId,
                    })
                  }
                >
                  {row.personLabel}
                </button>
              )}
            </span>
            <span>
              {showVia ? `via ${row.agentLabel} · ` : null}
              <span className="tabular-nums">{time}</span>
            </span>
          </p>
          <div className="px-3.5 pb-2 pt-1">
            <AvalonBody
              markdown={words}
              environmentId={props.environmentId}
              outsideMedia={avalonMessageOutsideMedia(row.message)}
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
  const words = (
    <AvalonBody
      markdown={body}
      environmentId={props.environmentId}
      outsideMedia={avalonMessageOutsideMedia(row.message)}
    />
  );
  const sent = row.relay === "sent_by";
  const label = sent ? `Sent by ${row.agentLabel}` : `${row.agentLabel} replied`;
  // Folded as T3 folds a message from another thread: the whole of it is in the chat it came from.
  if (row.summary !== null)
    return (
      <div className={cn(ROW, "pt-3", "items-start")}>
        <div
          role="article"
          aria-label={`${label}, ${time}: ${avalonPlainText(body)}${row.afterReading === undefined ? "" : `. ${row.afterReading}`}`}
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
        </div>
        {files}
      </div>
    );
  // Held open: a reply holding a card, a figure, or a question to answer.
  return (
    <div className={cn(ROW, "pt-3", "items-start")}>
      <div
        role="article"
        aria-label={`${label}, ${time}: ${avalonPlainText(body)}`}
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
        {avalonPageShape(body) === "page" ? (
          // Its figures draw in place, as they do in the chat it came from.
          <AvalonMessagePage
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
      </div>
      {files}
    </div>
  );
}

export function AvalonDayRow(props: { readonly label: string }) {
  return (
    <p
      role="separator"
      className="mx-auto max-w-4xl px-4 pt-4 text-center text-xs font-medium text-muted-foreground"
    >
      {props.label}
    </p>
  );
}

/** The viewer's message before the host has it: sending, waiting for a connection, or refused. */
export function AvalonPendingRow(props: {
  readonly entry: AvalonOutboxEntry;
  readonly connected: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly previewKey: string;
  /** The row above is the viewer's own bubble. */
  readonly continues: boolean;
  /** Puts the body back in the composer and drops the unsent message. */
  readonly onEdit: () => void;
  /** `canUndo` when its words are all it had, so Undo can put them back; else it asked first. */
  readonly onDiscard: (canUndo: boolean) => void;
  /** The message this send answers, quoted over it. */
  readonly replyQuote?: AvalonQuoted | null;
}) {
  const { entry } = props;
  const gt = useGT();
  const m = useMessages();
  const failed = entry.state === "failed";
  const [now, setNow] = useState(() => Date.now());
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard();
  const pending = avalonPendingStatus(entry, props.connected, now, m);
  const status = pending.text;
  const stuck = pending.kind === "stuck";
  const turnsIn = pending.kind === "failed" || stuck ? null : (pending.stuckInMs ?? null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- one repaint when a wait turns into "Not sent yet"
  useEffect(() => {
    if (turnsIn === null) return;
    return scheduleAvalonBounded({ delayMs: turnsIn, maxRuns: 1 }, () => setNow(Date.now()));
  }, [turnsIn]);
  const attachments = entry.attachments ?? [];
  const hasBody = entry.body.trim().length > 0;
  const label = avalonSentences([`You: ${avalonPlainText(avalonMessageSummary(entry))}`, status]);
  const canUndo = hasBody && attachments.length === 0 && (entry.refs ?? []).length === 0;
  // A "Sending…" one is on its way, and one that got no answer may already be posted.
  const unposted =
    (failed || stuck || pending.kind === "waiting") && avalonOutboxRetractable(entry);
  // With no lock between tabs, another may be sending it or write it back: only Copy is safe.
  const editable = unposted && avalonOutbox.exclusive;
  // Edit restores only the words, so one that would lose more keeps Copy instead.
  const canEdit = editable && hasBody && (failed || (canUndo && entry.replyTo === undefined));
  const canCopy = hasBody && (stuck || (unposted && !editable));
  const [asking, setAsking] = useState(false);
  return (
    <div className={cn(ROW, rowSpacing(props.continues), "items-end")}>
      {props.replyQuote == null ? null : <AvalonReplyQuote quote={props.replyQuote} own />}
      {attachments.length === 0 ? null : (
        <div
          role={hasBody ? undefined : "article"}
          aria-label={hasBody ? undefined : label}
          className={cn("max-w-full", !failed && "opacity-70")}
        >
          <AvalonMessageAttachments
            environmentId={props.environmentId}
            orgId={props.orgId}
            attachments={attachments}
            previewKey={props.previewKey}
            clientMessageId={entry.clientMessageId}
            unposted
            own
          />
        </div>
      )}
      {entry.refs === undefined ? null : (
        <AvalonDocRefs refs={entry.refs} environmentId={props.environmentId} orgId={props.orgId} />
      )}
      {hasBody ? (
        <div
          role="article"
          aria-label={label}
          className={cn(BUBBLE, "whitespace-pre-wrap", !failed && "opacity-70")}
        >
          <AvalonFoldText text={entry.body} fold={AVALON_FOLD_MESSAGE}>
            {(shown) => shown}
          </AvalonFoldText>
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
        {canCopy ? (
          <Button size="micro" variant="ghost" onClick={() => copyToClipboard(entry.body)}>
            {m(copied ? AVALON_OUTBOX_STATUS.copied : AVALON_OUTBOX_STATUS.copy)}
          </Button>
        ) : null}
        {stuck ? (
          <Button
            size="micro"
            variant="ghost"
            onClick={() => void avalonOutbox.deliver(props.environmentId)}
          >
            {m(AVALON_RETRY)}
          </Button>
        ) : null}
        {editable ? (
          <>
            {canEdit ? (
              <Button size="micro" variant="ghost" onClick={props.onEdit}>
                {gt`Edit`}
              </Button>
            ) : null}
            <Button
              size="micro"
              variant="ghost-destructive"
              onClick={() => (canUndo ? props.onDiscard(true) : setAsking(true))}
            >
              {gt`Delete`}
            </Button>
            <AvalonConfirm
              ask={
                asking
                  ? {
                      title: m(AVALON_SCREEN_COPY.deleteThisMessage),
                      detail: m(
                        failed ? AVALON_SCREEN_COPY.itWasNeverSent : AVALON_SCREEN_COPY.notSentYet,
                      ),
                      action: gt`Delete`,
                      destructive: true,
                    }
                  : null
              }
              onConfirm={() => props.onDiscard(false)}
              onClose={() => setAsking(false)}
            />
          </>
        ) : null}
      </div>
    </div>
  );
}
