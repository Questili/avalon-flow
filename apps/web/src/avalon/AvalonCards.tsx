import { useAvalonTaskControls } from "@t3tools/client-runtime/avalon/react/avalonTaskControls";
import { AVALON_PLACE_PATH } from "./avalonPlacePaths";
import { AvalonReceiptLine } from "./AvalonReceiptLine";
import { AvalonReviewStatusLine } from "./AvalonReviewStatusLine";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonBodyMarkdown } from "@t3tools/client-runtime/avalon/avalonChatFeed";
import { avalonMessageOutsideMedia } from "@t3tools/client-runtime/avalon/avalonOutsideMedia";
import { msg, useGT, useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_BILLS,
  avalonBillCardButtons,
  type AvalonBillBatchCardView,
} from "@t3tools/client-runtime/avalon/avalonBills";
import {
  AVALON_CARD_RECEIPT_COPY,
  AVALON_MISSING_CARD_TEXT,
  AVALON_OWNER_CHECK_COPY,
  avalonBillBatchReceipt,
  avalonCardView,
  avalonDeferralReceipt,
  avalonMailRuleReceipt,
  avalonMemoryChangesReceipt,
  avalonMoneyInReceipt,
  avalonOwnerCheckReceipt,
  avalonTaskCardWithoutThread,
  type AvalonDigestCardView,
  type AvalonOwnerCheckCardView,
  type AvalonOwnerCheckItemView,
  type AvalonTaskCardView,
  type AvalonTaskTone,
  AVALON_CARD_COPY,
} from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import {
  AVALON_MONEY_IN_COPY,
  avalonMoneyInShown,
  type AvalonMoneyInCheckView,
} from "@t3tools/client-runtime/avalon/avalonMoneyInCheck";
import {
  avalonAddressPieces,
  avalonChoiceCardActions,
  avalonChoiceCardTaps,
  avalonChoiceAccessibilityLabel,
  avalonChoiceAnswered,
  avalonChoiceDecidedLine,
  avalonChoiceInlineView,
  avalonChoiceInlineDirty,
  AVALON_CHOICE_INLINE_COPY,
  avalonChoiceLessonLine,
  avalonChoicePhase,
  avalonChoiceUndoneLine,
  avalonChoiceUndoOffer,
  AVALON_CHOICE_DISMISS_COPY,
  avalonChoiceDismissedLine,
  avalonChoiceClosedLine,
  avalonChoiceDismissible,
  avalonSendEditControls,
  avalonSendEditedLine,
  avalonSendEditHeld,
  avalonSendEditHeldKey,
  avalonSendEditHold,
  avalonSendEditLeaveSaves,
  avalonSendEditOffered,
  avalonSendEditStart,
  avalonSendEditUnsaved,
  avalonSendEditWarned,
  avalonSendCheckPending,
  avalonSendTapOwner,
  avalonSendTicked,
  AVALON_SEND_CHECKED,
  AVALON_SEND_EDIT_COPY,
  AVALON_SEND_CALL_COPY,
  AVALON_SEND_TAP_OWNER_COPY,
  AVALON_CHOICE_DRAFT_COPY,
  AVALON_CHOICE_OPEN_LABEL,
  type AvalonChoiceDraftView,
  type AvalonChoiceOpen,
  type AvalonSendEditBusy,
  type AvalonChoiceCardStatus,
  type AvalonChoiceCardView,
  type AvalonSendEditDraft,
  type AvalonSendEditAck,
  type AvalonSendEditing,
} from "@t3tools/client-runtime/avalon/avalonChoicePresentation";
import {
  clearAvalonAsk,
  fillAvalonAsk,
  avalonAskAnswerAtom,
  avalonAskSend,
} from "@t3tools/client-runtime/avalon/avalonAskAnswer";
import {
  avalonHasAskBlocks,
  avalonAskEnded,
  avalonAskForShown,
  AVALON_ASK_SHARED_COPY,
  avalonAskSharedShown,
  avalonAskWordsOnTap,
  avalonAskWidgetView,
  type AvalonAskButtonView,
  type AvalonAskFilled,
  type AvalonAskView,
} from "@t3tools/client-runtime/avalon/avalonAskBlocks";
import {
  createAvalonCardActions,
  avalonActionFailureNotice,
  avalonCardStatusAfter,
  avalonDeferralActInput,
  avalonDeferralActionRows,
  avalonDeferralCountdown,
  visibleAvalonCardStatus,
  type AvalonCardNotice,
  type AvalonCardStatus,
  type AvalonDeferralActionId,
  type AvalonDeferralCardView,
} from "@t3tools/client-runtime/avalon/avalonDeferralPresentation";
import {
  avalonMemoryUndoFailureText,
  type AvalonMemoryChangeItemView,
  type AvalonMemoryChangesCardView,
} from "@t3tools/client-runtime/avalon/avalonMemoryChangesPresentation";
import {
  AVALON_DOC_FILE_COPY,
  avalonDocCardDraft,
  avalonDocCardLine,
  avalonDocFileFacts,
  avalonDocNewerVersion,
  avalonDocSendUpProblem,
  avalonDocWholeCopy,
  AVALON_DOCS,
  type AvalonDocCardDraftView,
  type AvalonDocCardView,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  createAvalonMailRuleCardActions,
  avalonMailRuleCardView,
  avalonMailRuleListsAfterTurnOn,
  type AvalonMailRuleCardAction,
} from "@t3tools/client-runtime/avalon/avalonMailRules";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AVALON_TASK_STEER_MAX,
  type EnvironmentId,
  type AvalonWidgetId,
  type AvalonChatId,
  type AvalonChatMembersResult,
  type AvalonOrgId,
  type AvalonPersonId,
  AvalonRecordKey,
  type AvalonSendTry,
  type AvalonWidget,
} from "@t3tools/contracts";
import { Link, useNavigate } from "@tanstack/react-router";
import { AvalonMarkdown } from "./AvalonMarkdown";
import { AvalonFoldText } from "./AvalonFold";
import { avalonCardFold } from "@t3tools/client-runtime/avalon/avalonFold";
import { SecretRequestCard } from "../components/chat/SecretRequestCard";
import { avalonDocPreviewFile, openAvalonDoc, useAvalonOpenHere } from "./AvalonFilePreview";
import type { AvalonPlaceSearch } from "./avalonPlaces";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { avalonCardStopOptions } from "@t3tools/client-runtime/avalon/avalonStopDialog";
import { ChevronDownIcon, DownloadIcon, FileTextIcon } from "lucide-react";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../components/ui/menu";
import {
  Fragment,
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { useAssetUrlRefresh, useAssetUrls } from "../assets/assetUrls";
import { AttachmentImage } from "../components/media/AttachmentImage";
import { environmentCatalog } from "../connection/catalog";
import {
  AvalonAskButtons,
  AvalonAskFor,
  AvalonAskInputs,
  AvalonAskShows,
  AvalonAskWordsBox,
  useAvalonAskViewer,
} from "./AvalonAskBlocks";
import { useAvalonOwnerLevelKnown } from "./useAvalonOwnerLevel";
import { useAvalonBillCardKeep } from "./useAvalonBills";
import { useNowMinuteMs } from "./useAvalonClock";
import { cn, randomUUID } from "../lib/utils";
import { useAtomCommand } from "../state/use-atom-command";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Textarea } from "../components/ui/textarea";
import { PullRequestGlyph } from "../components/pullRequest/pullRequestIcons";
import { AvalonChart } from "./AvalonChart";
import { AvalonCountryCard } from "./AvalonCountryCard";
import { AvalonHostTroubleCard } from "./AvalonHostTroubleCard";
import { Breakable } from "./AvalonBreakable";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { AvalonStatementPasswordCard, AvalonStatementReviewCard } from "./AvalonStatementCards";
import { AvalonUiBlock } from "./AvalonUiBlock";
import { AvalonVisual } from "./AvalonVisual";
import { avalonClient } from "./avalonClient";
import { avalonKeepFocus } from "./avalonFocus";
import { avalonHostConnected, useAvalonHostAt } from "./useAvalonHost";
import { AVALON_WEB_ONLY } from "./avalonWebOnly";
import { toastManager } from "../components/ui/toast";
import { useAvalonModelName } from "./useAvalonModelName";

const CANT_ACT_TEXT = AVALON_DEVICE_COPY.cantAct("browser", "answer");

// A settled card's buttons go; focus stays on the card, whose name says what became of it.
const keepCardFocus = avalonKeepFocus();

export function CardFrame(props: {
  readonly eyebrow?: string;
  readonly borderless?: boolean;
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      ref={keepCardFocus}
      tabIndex={-1}
      aria-label={props.label}
      className={cn(
        "flex w-full flex-col gap-3 rounded-xl bg-card px-4 py-3.5 text-sm",
        !props.borderless && "border border-border",
      )}
    >
      {props.eyebrow === undefined ? null : (
        <p className="text-xs font-medium text-muted-foreground">{props.eyebrow}</p>
      )}
      {props.children}
    </section>
  );
}

const NOTICE_CLASSES: Record<AvalonCardNotice["kind"], string> = {
  sent: "text-muted-foreground",
  stale: "text-warning-foreground",
  error: "text-destructive-foreground",
};

function CardNotice(props: { readonly notice: AvalonCardNotice | null | undefined }) {
  const { notice } = props;
  if (notice == null) return null;
  return (
    <p
      role={notice.kind === "sent" ? "status" : "alert"}
      className={cn("text-xs font-medium", NOTICE_CLASSES[notice.kind])}
    >
      {notice.text}
    </p>
  );
}

/** Posts a card tap through the guarded widget command. */
function useWidgetPost(environmentId: EnvironmentId) {
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  return async (input: Parameters<typeof post>[0]["input"]) => {
    const result = await post({ environmentId, input });
    return AsyncResult.isFailure(result)
      ? { ok: false as const, cause: squashAtomCommandFailure(result) }
      : { ok: true as const };
  };
}

/**
 * The card for a message's widget, drawn from the shared presentation. Never renders HTML of
 * its own: a visual's page stays in a sealed frame (`AvalonVisual`).
 */
export const AvalonCard = memo(function AvalonCard(props: {
  readonly widget: AvalonWidget | undefined;
  readonly onUiReply?: ((text: string) => void) | undefined;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly heldFor: string | null;
  /** The viewer may only read this chat: a draft's card offers no Send to. */
  readonly readOnly?: boolean;
  /** After a tap here: a card read in place gets no newer card on this chat's stream. */
  readonly onTapped?: () => void;
  /** The card sits in a direct chat, where a question for the reader alone needn't say so. */
  readonly direct?: boolean | undefined;
}) {
  const catalog = useAtomValue(environmentCatalog.catalogValueAtom);
  const ownerLevel = useAvalonOwnerLevelKnown(props.environmentId);
  const askViewer = useAvalonAskViewer(props.environmentId, props.viewerPersonId);
  const modelName = useAvalonModelName(props.environmentId);
  const m = useMessages();
  const view = avalonCardView(
    props.widget,
    props.environmentId,
    (environmentId) => !catalog.isReady || catalog.entries.has(environmentId),
    props.heldFor,
    ownerLevel,
    modelName,
    props.viewerPersonId,
    m,
  );
  switch (view.kind) {
    case "task":
      return (
        <AvalonTaskCard
          environmentId={props.environmentId}
          readOnly={props.readOnly === true}
          task={AVALON_WEB_ONLY ? avalonTaskCardWithoutThread(view.task) : view.task}
        />
      );
    case "deferral":
      return <AvalonDeferralCard deferral={view.deferral} environmentId={props.environmentId} />;
    case "choice":
      return (
        <AvalonChoiceCard
          choice={view.choice}
          closedAt={props.widget?.closedAt ?? props.widget?.updatedAt ?? null}
          ask={
            avalonHasAskBlocks(props.widget) ? avalonAskWidgetView(props.widget, askViewer) : null
          }
          environmentId={props.environmentId}
          viewerPersonId={props.viewerPersonId}
          ownerLevel={ownerLevel}
          onTapped={props.onTapped}
          direct={props.direct}
          chatId={props.widget?.chatId ?? null}
        />
      );
    case "country":
      return <AvalonCountryCard country={view.country} environmentId={props.environmentId} />;
    case "ui":
      return (
        <AvalonUiBlock
          environmentId={props.environmentId}
          input={{
            orgId: view.widget.orgId,
            chatId: view.widget.chatId,
            messageId: view.widget.messageId,
            figureId: view.ref.figureId,
          }}
          figure={view.ref}
          onReply={props.onUiReply}
        />
      );
    case "chart":
      return (
        <CardFrame>
          <AvalonChart view={view.chart} />
        </CardFrame>
      );
    case "visual":
      return (
        <section
          ref={keepCardFocus}
          tabIndex={-1}
          aria-label={view.visual.title}
          className="w-full text-sm"
        >
          <AvalonVisual
            environmentId={props.environmentId}
            orgId={view.orgId}
            visual={view.visual}
          />
        </section>
      );
    case "digest":
      return <AvalonDigestCard digest={view.digest} />;
    case "memory_changes":
      return <AvalonMemoryChangesCard changes={view.changes} environmentId={props.environmentId} />;
    case "doc":
      return (
        <AvalonDocCard
          doc={view.doc}
          environmentId={props.environmentId}
          orgId={props.orgId}
          ownerLevel={ownerLevel !== false}
          readOnly={props.readOnly === true}
        />
      );
    case "statement_review":
      return <AvalonStatementReviewCard review={view.review} environmentId={props.environmentId} />;
    case "statement_password":
      return (
        <AvalonStatementPasswordCard password={view.password} environmentId={props.environmentId} />
      );
    case "secret_request":
      // T3's own card, as in a coding thread: the value goes to T3's store, never to this chat.
      return (
        <SecretRequestCard
          environmentId={props.environmentId}
          item={view.item}
          visibility="local"
        />
      );
    case "bill_batch":
      return (
        <AvalonBillBatchCard
          bills={view.bills}
          environmentId={props.environmentId}
          ownerLevel={ownerLevel !== false}
        />
      );
    case "money_in_check":
      return <AvalonMoneyInCheckCard check={view.check} />;
    case "host_trouble":
      return <AvalonHostTroubleCard widget={view.widget} environmentId={props.environmentId} />;
    case "mail_rule":
      return (
        <AvalonMailRuleCard
          widget={view.widget}
          environmentId={props.environmentId}
          viewerPersonId={props.viewerPersonId}
          readOnly={props.readOnly === true}
        />
      );
    case "owner_check":
      return (
        <AvalonOwnerCheckCard ownerCheck={view.ownerCheck} environmentId={props.environmentId} />
      );
    case "missing":
      return (
        <CardFrame>
          <p className="text-muted-foreground">{AVALON_MISSING_CARD_TEXT}</p>
        </CardFrame>
      );
    case "unknown":
      return (
        <CardFrame>
          <p>{view.text}</p>
        </CardFrame>
      );
  }
});

export const TONE_CLASSES: Record<AvalonTaskTone, string> = {
  active: "text-foreground",
  attention: "text-warning-foreground",
  done: "text-success-foreground",
  muted: "text-muted-foreground",
};

function AvalonTaskControls({
  environmentId,
  widgetId,
}: {
  readonly environmentId: EnvironmentId;
  readonly widgetId: AvalonWidgetId;
}) {
  const c = useAvalonTaskControls(
    avalonClient,
    appAtomRegistry,
    environmentId,
    widgetId,
    useMessages(),
  );
  if (!c.canCancel && !c.canSteer) return null;
  return (
    <>
      {c.mode === "steer" ? (
        <Input
          size="sm"
          aria-label={c.hint}
          placeholder={c.hint}
          value={c.draft}
          maxLength={AVALON_TASK_STEER_MAX}
          disabled={c.busy}
          onChange={(event) => c.setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void c.submit();
            }
            if (event.key === "Escape" && !c.busy) c.choose(null);
          }}
        />
      ) : c.mode === "cancel" ? (
        <p className="text-xs text-foreground">{c.question}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {c.mode === null ? (
          <>
            {c.canSteer ? (
              <Button size="xs" variant="outline" onClick={() => c.choose("steer")}>
                {c.steer}
              </Button>
            ) : null}
            {c.canCancel ? (
              <Button size="xs" variant="ghost" onClick={() => c.choose("cancel")}>
                {c.cancel}
              </Button>
            ) : null}
          </>
        ) : (
          <>
            <Button size="xs" variant="outline" disabled={c.busy} onClick={() => c.choose(null)}>
              {c.back}
            </Button>
            <Button
              size="xs"
              variant={c.mode === "cancel" ? "destructive" : "default"}
              disabled={c.busy || !c.enabled}
              aria-busy={c.busy}
              onClick={() => void c.submit()}
            >
              {c.mode === "cancel" ? c.confirm : c.send}
            </Button>
          </>
        )}
      </div>
      {c.notice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {c.notice}
        </p>
      ) : null}
    </>
  );
}

type TaskCardProps = {
  readonly environmentId: EnvironmentId;
  readonly task: AvalonTaskCardView;
  readonly readOnly: boolean;
};

export function AvalonTaskDetails({ task, environmentId, readOnly }: TaskCardProps) {
  return (
    <>
      {task.workKey === null ? null : (
        <div className="flex">
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to={AVALON_PLACE_PATH.tasks}
                params={{ environmentId, orgId: task.orgId }}
                search={{ task: task.workKey }}
              />
            }
          >
            {task.workKey}
          </Button>
        </div>
      )}
      {task.progress === null ? null : (
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{task.progress}</p>
      )}
      {readOnly || task.controlId === null ? null : (
        <AvalonTaskControls
          key={task.controlId}
          environmentId={environmentId}
          widgetId={task.controlId}
        />
      )}
    </>
  );
}

function AvalonTaskCard(props: TaskCardProps) {
  const { task } = props;
  return (
    <CardFrame eyebrow="Task" label={task.accessibilityLabel}>
      <p className="font-medium text-foreground">{task.title}</p>
      <p className={cn("text-xs font-medium", TONE_CLASSES[task.tone])}>{task.statusLabel}</p>
      <AvalonTaskDetails {...props} />
      {task.lines.map((line) => (
        <p
          key={line.role}
          className={`line-clamp-4 text-muted-foreground ${line.role === "detail" ? "text-xs" : "text-2xs"}`}
        >
          {line.text}
        </p>
      ))}
      {task.unknownEnvironment ? (
        <p className="text-xs text-muted-foreground">
          {AVALON_DEVICE_COPY.unknownEnvironment("browser")}
        </p>
      ) : null}
      {task.open === null && task.pullRequests.length === 0 && task.model === null ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {task.open === null ? null : (
            <Button
              size="xs"
              variant="outline"
              render={
                <Link
                  to="/$environmentId/$threadId"
                  params={{
                    environmentId: task.open.environmentId,
                    threadId: task.open.threadId,
                  }}
                />
              }
            >
              Open thread
            </Button>
          )}
          {task.pullRequests.map((pr) => (
            <Button
              key={pr.url}
              size="xs"
              variant="outline"
              render={<a href={pr.url} target="_blank" rel="noreferrer noopener" />}
            >
              <PullRequestGlyph.pullRequest />
              {pr.label}
            </Button>
          ))}
          {task.model === null ? null : (
            <span className="truncate text-xs text-muted-foreground">{task.model}</span>
          )}
        </div>
      )}
    </CardFrame>
  );
}

/** The doc as this reader may read it, for its latest version; null when it can't be read. */
async function readAvalonDocLatest(environmentId: EnvironmentId, doc: AvalonDocCardView) {
  try {
    const exit = await Effect.runPromiseExit(
      AtomRegistry.getResult(
        appAtomRegistry,
        avalonClient.doc({
          environmentId,
          input: { orgId: doc.orgId, key: AvalonRecordKey.make(doc.key) },
        }),
        { suspendOnWaiting: true },
      ).pipe(Effect.timeout("10 seconds")),
    );
    return Exit.isSuccess(exit) ? exit.value : null;
  } catch {
    return null;
  }
}

/** A doc an agent wrote or changed: what it is, what changed, and the way to read either. */
function AvalonDocCard(props: {
  readonly doc: AvalonDocCardView;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
  readonly ownerLevel: boolean;
  readonly readOnly: boolean;
}) {
  const { doc } = props;
  const gt = useGT();
  const m = useMessages();
  const here = useAvalonOpenHere();
  const draft = avalonDocCardDraft(doc, props.ownerLevel, props.readOnly);
  const navigate = useNavigate();
  const sendUp = useAtomCommand(avalonClient.docSendUp, { reportFailure: false });
  const readVersion = useAtomCommand(avalonClient.docVersion, { reportFailure: false });
  const [sending, setSending] = useState(false);
  const [copying, setCopying] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const copy = (text: string) => {
    void navigator.clipboard.writeText(text).then(
      () => toastManager.add({ type: "success", title: AVALON_DOCS.textCopied }),
      () => undefined,
    );
  };
  // A long draft's card holds its opening: Copy text takes the whole of that version. The
  // clipboard gets a pending item within the press, as Safari copies only inside one.
  const copyDraft = (shown: AvalonDocCardDraftView) => {
    if (shown.long === undefined) return copy(shown.copyText);
    if (copying) return;
    setCopying(true);
    setProblem(null);
    let failed: string = AVALON_DOCS.copyFailed;
    const text = readVersion({
      environmentId: props.environmentId,
      input: {
        orgId: doc.orgId,
        key: AvalonRecordKey.make(doc.key),
        version: shown.long.version,
        card: doc.widgetId,
      },
    }).then((result) => {
      const got = avalonDocWholeCopy(result);
      if ("problem" in got) {
        failed = got.problem;
        return Promise.reject(new Error(got.problem));
      }
      return got.text;
    });
    const written =
      typeof ClipboardItem === "undefined"
        ? text.then((whole) => navigator.clipboard.writeText(whole))
        : navigator.clipboard.write([
            new ClipboardItem({
              "text/plain": text.then((whole) => new Blob([whole], { type: "text/plain" })),
            }),
          ]);
    void written
      .then(
        () => toastManager.add({ type: "success", title: AVALON_DOCS.textCopied }),
        () => setProblem(failed),
      )
      .finally(() => setCopying(false));
  };
  const send = async () => {
    if (sending) return;
    if (!avalonHostConnected(props.environmentId)) return setProblem(AVALON_DOCS.sendOffline);
    setSending(true);
    setProblem(null);
    const result = await sendUp({
      environmentId: props.environmentId,
      input: { orgId: doc.orgId, chatId: doc.chatId, widgetId: doc.widgetId },
    });
    setSending(false);
    setProblem(avalonDocSendUpProblem(result));
  };
  const nowMs = useNowMinuteMs();
  const host = useAvalonHostAt(props.environmentId);
  const agents =
    host._tag === "host" && host.probe._tag === "ready"
      ? (host.probe.orgs.orgs.find((org) => org.orgId === props.orgId)?.agents ?? [])
      : [];
  const line = avalonDocCardLine(
    doc,
    new Map(agents.map((agent) => [agent.agentId, agent.displayName])),
    new Date(nowMs),
  );
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const file = doc.file;
  const isPdf = file?.mimeType === "application/pdf";
  const eyebrow =
    file !== null
      ? isPdf
        ? gt({ context: "eyebrow on a generated PDF card" })`PDF`
        : gt({ context: "eyebrow on a generated file card" })`File`
      : draft === null
        ? gt({ context: "eyebrow on a document card" })`Doc`
        : AVALON_DOCS.draft;
  const fileFacts = file === null ? null : avalonDocFileFacts(file, doc.version, m);
  const mintFileUrl = useAssetUrlRefresh(
    props.environmentId,
    file === null
      ? null
      : {
          _tag: "attachment",
          attachmentId: file.attachmentId,
          fileName: file.name,
          mimeType: file.mimeType,
        },
  );
  // The link is made on the tap and only handed to the browser to save; it is never shown.
  const download = async () => {
    if (file === null) return;
    setProblem(null);
    const url = await mintFileUrl().catch(() => null);
    if (url === null) return setProblem(m(AVALON_DOC_FILE_COPY.downloadFailed));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name;
    anchor.rel = "noreferrer";
    anchor.click();
  };
  const [newer, setNewer] = useState<ReturnType<typeof avalonDocNewerVersion>>(null);
  const openPinnedFile = () => {
    if (file === null) return;
    here.file(avalonDocPreviewFile(props.environmentId, file));
    // The card's own version opens as it is; a newer one is only offered beside it.
    void readAvalonDocLatest(props.environmentId, doc).then((read) =>
      setNewer(read === null ? null : avalonDocNewerVersion(doc, read)),
    );
  };
  const openLatest = () => {
    if (newer?.file != null) here.file(avalonDocPreviewFile(props.environmentId, newer.file));
    else
      void navigate({
        to: "/avalon/$environmentId/$orgId/files",
        params: { environmentId: props.environmentId, orgId: props.orgId },
        search: { doc: doc.key },
      });
  };
  return (
    <CardFrame eyebrow={eyebrow} label={`${eyebrow}: ${doc.title}. ${line.text}`}>
      {file !== null ? (
        <button
          type="button"
          onClick={openPinnedFile}
          className="flex flex-col gap-1 rounded-md text-start outline-none ring-ring hover:opacity-85 focus-visible:ring-2 focus-visible:ring-inset"
        >
          <span className="font-medium text-foreground">{doc.title}</span>
          <span className="text-xs text-muted-foreground">{line.text}</span>
          {fileFacts === null ? null : (
            <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
              <span>{fileFacts.facts}</span>
              <span className="rounded-full border border-border/60 bg-muted/40 px-1.5 py-px font-medium text-foreground/80">
                {fileFacts.badge}
              </span>
            </span>
          )}
        </button>
      ) : (
        <>
          <p className="font-medium text-foreground">{doc.title}</p>
          <p className="text-xs text-muted-foreground">{line.text}</p>
        </>
      )}
      {draft?.noAccount == null ? null : (
        <p className="text-xs text-muted-foreground">{draft.noAccount}</p>
      )}
      {draft?.long === undefined ? null : (
        <p className="text-xs text-muted-foreground">{draft.long.line}</p>
      )}
      {draft?.sent == null ? null : <p className="text-xs text-foreground">{draft.sent}</p>}
      {newer === null ? null : (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/40 px-2.5 py-1.5 text-xs text-muted-foreground"
        >
          <span>{m(AVALON_DOC_FILE_COPY.newer)}</span>
          <Button size="xs" variant="outline" onClick={openLatest}>
            {m(AVALON_DOC_FILE_COPY.openLatest)}
          </Button>
        </div>
      )}
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {draft === null ? null : (
          <Button size="xs" variant="outline" disabled={copying} onClick={() => copyDraft(draft)}>
            {copying ? AVALON_DOCS.copying : AVALON_DOCS.copyText}
          </Button>
        )}
        {draft?.sendTo == null ? null : (
          <Button size="xs" variant="outline" disabled={sending} onClick={() => void send()}>
            {sending ? AVALON_DOCS.sending : draft.sendTo}
          </Button>
        )}
        {file !== null ? (
          <>
            <Button size="xs" variant="outline" onClick={openPinnedFile}>
              {isPdf
                ? gt({ context: "verb, opens a PDF file" })`Open PDF`
                : gt({ context: "verb, opens a file" })`Open file`}
            </Button>
            <Button
              size="xs"
              variant="ghost"
              render={
                <Link
                  to="/avalon/$environmentId/$orgId/files"
                  params={params}
                  search={{ doc: doc.key, v: doc.version, card: doc.widgetId }}
                />
              }
            >
              {gt({ context: "opens a document's details and version history" })`Details`}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void download()}>
              <DownloadIcon aria-hidden />
              {m(AVALON_DOC_FILE_COPY.download)}
            </Button>
          </>
        ) : (
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/avalon/$environmentId/$orgId/files"
                params={params}
                search={
                  draft?.long === undefined
                    ? { doc: doc.key }
                    : { doc: doc.key, v: draft.long.version, card: doc.widgetId }
                }
                onClick={(event) => {
                  // A made file (an invoice's PDF) opens over the chat; a draft's words open in Files.
                  if (draft !== null || event.metaKey || event.ctrlKey || event.shiftKey) return;
                  event.preventDefault();
                  void openAvalonDoc(
                    props,
                    AvalonRecordKey.make(doc.key),
                    () =>
                      void navigate({
                        to: "/avalon/$environmentId/$orgId/files",
                        params,
                        search: { doc: doc.key },
                      }),
                  );
                }}
              />
            }
          >
            Open
          </Button>
        )}
        {doc.previousVersion === null || file !== null ? null : (
          <Button
            size="xs"
            variant="ghost"
            render={
              <Link
                to="/avalon/$environmentId/$orgId/files"
                params={params}
                search={{ doc: doc.key, changes: doc.version, from: doc.previousVersion }}
              />
            }
          >
            {AVALON_DOCS.changes}
          </Button>
        )}
      </div>
    </CardFrame>
  );
}

/**
 * Bills added in chat: the host's sentence, its totals by currency and the bills that need the
 * person by name; Keep keeps exactly the clean set the card shows, and Review opens the batch.
 */
function AvalonBillBatchCard(props: {
  readonly bills: AvalonBillBatchCardView;
  readonly environmentId: EnvironmentId;
  readonly ownerLevel: boolean;
}) {
  const { bills } = props;
  const m = useMessages();
  const keep = useAvalonBillCardKeep(props.environmentId, bills);
  const buttons = avalonBillCardButtons(bills, {
    ownerLevel: props.ownerLevel,
    canKeep: keep.allowed,
  });
  const body = (
    <CardFrame label={`${AVALON_BILLS.added}: ${bills.text}`}>
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-xs font-medium text-muted-foreground">{AVALON_BILLS.added}</p>
        {bills.progress === null ? null : (
          <p className="text-xs text-muted-foreground tabular-nums">{bills.progress}</p>
        )}
      </div>
      <p className="text-foreground">{bills.text}</p>
      {bills.totals.map((line) => (
        <p key={line} className="text-foreground tabular-nums">
          {line}
        </p>
      ))}
      {bills.needs.length === 0 && bills.needsMore === null ? null : (
        <ul className="flex flex-col gap-0.5 text-muted-foreground">
          {bills.needs.map((line) => (
            <li key={line}>{line}</li>
          ))}
          {bills.needsMore === null ? null : <li>{bills.needsMore}</li>}
        </ul>
      )}
      {buttons.keep === null && !buttons.review ? null : (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-2">
            {buttons.keep === null ? null : (
              <Button
                disabled={keep.busy || keep.stale}
                aria-busy={keep.busy}
                onClick={() => void keep.keep()}
              >
                {buttons.keep}
              </Button>
            )}
            {buttons.review ? (
              <Button
                variant="outline"
                render={
                  <Link
                    to="/avalon/$environmentId/$orgId/money"
                    params={{ environmentId: props.environmentId, orgId: bills.orgId }}
                    search={{ bills: bills.batchId }}
                  />
                }
              >
                {AVALON_BILLS.review}
              </Button>
            ) : null}
          </div>
          {buttons.keep === null || keep.problem === null ? null : (
            <p role="alert" className="text-xs text-destructive-foreground">
              {keep.problem}
            </p>
          )}
        </div>
      )}
    </CardFrame>
  );
  const receipt = avalonBillBatchReceipt(bills, m);
  return receipt === null ? (
    body
  ) : (
    <AvalonReceiptLine {...receipt} accessibilityLabel={`${AVALON_BILLS.added}: ${bills.text}`}>
      {body}
    </AvalonReceiptLine>
  );
}

function AvalonDigestCard(props: { readonly digest: AvalonDigestCardView }) {
  const { digest } = props;
  return (
    <CardFrame eyebrow={digest.eyebrow} label={digest.accessibilityLabel}>
      <p className="font-medium text-foreground">{digest.title}</p>
      <ul className="flex flex-col gap-1.5">
        {digest.rows.map((row) => (
          <li key={row.key} className="flex flex-col gap-0.5">
            {row.heading === null ? null : (
              <p className="pt-1 text-xs font-medium text-muted-foreground">{row.heading}</p>
            )}
            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-foreground">{row.text}</p>
              {row.link === null ? null : (
                <Button
                  size="xs"
                  variant="ghost"
                  aria-label={row.link.label}
                  render={<a href={row.link.url} target="_blank" rel="noreferrer noopener" />}
                >
                  {row.link.chipLabel}
                </Button>
              )}
            </div>
            {row.note === null ? null : <p className="text-xs text-muted-foreground">{row.note}</p>}
          </li>
        ))}
      </ul>
      {digest.more === null ? null : <p className="text-xs text-muted-foreground">{digest.more}</p>}
    </CardFrame>
  );
}

/** A check of money in against the bank: read-only, so a newer check only quiets it. */
function AvalonMoneyInCheckCard(props: { readonly check: AvalonMoneyInCheckView }) {
  const { check } = props;
  const m = useMessages();
  const [open, setOpen] = useState(false);
  const shown = avalonMoneyInShown(check, open);
  const tone = check.superseded ? "text-muted-foreground" : "text-foreground";
  const body = (
    <CardFrame label={check.accessibilityLabel}>
      {check.superseded ? (
        <p className="text-xs font-medium text-muted-foreground">
          {AVALON_MONEY_IN_COPY.superseded}
        </p>
      ) : null}
      <p className={cn("font-medium", tone)}>{check.title}</p>
      {check.changes === null ? null : <p className="text-muted-foreground">{check.changes}</p>}
      {shown.rows.length === 0 ? null : (
        <ul className="flex flex-col gap-1.5">
          {shown.rows.map((row) => (
            <li key={row.key} className="flex flex-col gap-0.5">
              {row.heading === null ? null : (
                <p className="pt-1 text-xs font-medium text-muted-foreground">{row.heading}</p>
              )}
              <p className={cn("break-words", tone)}>{row.text}</p>
            </li>
          ))}
        </ul>
      )}
      {shown.toggle === null ? null : (
        <div>
          <Button size="xs" variant="ghost" onClick={() => setOpen(!open)}>
            {shown.toggle}
          </Button>
        </div>
      )}
    </CardFrame>
  );
  const receipt = avalonMoneyInReceipt(check, m);
  return receipt === null ? (
    body
  ) : (
    <AvalonReceiptLine {...receipt} accessibilityLabel={check.accessibilityLabel}>
      {body}
    </AvalonReceiptLine>
  );
}

// The feed and dock can both show this card. They must never show different mail drafts.
const reviewState = Atom.family((key: string) =>
  Atom.make<{
    editing: AvalonSendEditing | null;
    busy: AvalonSendEditBusy;
    ack: AvalonSendEditAck | null;
    lesson: string | null;
    why: string | null;
    feedback: string;
    sentRevision: number | null;
  }>({
    editing: avalonSendEditHeld(key),
    busy: null,
    ack: null,
    lesson: null,
    why: null,
    feedback: "",
    sentRevision: null,
  }),
);

type AvalonMembersRead = AsyncResult.AsyncResult<AvalonChatMembersResult, unknown> | null;
const noMembersAtom: Atom.Atom<AvalonMembersRead> = Atom.make<AvalonMembersRead>(null);

function AvalonChoiceCard(props: {
  readonly choice: AvalonChoiceCardView;
  readonly closedAt: string | null;
  /** The card as an ask; its blocks are drawn when this build knows them, and never for a mail. */
  readonly ask: AvalonAskView | null;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  /** Whether the viewer is owner-level, for a settled card's Undo; undefined until known. */
  readonly ownerLevel: boolean | undefined;
  readonly onTapped?: (() => void) | undefined;
  /** In a direct chat, a card for the reader alone doesn't say whom it is for. */
  readonly direct?: boolean | undefined;
  readonly chatId: AvalonChatId | null;
}) {
  const gt = useGT();
  const { choice, environmentId } = props;
  // A Stop on a card follows the one stopping rule: the group's answer says whether to offer it.
  const membersAtom: Atom.Atom<AvalonMembersRead> =
    props.chatId !== null &&
    props.direct !== true &&
    choice.options.some((option) => option.stopsAgent)
      ? avalonClient.chatMembers({ environmentId, input: { chatId: props.chatId } })
      : noMembersAtom;
  const members = useAtomValue(membersAtom);
  const stopOptions = avalonCardStopOptions(
    choice.options,
    members === null ? undefined : Option.getOrNull(AsyncResult.value(members))?.canStopAgents,
  );
  const blocks = props.ask?.kind === "blocks" && choice.send === null ? props.ask : null;
  const m = useMessages();
  const heldKey = avalonSendEditHeldKey(environmentId, props.viewerPersonId, choice.widgetId);
  const { filled } = useAtomValue(avalonAskAnswerAtom(heldKey));
  const fill = (id: string, value: string) => fillAvalonAsk(appAtomRegistry, heldKey, id, value);
  // Files stay with the row that shows their names, so none is sent unseen.
  const [attached, setAttached] = useState<AvalonAskFilled>({});
  const wordsOnTap = blocks === null ? null : avalonAskWordsOnTap(blocks);
  const [wordsOpen, setWordsOpen] = useState(
    () => wordsOnTap !== null && (filled[wordsOnTap.input.id] ?? "").trim() !== "",
  );
  const [uploading, setUploading] = useState<ReadonlySet<string>>(new Set());
  const nowMs = useNowMinuteMs();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useAtomCommand(avalonClient.widgetAction, { reportFailure: false });
  const [taps] = useState(avalonChoiceCardTaps);
  const [pending, setPending] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [switchProblem, setSwitchProblem] = useState<string | null>(null);
  const setSendFrom = useAtomCommand(avalonClient.connectionSetSendFrom, { reportFailure: false });
  const canEdit = useAtomValue(avalonClient.connectionSendEdited.permissionAtom(environmentId));
  const sendEdited = useAtomCommand(avalonClient.connectionSendEdited, { reportFailure: false });
  const saveEdited = useAtomCommand(avalonClient.connectionSaveEdited, { reportFailure: false });
  const atom = reviewState(heldKey);
  const { editing, busy: editBusy, ack, lesson, why, sentRevision } = useAtomValue(atom);
  const updateReview = (changes: Partial<Atom.Type<typeof atom>>) =>
    appAtomRegistry.set(atom, { ...appAtomRegistry.get(atom), ...changes });
  const setEditing = (next: AvalonSendEditing | null) => updateReview({ editing: next });
  const setWhy = (text: string | null) => updateReview({ why: text });
  const saveInstructions = useAtomCommand(avalonClient.instructionsAppendLine, {
    reportFailure: false,
  });
  const inline = avalonChoiceInlineView(choice);
  const decline = inline.actions.decline;
  const saveLesson = async (reason: string) => {
    const failed = m(AVALON_CHOICE_INLINE_COPY.lessonFailed);
    const chat = appAtomRegistry.get(
      avalonClient.chat({ environmentId, input: { chatId: choice.chatId } }),
    );
    const author = Option.getOrNull(AsyncResult.value(chat))?.value.messages.find(
      (message) => message.messageId === choice.messageId,
    )?.author;
    if (
      author?._tag !== "agent" ||
      !appAtomRegistry.get(avalonClient.instructionsAppendLine.permissionAtom(environmentId))
    )
      return updateReview({ lesson: failed });
    const input = { orgId: choice.orgId, agentId: author.agentId };
    const note = avalonChoiceLessonLine(reason);
    if (note === null) return updateReview({ lesson: failed });
    updateReview({ lesson: m(AVALON_CHOICE_INLINE_COPY.lessonSaving) });
    const result = await saveInstructions({
      environmentId,
      input: { ...input, line: note },
    });
    updateReview({
      lesson:
        AsyncResult.isSuccess(result) && result.value.body.split("\n").includes(note)
          ? m(AVALON_CHOICE_INLINE_COPY.lessonSaved)
          : failed,
    });
  };
  const [lastStatus, setLastStatus] = useState<AvalonChoiceCardStatus>(null);
  // The try the person ticked they checked the sent mail for; the press reads it when it posts.
  // It counts only while the card's warning names that try (`avalonSendTicked`).
  const [ticked, setTicked] = useState<AvalonSendTry | null>(null);
  const status = visibleAvalonCardStatus(lastStatus, choice.revision);
  const phase = avalonChoicePhase(choice, nowMs);
  const sentOption =
    status?.holding === true
      ? choice.options.find((option) => option.id === lastStatus?.optionId)
      : undefined;

  const sentLabel =
    sentRevision === choice.revision
      ? (inline.actions.confirm?.label ?? null)
      : (sentOption?.label ??
        (status?.holding === true
          ? (blocks?.buttons.find((button) => button.id === lastStatus?.optionId)?.label ?? null)
          : null));
  const answered = avalonChoiceAnswered(choice, props.viewerPersonId, sentLabel);
  const cardFold = avalonCardFold(answered === null && phase === "open");
  const sendTapOwner = avalonSendTapOwner(choice, props.viewerPersonId);
  const editable =
    sendTapOwner === null &&
    answered === null &&
    pending === null &&
    avalonSendEditOffered(choice, phase, canAct && canEdit);
  const shownEdit = editable
    ? (editing ?? avalonSendEditHeld(heldKey) ?? avalonSendEditStart(choice, ack))
    : null;
  const dirty = avalonChoiceInlineDirty(inline.content.editable, shownEdit?.draft ?? null);
  const undone = avalonChoiceUndoneLine(choice, props.viewerPersonId, new Date(nowMs));

  // The tick answers the press on screen: the editor's for the words typed, else the card's.
  const warnedView = avalonSendEditWarned(choice, shownEdit, new Date(nowMs));
  const checked = avalonSendTicked(warnedView, ticked) !== null;
  const controls =
    shownEdit === null
      ? null
      : avalonSendEditControls(
          shownEdit,
          choice,
          editBusy,
          editable,
          avalonSendCheckPending(warnedView, ticked),
        );
  const busy = switching || pending !== null || editBusy !== null;
  const choose = (id: string) => {
    if (busy) return;
    if (id === decline?.id && choice.send !== null && why === null) return setWhy("");
    if (id === inline.actions.confirm?.id && dirty) return void sendEdit();
    void press(id);
  };

  const { tick, press, pickFrom, sendEdit, saveEdit, discardEdit, dismiss, undo } =
    avalonChoiceCardActions({
      choice,
      environmentId,
      newId: randomUUID,
      taps,
      heldKey,
      state: { pending, switching, editing: shownEdit, editBusy, editable, ticked, nowMs },
      commands: {
        post,
        setSendFrom,
        saveEdited,
        sendEdited: async (args) => {
          const result = await sendEdited(args);
          if (AsyncResult.isSuccess(result)) {
            updateReview({ sentRevision: choice.revision });
            props.onTapped?.();
          }
          return result;
        },
      },
      set: {
        pending: setPending,
        lastStatus: (next) => {
          setLastStatus(next);
          if (next?.behind) props.onTapped?.();
          if (!next?.holding) return;
          if (next.optionId === decline?.id && why?.trim()) void saveLesson(why.trim());
          if (choice.send !== null) {
            avalonSendEditHold(heldKey, null);
            updateReview({ why: null, editing: null, feedback: "" });
          }
          props.onTapped?.();
        },
        switching: setSwitching,
        switchProblem: setSwitchProblem,
        editBusy: (value) => updateReview({ busy: value }),
        editing: setEditing,
        ack: (value) => updateReview({ ack: value }),
        ticked: setTicked,
      },
    });
  const leave = useEffectEvent(() => {
    if (appAtomRegistry.get(atom).busy !== null) return;
    if (avalonSendEditLeaveSaves(shownEdit, editBusy, editable)) void saveEdit(true);
    else if (shownEdit !== null && avalonSendEditUnsaved(shownEdit))
      avalonSendEditHold(heldKey, shownEdit);
  });
  const editorOpen = editing !== null && editable;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unsaved words are kept when the tab is hidden or the chat is left.
  useEffect(() => {
    if (!editorOpen) return;
    const hidden = () => {
      if (document.visibilityState === "hidden") leave();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      leave();
    };
  }, [editorOpen]);
  const edited = avalonSendEditedLine(choice, props.viewerPersonId);
  const decided = avalonChoiceDecidedLine(choice, props.viewerPersonId);
  /** An ask's submit sends what its fields hold; its other buttons are the card's options. */
  const tapAsk = async (
    view: Extract<AvalonAskView, { kind: "blocks" }>,
    button: AvalonAskButtonView,
  ) => {
    if (button.does !== "submit") {
      await press(button.id);
      return;
    }
    if (pending !== null) return;
    const revision = choice.revision;
    const send = avalonAskSend(
      appAtomRegistry,
      heldKey,
      { ...filled, ...attached },
      {
        newId: randomUUID,
        post: async (input) => {
          const result = await post({ environmentId, input });
          return AsyncResult.isFailure(result)
            ? { ok: false, cause: squashAtomCommandFailure(result) }
            : { ok: true };
        },
      },
    );
    const { widgetId } = choice;
    const outcome = await send({ widgetId, revision, view, button }, button.id, () => {
      setPending(button.id);
      setLastStatus(null);
    });
    if (outcome.status === "ignored") return;
    setPending(null);
    if (outcome.status !== "failed") clearAvalonAsk(appAtomRegistry, heldKey);
    setLastStatus(
      outcome.status === "failed"
        ? {
            revision,
            optionId: button.id,
            notice: outcome.notice,
            holding: false,
            ...(outcome.behind === true ? { behind: true } : {}),
          }
        : { revision, optionId: button.id, notice: null, holding: true },
    );
    props.onTapped?.();
  };
  const dismissible =
    sendTapOwner === null &&
    canAct &&
    avalonChoiceDismissible(choice, phase, props.viewerPersonId, blocks?.buttons);
  const dismissed = avalonChoiceDismissedLine(choice, props.viewerPersonId);
  // An open ask's status sits under its buttons; a settled one's after what became of it.
  const openAsk = blocks !== null && answered === null && phase !== "expired" && canAct;
  const undoOffer = avalonChoiceUndoOffer(
    choice,
    { ownerLevel: props.ownerLevel, canAct },
    { pending, status },
  );

  const undoButton =
    dismissed?.undo && canAct ? (
      <Button
        variant="ghost-muted"
        size="xs"
        aria-label={AVALON_CHOICE_DISMISS_COPY.undoName}
        aria-busy={pending !== null}
        disabled={pending !== null}
        onClick={() => void dismiss(true)}
      >
        {AVALON_CHOICE_DISMISS_COPY.undo}
      </Button>
    ) : undoOffer === null ? null : (
      <Button
        variant="ghost-muted"
        size="xs"
        aria-label={undoOffer.label}
        title={undoOffer.line}
        aria-busy={undoOffer.busy}
        disabled={undoOffer.disabled}
        onClick={() => void undo()}
      >
        {undoOffer.label}
      </Button>
    );

  const ended =
    blocks !== null && phase !== "dismissed" && (answered !== null || phase === "expired")
      ? avalonAskEnded(
          blocks,
          props.viewerPersonId,
          {
            answer:
              choice.answer !== null
                ? { label: choice.answer.label, personId: choice.answer.personId }
                : sentLabel !== null && props.viewerPersonId !== null
                  ? { label: sentLabel, personId: props.viewerPersonId }
                  : null,
            outcome:
              choice.outcome === null
                ? null
                : { text: choice.outcome.text, refused: choice.outcome.refused },
            closedLine: avalonChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs)),
          },
          m,
        )
      : null;
  const question = blocks?.question ?? choice.question;
  const openForViewer =
    phase === "open" &&
    answered === null &&
    canAct &&
    sendTapOwner === null &&
    status?.behind !== true;
  const declining = why !== null && decline !== null;
  const prompt = m(AVALON_CHOICE_INLINE_COPY.why);
  const submit = () => {
    if (declining) choose(decline.id);
  };
  return (
    <AvalonReviewStatusLine
      choice={choice}
      viewerPersonId={props.viewerPersonId}
      now={new Date(nowMs)}
      question={question}
      outcome={undone ?? ended?.outcome ?? null}
      undo={undoButton}
      lesson={lesson}
      notice={phase === "open" ? null : <CardNotice notice={undoOffer?.notice ?? status?.notice} />}
    >
      <CardFrame
        borderless
        label={avalonChoiceAccessibilityLabel(choice, answered?.text ?? null, edited)}
      >
        <div className="contents">
          {blocks === null ||
          !avalonAskForShown(
            blocks.addressedTo,
            props.viewerPersonId,
            props.direct === true,
          ) ? null : (
            <AvalonAskFor
              addressedTo={blocks.addressedTo}
              environmentId={environmentId}
              orgId={choice.orgId}
              viewerPersonId={props.viewerPersonId}
            />
          )}
          {choice.askedBy === null ? null : (
            <p className="text-xs text-muted-foreground">{choice.askedBy}</p>
          )}
          <p className="font-medium text-foreground">{question}</p>
          {blocks !== null ? (
            <AvalonAskShows show={blocks.show} environmentId={environmentId} fold={cardFold} />
          ) : choice.send !== null ? (
            <AvalonSendDetail
              send={choice.send}
              edited={edited}
              editor={
                shownEdit === null ? null : (
                  <AvalonSendEditor
                    draft={shownEdit.draft}
                    busy={busy}
                    problem={shownEdit.problem}
                    onChange={(draft) => setEditing({ ...shownEdit, draft })}
                  />
                )
              }
              pickFrom={
                sendTapOwner === null &&
                phase === "open" &&
                canAct &&
                answered === null &&
                choice.send.fromChoices.length > 1
                  ? { busy, problem: switchProblem, pick: (id) => void pickFrom(id) }
                  : null
              }
            />
          ) : choice.draft !== null ? (
            <AvalonChoiceDraft draft={choice.draft} environmentId={environmentId} choice={choice} />
          ) : choice.detail === null ? null : (
            <AvalonFoldText text={choice.detail} fold={cardFold}>
              {(shown) => (
                <p className="whitespace-pre-line text-xs text-muted-foreground">{shown}</p>
              )}
            </AvalonFoldText>
          )}
          {choice.image === null ? null : (
            <AvalonChoiceImage environmentId={environmentId} image={choice.image} />
          )}
          {choice.spaceDraft === null || !openForViewer ? null : (
            <Button
              size="xs"
              variant="outline"
              className="self-start"
              render={
                <Link
                  to="/avalon/$environmentId/$orgId/engine/$space/draft"
                  params={{ environmentId, orgId: choice.orgId, space: choice.spaceDraft }}
                />
              }
            >
              {gt`Look at it first`}
            </Button>
          )}
        </div>
        {sendTapOwner !== null ||
        warnedView.send?.mayHaveGone == null ||
        answered !== null ||
        phase !== "open" ? null : (
          <AvalonSendMayHaveGone
            line={warnedView.send.mayHaveGone.line}
            checked={checked}
            disabled={!canAct || pending !== null || editBusy !== null}
            onChange={tick}
          />
        )}
        {ended !== null || answered !== null || phase !== "open" ? (
          <>
            {phase === "open" ? <CardNotice notice={status?.notice} /> : null}
            <p className="whitespace-pre-wrap text-xs font-medium wrap-anywhere text-muted-foreground">
              {ended?.outcome ??
                answered?.text ??
                dismissed?.text ??
                (phase === "expired"
                  ? avalonChoiceClosedLine(choice, props.viewerPersonId, new Date(nowMs))
                  : null)}
            </p>
            {choice.outcome?.open == null ? null : (
              <AvalonChoiceOpenLink
                open={choice.outcome.open}
                environmentId={environmentId}
                orgId={choice.orgId}
              />
            )}
            {phase === "open" || props.closedAt === null ? null : (
              <time className="text-xs text-muted-foreground" dateTime={props.closedAt}>
                {new Date(props.closedAt).toLocaleString()}
              </time>
            )}
          </>
        ) : sendTapOwner !== null ? (
          <AvalonSendTapOwnerLine
            personId={sendTapOwner}
            environmentId={environmentId}
            orgId={choice.orgId}
          />
        ) : !canAct ? (
          <p className="text-xs text-muted-foreground">{CANT_ACT_TEXT}</p>
        ) : blocks !== null ? (
          <>
            <CardNotice notice={status?.notice} />
            {status?.behind === true ? null : (
              <>
                <AvalonAskInputs
                  ask={wordsOnTap === null ? blocks.ask : []}
                  filled={filled}
                  disabled={pending !== null || !blocks.mayTap}
                  environmentId={environmentId}
                  onFill={fill}
                  onAttach={(id, attachmentId) =>
                    setAttached((current) => {
                      const next = { ...current };
                      if (attachmentId === undefined) delete next[id];
                      else next[id] = attachmentId;
                      return next;
                    })
                  }
                  onUploading={(id, busy) =>
                    setUploading((current) => {
                      const next = new Set(current);
                      if (busy) next.add(id);
                      else next.delete(id);
                      return next;
                    })
                  }
                />
                <AvalonAskButtons
                  buttons={blocks.buttons}
                  pending={pending}
                  disabled={uploading.size > 0}
                  opens={
                    wordsOnTap === null ? null : { buttonId: wordsOnTap.button.id, open: wordsOpen }
                  }
                  onTap={(button) =>
                    button.id === wordsOnTap?.button.id
                      ? setWordsOpen((open) => !open)
                      : void tapAsk(blocks, button)
                  }
                  dismiss={
                    dismissible ? (
                      <Button
                        variant="ghost-muted"
                        size="xs"
                        aria-label={AVALON_CHOICE_DISMISS_COPY.dismissName}
                        disabled={pending !== null}
                        onClick={() => void dismiss()}
                      >
                        {AVALON_CHOICE_DISMISS_COPY.dismiss}
                      </Button>
                    ) : null
                  }
                >
                  {wordsOnTap === null || !wordsOpen ? null : (
                    <AvalonAskWordsBox
                      label={wordsOnTap.input.label}
                      value={filled[wordsOnTap.input.id] ?? ""}
                      sending={pending === wordsOnTap.button.id}
                      onChange={(value) => fill(wordsOnTap.input.id, value)}
                      onCancel={() => setWordsOpen(false)}
                      onSend={() => void tapAsk(blocks, wordsOnTap.button)}
                    />
                  )}
                </AvalonAskButtons>
              </>
            )}
            {blocks.status === null ? null : (
              <p className="text-xs text-muted-foreground">{blocks.status}</p>
            )}
            {status?.behind === true ||
            !avalonAskSharedShown(props.direct, blocks.mayTap) ? null : (
              <p className="text-xs text-muted-foreground">{m(AVALON_ASK_SHARED_COPY)}</p>
            )}
          </>
        ) : (
          <>
            <CardNotice notice={status?.notice} />
            {status?.behind ? null : (
              <div className="flex flex-wrap items-center gap-2">
                {stopOptions.map((option) => {
                  const confirm = option.id === inline.actions.confirm?.id;
                  const negative = choice.send !== null && option.id === decline?.id;
                  if (declining && negative) return null;
                  return (
                    <Button
                      key={option.id}
                      variant={confirm ? "default" : "outline"}
                      size="sm-multiline"
                      title={option.action ?? undefined}
                      aria-busy={pending === option.id || (confirm && editBusy === "sending")}
                      disabled={
                        busy ||
                        declining ||
                        (confirm && dirty
                          ? controls?.send.disabled
                          : avalonSendCheckPending(choice, ticked, option.id))
                      }
                      onClick={() => choose(option.id)}
                    >
                      {confirm && dirty ? m(AVALON_CHOICE_INLINE_COPY.sendEdits) : option.label}
                    </Button>
                  );
                })}
                {dirty && controls !== null && !declining ? (
                  <>
                    <Button
                      variant="ghost-muted"
                      size="xs"
                      disabled={busy || controls.save.disabled}
                      onClick={() => void saveEdit(true)}
                    >
                      {controls.save.label}
                    </Button>
                    <Button
                      variant="ghost-muted"
                      size="xs"
                      disabled={busy}
                      onClick={() => void discardEdit()}
                    >
                      {controls.discard.label}
                    </Button>
                  </>
                ) : null}
                {dismissible ? (
                  <Button
                    variant="ghost-muted"
                    size="xs"
                    aria-label={AVALON_CHOICE_DISMISS_COPY.dismissName}
                    disabled={busy}
                    onClick={() => void dismiss()}
                  >
                    {AVALON_CHOICE_DISMISS_COPY.dismiss}
                  </Button>
                ) : null}
              </div>
            )}
          </>
        )}
        {openForViewer && declining ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">{prompt}</span>
            <div className="min-w-24 flex-1">
              <Input
                aria-label={prompt}
                size="sm"
                value={why ?? ""}
                disabled={busy}
                maxLength={240}
                placeholder={m(AVALON_CHOICE_INLINE_COPY.whyHint)}
                onChange={(event) => setWhy(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submit();
                  }
                  if (event.key === "Escape") setWhy(null);
                }}
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              aria-busy={pending === decline.id}
              disabled={busy}
              onClick={submit}
            >
              {decline.label}
            </Button>
            <Button
              variant="ghost-muted"
              size="xs"
              disabled={busy}
              onClick={() => setWhy(null)}
            >{gt`Back`}</Button>
          </div>
        ) : null}
        {decided === null ? null : <p className="text-xs text-muted-foreground">{decided}</p>}
        {props.ask?.told == null ? null : (
          <p className="text-xs text-muted-foreground">{props.ask.told}</p>
        )}
        {blocks?.status == null || openAsk ? null : (
          <p className="text-xs text-muted-foreground">{blocks.status}</p>
        )}
        {undone === null && undoOffer === null ? null : (
          <p className="text-xs text-muted-foreground">{undone ?? undoOffer?.line}</p>
        )}
      </CardFrame>
    </AvalonReviewStatusLine>
  );
}

/** Plain line shown to an owner reading a teammate's open email-approval card in a shared chat. */
function AvalonSendTapOwnerLine(props: {
  readonly personId: AvalonPersonId;
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
}) {
  const m = useMessages();
  const people = useAtomValue(
    avalonClient.people({ environmentId: props.environmentId, input: { orgId: props.orgId } }),
  );
  const name = Option.getOrNull(AsyncResult.value(people))?.people.find(
    (person) => person.personId === props.personId,
  )?.displayName;
  return (
    <p role="status" className="text-xs font-medium text-muted-foreground">
      {m(
        name !== undefined
          ? AVALON_SEND_TAP_OWNER_COPY.onlyPerson(name)
          : AVALON_SEND_TAP_OWNER_COPY.onlyMailboxOwner,
      )}
    </p>
  );
}

function AvalonSendEditor(props: {
  readonly draft: AvalonSendEditDraft;
  readonly busy: boolean;
  readonly problem: string | null;
  readonly onChange: (draft: AvalonSendEditDraft) => void;
}) {
  const { draft, busy } = props;
  const id = useId();
  return (
    <>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-1 rounded-lg border border-border px-2 focus-within:border-ring">
        {(["to", "cc", "subject", "body"] as const).map((key) => (
          <Fragment key={key}>
            <div className={key === "body" ? "flex self-start pt-1 sm:pt-1.25" : "flex"}>
              <Label htmlFor={`${id}-${key}`}>{AVALON_SEND_EDIT_COPY[key]}</Label>
            </div>
            <div className="min-w-0 rounded-md focus-within:bg-muted">
              {key === "body" ? (
                <Textarea
                  unstyled
                  id={`${id}-body`}
                  aria-label={AVALON_SEND_EDIT_COPY.bodyName}
                  rows={3}
                  size="sm"
                  value={draft.body}
                  disabled={busy}
                  onChange={(event) => props.onChange({ ...draft, body: event.target.value })}
                />
              ) : (
                <Input
                  unstyled
                  id={`${id}-${key}`}
                  size="sm"
                  autoComplete="off"
                  title={key === "subject" ? undefined : AVALON_SEND_EDIT_COPY.addresses}
                  value={draft[key]}
                  disabled={busy}
                  onChange={(event) => props.onChange({ ...draft, [key]: event.target.value })}
                />
              )}
            </div>
          </Fragment>
        ))}
      </div>
      {props.problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {props.problem}
        </p>
      )}
    </>
  );
}

/** An earlier try at this mail may have gone: the closed card's warning, and the tick Confirm needs. */
function AvalonSendMayHaveGone(props: {
  readonly line: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <p role="status" className="text-xs font-medium text-destructive-foreground">
        {props.line}
      </p>
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          checked={props.checked}
          disabled={props.disabled}
          onCheckedChange={(next) => props.onChange(next)}
        />
        <label htmlFor={id} className="cursor-pointer text-xs text-foreground">
          {AVALON_SEND_CHECKED}
        </label>
      </div>
    </div>
  );
}

/** The From chip replaces the address only while it can be switched. */
function AvalonSendLines(props: {
  readonly lines: NonNullable<AvalonChoiceCardView["send"]>["lines"];
  readonly fromAction?: ReactNode;
}) {
  if (props.lines.length === 0) return null;
  const picked = (label: string) => label === "From" && props.fromAction != null;
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-lg border border-border px-3.5 py-3 text-xs">
      {props.lines.map((line) => (
        <div key={line.label} className="contents">
          <dt className={cn("text-muted-foreground", picked(line.label) && "max-sm:col-span-2")}>
            {line.label}
          </dt>
          <dd
            className={cn(
              "flex min-w-0 flex-wrap items-center gap-x-2",
              picked(line.label) && "max-sm:col-span-2",
            )}
          >
            {picked(line.label) ? (
              props.fromAction
            ) : (
              <span className="min-w-0 break-words text-foreground">
                <AddressPieces value={line.value} />
              </span>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type AvalonSendCallView = NonNullable<NonNullable<AvalonChoiceCardView["send"]>["call"]>;
type AvalonSendArgView = NonNullable<AvalonSendCallView["args"]>[number];

/**
 * Where a call runs and the tool's own name, which always shows; then what the service says it
 * does. The claim is its own element, isolated, inside quotation marks the card draws.
 */
function AvalonSendCallHead(props: { readonly call: AvalonSendCallView }) {
  const { call } = props;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      {call.askedBy === null ? null : (
        <p className="min-w-0 wrap-break-word text-muted-foreground">{call.askedBy}</p>
      )}
      <p className="min-w-0 wrap-anywhere text-muted-foreground">
        {call.service} ·{" "}
        <code className="rounded-sm bg-muted px-1 py-0.5 font-mono text-foreground">
          <bdi>{call.tool}</bdi>
        </code>
      </p>
      {call.says === null ? null : (
        <p className="min-w-0 wrap-anywhere text-muted-foreground">
          {call.says.label} “<bdi data-avalon-claim>{call.says.claim}</bdi>”
        </p>
      )}
    </div>
  );
}

/**
 * A call's arguments, one labelled line each, under how many there are; a long value shows two
 * lines until pressed. A long label wraps within its share of the width, and a long list scrolls
 * here with "More below" on its edge while there is more, so the values and the card's buttons
 * stay in view.
 */
function AvalonSendArgs(props: { readonly call: AvalonSendCallView }) {
  const m = useMessages();
  const [scroll, setScroll] = useState({ overflows: false, more: false });
  const measure = (list: HTMLElement | null) => {
    if (list === null) return;
    const overflows = list.clientHeight < list.scrollHeight - 1;
    const more = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
    if (overflows !== scroll.overflows || more !== scroll.more) setScroll({ overflows, more });
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-xs text-muted-foreground">{props.call.count}</p>
      <div className="min-w-0">
        <dl
          ref={measure}
          tabIndex={0}
          aria-label={m(AVALON_SEND_ARGS_LABEL)}
          onScroll={(event) => measure(event.currentTarget)}
          className="grid max-h-80 grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-3 gap-y-1 overflow-y-auto rounded-md bg-muted/40 px-3 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          {(props.call.args ?? []).map((arg) => (
            <div key={arg.key} className="contents">
              <dt className="min-w-0 wrap-anywhere text-muted-foreground">
                <bdi>{arg.label}</bdi>
                {arg.inside === null ? null : <span className="block">{arg.inside}</span>}
              </dt>
              <dd className="min-w-0">
                {arg.long ? (
                  <AvalonSendArgValue parts={arg.parts} />
                ) : (
                  <span className="wrap-anywhere text-foreground">
                    <AvalonShownParts parts={arg.parts} />
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      {/* Its room stays when a scrolled list reaches its end, so Confirm below never moves. */}
      {scroll.overflows ? (
        <p
          aria-hidden={!scroll.more}
          className={cn(
            "flex items-center justify-center gap-1 text-xs text-muted-foreground",
            !scroll.more && "invisible",
          )}
        >
          {m(AVALON_SEND_CALL_COPY.moreBelow)}
          <ChevronDownIcon aria-hidden className="size-3" />
        </p>
      ) : null}
    </div>
  );
}

const AVALON_SEND_ARGS_LABEL = msg({
  context: "what a connected tool is given to run with",
})`Details`;

/** A value as it goes, isolated from the text around it, each invisible character in it named. */
function AvalonShownParts(props: { readonly parts: AvalonSendArgView["parts"] }) {
  return (
    <bdi>
      {props.parts.map((part, index) =>
        part.mark ? (
          <span
            // oxlint-disable-next-line react/no-array-index-key -- parts are positional and never reorder
            key={index}
            data-avalon-mark
            className="mx-px rounded-sm bg-warning/15 px-0.5 font-mono text-warning-foreground"
          >
            ⟨{part.text}⟩
          </span>
        ) : (
          // oxlint-disable-next-line react/no-array-index-key -- parts are positional and never reorder
          <Fragment key={index}>{part.text}</Fragment>
        ),
      )}
    </bdi>
  );
}

function AvalonSendArgValue(props: { readonly parts: AvalonSendArgView["parts"] }) {
  const [whole, setWhole] = useState(false);
  return (
    <button
      type="button"
      aria-expanded={whole}
      onClick={() => setWhole((current) => !current)}
      className={cn(
        "min-w-0 max-w-full rounded-sm text-start wrap-anywhere text-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        whole ? "whitespace-pre-wrap" : "line-clamp-2",
      )}
    >
      <AvalonShownParts parts={props.parts} />
    </button>
  );
}

/** The mail's words as they go, with the earlier message quoted below them. */
function AvalonSendMessage(props: {
  readonly label: string;
  readonly body: string | null;
  readonly quoted: string | null;
}) {
  return (
    <div
      tabIndex={0}
      aria-label={props.label}
      className="max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 px-3.5 py-3 text-sm text-foreground"
    >
      {props.body}
      {props.quoted === null ? null : (
        <span className={cn("block text-muted-foreground", props.body !== null && "mt-3")}>
          {props.quoted}
        </span>
      )}
    </div>
  );
}

/** Exactly what a send card sends: who, the subject, the whole body and each file. */
/** An address line that may wrap after "@" or a dot (`avalonAddressPieces`), never mid-word. */
function AddressPieces(props: { readonly value: string }) {
  let at = 0;
  return avalonAddressPieces(props.value).map((piece) => {
    const start = at;
    at += piece.length;
    return (
      <Fragment key={start}>
        {start === 0 ? null : <wbr />}
        {piece}
      </Fragment>
    );
  });
}

function AvalonSendDetail(props: {
  readonly send: NonNullable<AvalonChoiceCardView["send"]>;
  /** "Edited by you" while the words shown are a person's saved edit. */
  readonly edited: string | null;
  readonly editor: ReactNode;
  /** Set while the owner may still switch From. */
  readonly pickFrom: {
    readonly busy: boolean;
    readonly problem: string | null;
    readonly pick: (id: string) => void;
  } | null;
}) {
  const { send, pickFrom } = props;
  const current = send.fromChoices.find((one) => one.current)?.id ?? "";
  const accounts = [...new Set(send.fromChoices.map((one) => one.account))];
  return (
    <div className="flex flex-col gap-2">
      {props.editor !== null && send.from.length > 0 ? null : send.call === null ? (
        <p className="text-xs text-muted-foreground">{send.heading}</p>
      ) : (
        <AvalonSendCallHead call={send.call} />
      )}
      {send.thread === null ? null : (
        <div className="flex flex-col gap-0.5 rounded-md border border-border px-3 py-2 text-xs">
          <p className="font-medium text-foreground">{send.thread.subject}</p>
          <p className="text-muted-foreground">
            Replying to {send.thread.replyingTo}
            {send.thread.date === null ? "" : `, ${send.thread.date}`}
          </p>
          {send.thread.lines === "" ? null : (
            <p className="line-clamp-2 text-foreground">{send.thread.lines}</p>
          )}
        </div>
      )}
      <AvalonSendLines
        lines={props.editor === null ? send.lines : send.from}
        fromAction={
          pickFrom === null ? null : (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    size="sm-multiline"
                    variant="outline"
                    className="min-w-0 shrink text-start"
                    title="Change"
                    aria-busy={pickFrom.busy}
                    disabled={pickFrom.busy}
                  />
                }
              >
                <span className="min-w-0 wrap-anywhere">
                  {pickFrom.busy ? "Changing…" : send.from[0]?.value}
                </span>{" "}
                <ChevronDownIcon />
              </MenuTrigger>
              <MenuPopup align="end" side="bottom">
                <MenuRadioGroup
                  value={current}
                  onValueChange={(value) => pickFrom.pick(String(value))}
                >
                  {accounts.map((account) => (
                    <MenuGroup key={account}>
                      {accounts.length > 1 ? <MenuGroupLabel>{account}</MenuGroupLabel> : null}
                      {send.fromChoices
                        .filter((one) => one.account === account)
                        .map((one) => (
                          <MenuRadioItem key={one.id} value={one.id} closeOnClick>
                            {one.label}
                          </MenuRadioItem>
                        ))}
                    </MenuGroup>
                  ))}
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          )
        }
      />
      {pickFrom?.problem == null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {pickFrom.problem}
        </p>
      )}
      {props.editor ??
        (send.call?.args == null ? (
          <AvalonSendMessage label="Message" body={send.body} quoted={send.quoted} />
        ) : send.call.args.length === 0 ? null : (
          <AvalonSendArgs call={send.call} />
        ))}
      {props.editor !== null && send.quoted !== null ? (
        <AvalonSendMessage
          label={AVALON_SEND_EDIT_COPY.quotedLabel}
          body={null}
          quoted={send.quoted}
        />
      ) : null}
      {props.edited === null ? null : (
        <p className="text-xs text-muted-foreground">{props.edited}</p>
      )}
      {send.attachments.length === 0 ? null : (
        <ul className="flex flex-col gap-1">
          {send.attachments.map((file) => (
            <li key={file.name} className="flex items-start gap-2 text-xs">
              <FileTextIcon
                aria-hidden
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">
                <span className="break-words text-foreground">{file.name}</span>
                {file.detail === "" ? null : (
                  <span className="block text-muted-foreground">{file.detail}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {send.noBank === null ? null : (
        <p className="text-xs text-warning-foreground">{send.noBank}</p>
      )}
      {send.outcome === null ? null : (
        <p
          role="status"
          className={cn(
            "text-xs font-medium",
            send.outcome.tone === "error"
              ? "text-destructive-foreground"
              : send.outcome.tone === "ok"
                ? "text-success-foreground"
                : "text-muted-foreground",
          )}
        >
          {send.outcome.text}
        </p>
      )}
      {send.answer === null ? null : (
        <p
          className={cn(
            "text-xs",
            send.answer.warn ? "text-warning-foreground" : "text-muted-foreground",
          )}
        >
          {send.answer.text}
        </p>
      )}
    </div>
  );
}

/**
 * The card's picture, such as a logo to confirm, at a bounded size on a mid grey that a white
 * logo and a black one both stand out on. Its bytes load from the viewer's signed asset URL.
 */
/** Opens what a tap made where it lives: a list in Money, Clients or its own page. */
function AvalonChoiceOpenLink(props: {
  readonly open: AvalonChoiceOpen;
  readonly environmentId: EnvironmentId;
  readonly orgId: string;
}) {
  const { open } = props;
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  const search: AvalonPlaceSearch =
    open.subscriptions === true ? { subscriptions: true } : { list: open.list };
  return (
    <Button
      size="xs"
      variant="outline"
      render={
        open.place === "money" ? (
          <Link to="/avalon/$environmentId/$orgId/money" params={params} search={search} />
        ) : open.place === "clients" ? (
          <Link to="/avalon/$environmentId/$orgId/clients" params={params} search={search} />
        ) : open.subscriptions === true ? (
          <Link to="/avalon/$environmentId/$orgId/money" params={params} search={search} />
        ) : (
          <Link
            to="/avalon/$environmentId/$orgId/list/$list"
            params={{ ...params, list: open.list }}
          />
        )
      }
    >
      {AVALON_CHOICE_OPEN_LABEL}
    </Button>
  );
}

/** A teammate's sent-up draft, rendered as a doc is; a long one opens under Show all. */
function AvalonChoiceDraft(props: {
  readonly draft: AvalonChoiceDraftView;
  readonly environmentId: EnvironmentId;
  readonly choice: AvalonChoiceCardView;
}) {
  const { draft } = props;
  const [open, setOpen] = useState(false);
  const line = (text: string | null) =>
    text === null ? null : (
      <p className="whitespace-pre-line text-xs text-muted-foreground">{text}</p>
    );
  return (
    <>
      {line(draft.before)}
      <div className="rounded-md border border-border px-3 py-2 text-sm">
        <AvalonMarkdown
          text={avalonBodyMarkdown(draft.folds && !open ? draft.preview : draft.markdown)}
          cwd={undefined}
          environmentId={props.environmentId}
          outsideMedia={avalonMessageOutsideMedia(props.choice)}
        />
        {draft.folds ? (
          <Button size="xs" variant="ghost" onClick={() => setOpen(!open)}>
            {open ? AVALON_CHOICE_DRAFT_COPY.showLess : AVALON_CHOICE_DRAFT_COPY.showAll}
          </Button>
        ) : null}
      </div>
      {line(draft.after)}
      {draft.open === null ? null : (
        <div>
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/avalon/$environmentId/$orgId/files"
                params={{ environmentId: props.environmentId, orgId: props.choice.orgId }}
                search={{ doc: draft.open.key, v: draft.open.version }}
              />
            }
          >
            {AVALON_CHOICE_OPEN_LABEL}
          </Button>
        </div>
      )}
    </>
  );
}

function AvalonChoiceImage(props: {
  readonly environmentId: EnvironmentId;
  readonly image: NonNullable<AvalonChoiceCardView["image"]>;
}) {
  const { image } = props;
  const name = `image.${image.mimeType.split("/")[1]?.replace("svg+xml", "svg") ?? "png"}`;
  const [src] = useAssetUrls(props.environmentId, [
    {
      _tag: "attachment",
      attachmentId: image.attachmentId,
      fileName: name,
      mimeType: image.mimeType,
    },
  ]);
  const [failed, setFailed] = useState(false);
  return (
    <div className="flex h-28 items-center justify-center overflow-hidden rounded-md border border-border/80 bg-image-ground p-3">
      {failed ? (
        <p className="rounded bg-background/90 px-2 py-1 text-xs text-muted-foreground">
          {AVALON_CARD_COPY.pictureFailed}
        </p>
      ) : src == null ? null : (
        <AttachmentImage
          name={name}
          mimeType={image.mimeType}
          src={src}
          alt={AVALON_CARD_COPY.choicePicture}
          decoding="async"
          onError={() => setFailed(true)}
          className="max-h-full max-w-full object-contain"
        />
      )}
    </div>
  );
}

function AvalonDeferralCard(props: {
  readonly deferral: AvalonDeferralCardView;
  readonly environmentId: EnvironmentId;
}) {
  const { deferral, environmentId } = props;
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useWidgetPost(environmentId);
  const actions =
    useRef<
      ReturnType<typeof createAvalonCardActions<AvalonDeferralCardView, AvalonDeferralActionId>>
    >(null);
  const [pending, setPending] = useState<AvalonDeferralActionId | null>(null);
  const [lastStatus, setLastStatus] = useState<AvalonCardStatus | null>(null);
  const status = visibleAvalonCardStatus(lastStatus, deferral.revision);
  const actionRows = avalonDeferralActionRows(deferral.actions);

  const press = async (actionId: AvalonDeferralActionId) => {
    if (pending !== null) return;
    if (actions.current === null)
      actions.current = createAvalonCardActions({
        toInput: avalonDeferralActInput,
        failureNotice: avalonActionFailureNotice,
        newId: randomUUID,
        post,
      });
    const revision = deferral.revision;
    const outcome = await actions.current(deferral, actionId, () => {
      setPending(actionId);
      setLastStatus(null);
    });
    if (outcome.status === "ignored") return;
    setPending(null);
    setLastStatus(avalonCardStatusAfter(outcome, actionId, revision, deferral.agent));
  };

  // A settled card shrinks to one receipt line, keeping Start again on stopped ones.
  const receipt = avalonDeferralReceipt(deferral);
  if (receipt !== null) {
    const hasDetails = deferral.summary !== undefined && deferral.lines.length > 0;
    return (
      <AvalonReceiptLine
        {...receipt}
        accessibilityLabel={deferral.accessibilityLabel}
        notice={<CardNotice notice={status?.notice} />}
        action={
          deferral.actions.length === 0 || !canAct
            ? null
            : deferral.actions.map((action) => (
                <Button
                  key={action.id}
                  variant="outline"
                  size="xs"
                  aria-label={action.accessibilityLabel}
                  aria-busy={pending === action.id}
                  disabled={status?.holding === true || pending !== null}
                  onClick={() => void press(action.id)}
                >
                  {action.label}
                </Button>
              ))
        }
      >
        {hasDetails ? (
          <div className="flex flex-col gap-0.5 pl-3 text-xs text-muted-foreground">
            {deferral.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        ) : null}
      </AvalonReceiptLine>
    );
  }

  return (
    <CardFrame eyebrow={deferral.eyebrow} label={deferral.accessibilityLabel}>
      <p className="font-medium text-foreground">{deferral.title}</p>
      {deferral.lines.map((line) => (
        <p key={line} className="text-xs text-muted-foreground">
          {line}
        </p>
      ))}
      {deferral.countdown === null ? null : (
        <AvalonCountdownLine targetMs={deferral.countdown.to} kind={deferral.countdown.kind} />
      )}
      <CardNotice notice={status?.notice} />
      {deferral.actions.length === 0 ? null : !canAct ? (
        <p className="text-xs text-muted-foreground">{CANT_ACT_TEXT}</p>
      ) : (
        <div className="grid grid-cols-2 gap-1.5 pt-1 sm:flex sm:flex-wrap">
          {actionRows.grid.map((action) => (
            <Button
              key={action.id}
              // A due reminder's Done is its one main action, as Confirm is a send card's.
              variant={action.id === "done" ? "default" : "outline"}
              size="sm"
              aria-label={action.accessibilityLabel}
              aria-busy={pending === action.id}
              disabled={status?.holding === true || pending !== null}
              onClick={() => void press(action.id)}
            >
              {action.label}
            </Button>
          ))}
          {actionRows.quiet.map((action) => (
            <div key={action.id} className="col-span-2 flex justify-center sm:contents">
              <Button
                variant="ghost"
                size="sm"
                aria-label={action.accessibilityLabel}
                aria-busy={pending === action.id}
                disabled={status?.holding === true || pending !== null}
                onClick={() => void press(action.id)}
              >
                {action.label}
              </Button>
            </div>
          ))}
        </div>
      )}
    </CardFrame>
  );
}

/** A lead's proposed mail rule: exactly what Turn on would store, and the tap that stores it. */
function AvalonMailRuleCard(props: {
  readonly widget: AvalonWidget;
  readonly environmentId: EnvironmentId;
  readonly viewerPersonId: AvalonPersonId | null;
  readonly readOnly: boolean;
}) {
  const { environmentId } = props;
  const m = useMessages();
  const nowMs = useNowMinuteMs();
  const canAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useWidgetPost(environmentId);
  const actions = useRef<ReturnType<typeof createAvalonMailRuleCardActions>>(null);
  const [pending, setPending] = useState<AvalonMailRuleCardAction | null>(null);
  const [lastStatus, setLastStatus] = useState<AvalonCardStatus | null>(null);
  const card = avalonMailRuleCardView(props.widget, {
    nowMs,
    readOnly: props.readOnly,
    viewerPersonId: props.viewerPersonId,
  });
  if (card === null) return null;
  const status = visibleAvalonCardStatus(lastStatus, card.revision);

  const press = async (actionId: AvalonMailRuleCardAction) => {
    if (pending !== null) return;
    if (actions.current === null)
      actions.current = createAvalonMailRuleCardActions({
        post,
        newId: randomUUID,
        onTurnedOn: () => {
          for (const input of avalonMailRuleListsAfterTurnOn(card))
            appAtomRegistry.refresh(avalonClient.mailRules({ environmentId, input }));
        },
      });
    const next = await actions.current(card, actionId, () => {
      setPending(actionId);
      setLastStatus(null);
    });
    if (next === null) return;
    setPending(null);
    setLastStatus(next);
  };

  const body = (
    <CardFrame eyebrow={card.eyebrow} label={card.accessibilityLabel}>
      <p className="font-medium text-foreground">
        <Breakable text={card.title} />
      </p>
      <dl className="flex flex-col gap-0.5 text-xs">
        {card.facts.map((fact) => (
          <div key={fact.label} className="flex flex-wrap gap-x-1.5">
            <dt className="text-muted-foreground">{fact.label}</dt>
            <dd className="text-foreground">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-col gap-0.5">
        <p className="text-xs text-muted-foreground">{card.whatLabel}</p>
        <p className="whitespace-pre-wrap break-words text-foreground">{card.what}</p>
      </div>
      <p className="text-xs text-muted-foreground">{card.status}</p>
      <CardNotice notice={status?.notice} />
      {card.actions.length === 0 ? null : !canAct ? (
        <p className="text-xs text-muted-foreground">{CANT_ACT_TEXT}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {card.actions.map((action, index) => (
            <Button
              key={action.id}
              variant={index === 0 ? "default" : "outline"}
              size="sm"
              aria-busy={pending === action.id}
              disabled={status?.holding === true || pending !== null}
              onClick={() => void press(action.id)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </CardFrame>
  );
  const receipt = avalonMailRuleReceipt(props.widget, card.title, nowMs, m);
  return receipt === null ? (
    body
  ) : (
    <AvalonReceiptLine
      {...receipt}
      accessibilityLabel={card.accessibilityLabel}
      notice={<CardNotice notice={status?.notice} />}
    >
      {body}
    </AvalonReceiptLine>
  );
}

/** Reads the shared minute tick only while a countdown shows; never repaints faster. */
function AvalonCountdownLine(props: {
  readonly targetMs: number;
  readonly kind: Parameters<typeof avalonDeferralCountdown>[2];
}) {
  const nowMs = useNowMinuteMs();
  return (
    <p className="text-xs font-medium text-muted-foreground">
      {avalonDeferralCountdown(props.targetMs, nowMs, props.kind)}
    </p>
  );
}

function AvalonMemoryChangesCard(props: {
  readonly changes: AvalonMemoryChangesCardView;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const { changes, environmentId } = props;
  const canUndo = useAtomValue(avalonClient.memoryUndo.permissionAtom(environmentId));
  const send = useAtomCommand(avalonClient.memoryUndo, { reportFailure: false });
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ readonly itemId: string; readonly text: string } | null>(
    null,
  );

  const undo = async (item: AvalonMemoryChangeItemView) => {
    if (pending !== null) return;
    setPending(item.itemId);
    setFailed(null);
    const result = await send({
      environmentId,
      input: { orgId: changes.orgId, widgetId: changes.widgetId, itemId: item.itemId },
    });
    setPending(null);
    if (AsyncResult.isFailure(result))
      setFailed({
        itemId: item.itemId,
        text: avalonMemoryUndoFailureText(squashAtomCommandFailure(result)),
      });
  };

  const copy = AVALON_CARD_RECEIPT_COPY;
  const undoTap = (item: AvalonMemoryChangeItemView) => {
    const failure = failed?.itemId === item.itemId ? failed.text : null;
    if (item.undo === "undone")
      return <span className="text-xs font-medium text-muted-foreground">{m(copy.undone)}</span>;
    if (item.undo === "stale")
      return (
        <span className="text-xs font-medium text-warning-foreground">{m(copy.changedSince)}</span>
      );
    return canUndo ? (
      <Button
        size="xs"
        variant="ghost"
        aria-label={m(copy.undoItem(item.line))}
        aria-busy={pending === item.itemId}
        disabled={pending !== null}
        onClick={() => void undo(item)}
      >
        {failure === null ? m(copy.undo) : m(AVALON_RETRY)}
      </Button>
    ) : null;
  };
  // One change keeps its Undo beside the line; several keep theirs inside, one tap away.
  const [only] = changes.items;
  const single = changes.items.length === 1 && changes.more === null ? only : undefined;
  return (
    <AvalonReceiptLine
      {...avalonMemoryChangesReceipt(changes, m)}
      accessibilityLabel={single?.accessibilityLabel}
      action={single === undefined || single.undo === "undone" ? null : undoTap(single)}
      notice={
        failed === null ? null : (
          <p role="alert" className="mt-1 text-xs font-medium text-destructive-foreground">
            {failed.text}
          </p>
        )
      }
    >
      {single === undefined ? (
        <div className="flex flex-col gap-1 rounded-xl border border-border/60 bg-card/60 p-3 text-xs">
          <ul className="flex flex-col gap-1">
            {changes.items.map((item) => (
              <li key={item.itemId} className="flex items-center gap-2">
                <p
                  aria-label={item.accessibilityLabel}
                  className={cn(
                    "min-w-0 flex-1",
                    item.undo === "undone" ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {item.line}
                </p>
                {undoTap(item)}
              </li>
            ))}
          </ul>
          {changes.more === null ? null : <p className="text-muted-foreground">{changes.more}</p>}
        </div>
      ) : null}
    </AvalonReceiptLine>
  );
}

type OwnerCheckAction = "keep" | "update" | "drop";

function AvalonOwnerCheckCard(props: {
  readonly ownerCheck: AvalonOwnerCheckCardView;
  readonly environmentId: EnvironmentId;
}) {
  const { ownerCheck, environmentId } = props;
  const gt = useGT();
  const m = useMessages();
  const canWidgetAct = useAtomValue(avalonClient.widgetAction.permissionAtom(environmentId));
  const post = useWidgetPost(environmentId);
  const [pending, setPending] = useState<{
    readonly itemId: string;
    readonly actionId: OwnerCheckAction;
  } | null>(null);
  const [notice, setNotice] = useState<AvalonCardNotice | null>(null);

  const act = async (item: AvalonOwnerCheckItemView, actionId: OwnerCheckAction) => {
    if (pending !== null) return;
    setPending({ itemId: item.itemId, actionId });
    setNotice(null);
    const result = await post({
      widgetId: ownerCheck.widgetId,
      revision: ownerCheck.revision,
      actionId,
      value: item.itemId,
      clientActionId: randomUUID(),
    });
    setPending(null);
    if (!result.ok) setNotice(avalonActionFailureNotice(result.cause));
  };

  const handledLabel = (handled: NonNullable<AvalonOwnerCheckItemView["handled"]>) => {
    switch (handled) {
      case "keep":
        return gt({ context: "memory review status, item kept" })`Kept`;
      case "update":
        return gt({ context: "memory review status, item updated" })`Updated`;
      case "drop":
        return gt({ context: "memory review status, item dropped" })`Dropped`;
    }
  };

  const title = m(AVALON_OWNER_CHECK_COPY.title);
  const eyebrow = gt({ context: "eyebrow on a memory review card" })`Memory`;

  const receipt = avalonOwnerCheckReceipt(ownerCheck, m);
  if (receipt !== null)
    return (
      <AvalonReceiptLine {...receipt} accessibilityLabel={receipt.status}>
        <div className="rounded-xl border border-border/60 bg-card/60 p-3">
          <ul className="flex flex-col divide-y divide-border/60">
            {ownerCheck.items.map((item) => (
              <li
                key={item.itemId}
                className="flex items-center justify-between gap-2 py-1.5 text-xs"
              >
                <span className="min-w-0 truncate text-muted-foreground">{item.title}</span>
                {item.handled === null ? null : (
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {handledLabel(item.handled)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      </AvalonReceiptLine>
    );

  return (
    <CardFrame eyebrow={eyebrow} label={title}>
      <p className="font-medium text-foreground">{title}</p>
      <ul className="flex flex-col divide-y divide-border/60">
        {ownerCheck.items.map((item) => {
          const itemPending = pending?.itemId === item.itemId ? pending.actionId : null;
          return (
            <li key={item.itemId} className="flex flex-col gap-1.5 py-2 first:pt-0 last:pb-0">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <p
                    className={cn(
                      "text-sm",
                      item.handled !== null ? "text-muted-foreground" : "text-foreground",
                    )}
                  >
                    {item.title}
                  </p>
                  <p className="text-xs text-muted-foreground">{item.reason}</p>
                </div>
                {item.handled === null ? null : (
                  <span className="shrink-0 text-xs font-medium text-muted-foreground">
                    {handledLabel(item.handled)}
                  </span>
                )}
              </div>
              {ownerCheck.canAct && canWidgetAct && item.handled === null ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={pending !== null}
                    aria-busy={itemPending === "keep"}
                    onClick={() => void act(item, "keep")}
                  >
                    {gt({ context: "verb, keeps a memory note" })`Keep`}
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={pending !== null}
                    aria-busy={itemPending === "update"}
                    onClick={() => void act(item, "update")}
                  >
                    {gt({ context: "verb, updates a memory note" })`Update`}
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={pending !== null}
                    aria-busy={itemPending === "drop"}
                    onClick={() => void act(item, "drop")}
                  >
                    {gt({ context: "verb, drops a memory note" })`Drop`}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <CardNotice notice={notice} />
    </CardFrame>
  );
}
