import { AvalonBackToChat } from "./AvalonBackToChat";
import { useGT, useMessages } from "gt-react";
import {
  AVALON_BILL_COMPARE,
  AVALON_BILLS,
  avalonBillBatchSentence,
  avalonBillFixStart,
  avalonBillName,
  avalonBillReviewCounts,
  avalonBillRowViews,
  avalonBillsCanKeepAll,
  avalonBillsUnreadAgain,
  type AvalonBillAction,
  type AvalonBillCompare,
  type AvalonBillRowView,
  type AvalonBillTone,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonWorkRefused } from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_NO_CURRENCY } from "@t3tools/contracts/avalonCurrency";
import type { AvalonFileRef } from "@t3tools/contracts/avalonMoney";
import { ArrowLeftIcon, ChevronRightIcon, EqualIcon, EqualNotIcon, FileIcon } from "lucide-react";
import { memo, useState } from "react";

import { useAssetUrls } from "../assets/assetUrls";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../components/WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import {
  ExpandedImageDialogHost,
  openExpandedImagePreview,
} from "../components/chat/ExpandedImageDialog";
import { AttachmentImage } from "../components/media/AttachmentImage";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
import { cn } from "../lib/utils";
import { AvalonBillFixDialog } from "./AvalonBillFix";
import { hasDesktopWindowChrome } from "./avalonDesktopWindow";
import { AvalonPhoneBell } from "./AvalonPhoneBell";
import { AvalonLoadFailed, AvalonWorkNotice, AvalonWorkRowSkeletons } from "./AvalonWorkParts";
import {
  useAvalonBillActions,
  useAvalonBillBatch,
  useAvalonBillBatchesList,
  useAvalonBillReader,
  useAvalonCanScanBills,
} from "./useAvalonBills";
import { useAvalonOpenBillsChat } from "./useAvalonOpenBillsChat";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonHomeCurrency } from "./useAvalonCompany";
import type { AvalonWorkTarget } from "./useAvalonWork";

const OPENS =
  "rounded-md outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset";

/** Every batch of scanned bills, newest first, or one batch's bills to review. */
export function AvalonBillsPage(
  props: AvalonWorkTarget & {
    readonly batchId: string | null;
    readonly onOpenRecord: (record: string) => void;
    readonly onOpenBatch: (batchId: string | null) => void;
  },
) {
  const gt = useGT();
  return (
    <>
      <WorkspacePageHeader electron={hasDesktopWindowChrome}>
        <AvalonBackToChat>
          {props.batchId === null ? null : (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={gt`Back to ${{ place: AVALON_BILLS.scanned }}`}
              onClick={() => props.onOpenBatch(null)}
            >
              <ArrowLeftIcon />
            </Button>
          )}
        </AvalonBackToChat>
        <WorkspaceBreadcrumb ariaLabel={AVALON_BILLS.scanned}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">{AVALON_BILLS.scanned}</h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
        <div className="ms-auto flex shrink-0 items-center">
          <AvalonPhoneBell />
        </div>
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 px-4 pt-4">
          {props.batchId === null ? (
            <AvalonBillBatches {...props} />
          ) : (
            <AvalonBillBatchReview key={props.batchId} {...props} batchId={props.batchId} />
          )}
        </div>
      </div>
    </>
  );
}

function Loading() {
  return (
    <div role="status" aria-label="Loading bills">
      <AvalonWorkRowSkeletons />
    </div>
  );
}

function AvalonBillBatches(
  props: AvalonWorkTarget & { readonly onOpenBatch: (batchId: string) => void },
) {
  const m = useMessages();
  const { allowed, state, list } = useAvalonBillBatchesList(props);
  const now = new Date(useNowMinuteMs());
  if (!allowed || (state.failed !== null && avalonWorkRefused(state.failed)))
    return <AvalonWorkNotice {...AVALON_BILLS.onlyOwner} />;
  if (state.loading) return <Loading />;
  if (state.failed !== null)
    return (
      <AvalonLoadFailed
        what={AVALON_BILLS.loadFailed}
        cause={state.failed}
        onRetry={list.refresh}
      />
    );
  if (state.records.length === 0)
    return <AvalonWorkNotice {...AVALON_BILLS.none} action={<ScanBills {...props} />} />;
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col">
        {state.records.map((batch) => (
          <li key={batch.batchId}>
            <button
              type="button"
              onClick={() => props.onOpenBatch(batch.batchId)}
              className={cn("flex w-full items-center gap-3 px-2 py-1.5 text-start", OPENS)}
            >
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm text-foreground">
                  {AVALON_BILLS.batchTitle(batch.addedAt, now)}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {avalonBillBatchSentence(batch.states, batch.bills)}
                </span>
              </span>
              <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
      {state.more ? (
        <div className="px-2">
          <Button
            size="xs"
            variant="outline"
            disabled={state.loadingMore}
            aria-busy={state.loadingMore}
            onClick={() => void list.loadMore()}
          >
            {state.moreFailed ? m(AVALON_RETRY) : AVALON_BILLS.earlier}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** The empty page's way in: the same chat Money's Add › Scan bills opens, for who may add bills. */
function ScanBills(props: AvalonWorkTarget) {
  const { state } = useAvalonBillReader(props);
  const openBills = useAvalonOpenBillsChat();
  if (!useAvalonCanScanBills(props) || state._tag !== "ready") return null;
  const { agentId } = state.reader;
  return (
    <Button
      onClick={() =>
        void openBills(props.environmentId, props.orgId, agentId).then((problem) => {
          if (problem !== null) toastManager.add({ type: "error", title: problem });
        })
      }
    >
      {AVALON_BILLS.add}
    </Button>
  );
}

function AvalonBillBatchReview(
  props: AvalonWorkTarget & {
    readonly batchId: string;
    readonly onOpenRecord: (record: string) => void;
    readonly onOpenBatch: (batchId: string) => void;
  },
) {
  const { environmentId } = props;
  const { state, rows, batch, refresh } = useAvalonBillBatch(props, props.batchId);
  const actions = useAvalonBillActions(props, props.batchId, refresh);
  const home = useAvalonHomeCurrency(props) ?? AVALON_NO_CURRENCY;
  const now = new Date(useNowMinuteMs());
  const [fixing, setFixing] = useState<string | null>(null);
  const skipped = actions.kept?.skipped;
  const views = avalonBillRowViews(rows, {
    categoryLabel: (category) => category,
    ...(skipped === undefined ? {} : { skipped }),
  });
  const resource = (file: AvalonFileRef) => ({
    _tag: "attachment" as const,
    attachmentId: file.attachmentId,
    fileName: file.name,
    mimeType: file.mimeType,
  });
  const pictures = useAssetUrls(
    environmentId,
    views.map((view) => resource(view.picture)),
  );
  const originals = useAssetUrls(
    environmentId,
    views.map((view) => resource(view.file)),
  );
  if (state._tag === "refused") return <AvalonWorkNotice {...AVALON_BILLS.onlyOwner} />;
  if (state._tag === "gone")
    return (
      <>
        <p role="status" className="px-2 text-sm text-muted-foreground">
          {AVALON_BILLS.noBatch}
        </p>
        <AvalonBillBatches {...props} />
      </>
    );
  if (state._tag === "loading") return <Loading />;
  if (state._tag === "failed")
    return (
      <AvalonLoadFailed what={AVALON_BILLS.loadFailed} cause={state.cause} onRetry={refresh} />
    );
  const previewKey = `avalon-bills:${environmentId}:${props.batchId}`;
  const counts = avalonBillReviewCounts(batch?.states ?? null, rows);
  const canKeepAll = actions.allowed && avalonBillsCanKeepAll(counts, rows);
  const unread = avalonBillsUnreadAgain(views);
  const run = (view: AvalonBillRowView, action: AvalonBillAction) => {
    switch (action) {
      case "keep":
      case "addAnyway":
      case "dismiss":
      case "readAgain":
        return void actions.act(view, action);
      case "openExpense":
        return view.expense === null ? undefined : props.onOpenRecord(view.expense.key);
      case "openDuplicate":
        return view.duplicateOf === null ? undefined : props.onOpenRecord(view.duplicateOf);
      case "fix":
        return setFixing(view.key);
    }
  };
  const fixAt = fixing === null ? -1 : views.findIndex((view) => view.key === fixing);
  const fixView = views[fixAt];
  return (
    <>
      <section className="flex flex-col gap-2">
        <h2 className="text-base font-medium text-foreground">
          {batch === null ? AVALON_BILLS.scanned : AVALON_BILLS.batchTitle(batch.addedAt, now)}
        </h2>
        <p className="text-sm text-muted-foreground">
          {avalonBillBatchSentence(counts, batch?.bills ?? rows.length)}
        </p>
        {actions.allowed ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              variant="outline"
              disabled={!canKeepAll || actions.busy !== null}
              aria-busy={actions.busy === "all"}
              onClick={() => void actions.keepAll()}
            >
              {AVALON_BILLS.keepAll}
            </Button>
            {unread.length === 0 ? null : (
              <Button
                size="sm"
                variant="outline"
                disabled={actions.busy !== null}
                aria-busy={actions.busy === "again"}
                onClick={() => void actions.readUnreadAgain(unread)}
              >
                {AVALON_BILLS.readUnreadAgain(unread.length)}
              </Button>
            )}
            {actions.kept === null ? null : (
              <p role="status" className="text-sm text-foreground">
                {actions.kept.said}
              </p>
            )}
          </div>
        ) : null}
        {actions.problem?.key === "all" ? (
          <p role="alert" className="text-xs text-destructive-foreground">
            {actions.problem.text}
          </p>
        ) : null}
      </section>
      {views.length === 0 ? <AvalonWorkNotice {...AVALON_BILLS.allDismissed} /> : null}
      <ul aria-label={AVALON_BILLS.scanned} className="flex flex-col gap-2">
        {views.map((view, index) => (
          <BillRow
            key={view.key}
            view={view}
            src={pictures[index] ?? null}
            original={originals[index] ?? null}
            previewKey={previewKey}
            canChange={actions.allowed}
            busy={actions.busy !== null}
            keeping={actions.busy === `keep:${view.key}`}
            problem={actions.problem?.key === view.key ? actions.problem.text : null}
            onAction={run}
          />
        ))}
      </ul>
      <ExpandedImageDialogHost threadKey={previewKey} />
      {fixView === undefined ? null : (
        <AvalonBillFixDialog
          {...props}
          view={fixView}
          src={pictures[fixAt] ?? null}
          original={originals[fixAt] ?? null}
          start={avalonBillFixStart(
            fixView.row,
            home,
            fixView.row.read.category === undefined ? [] : [fixView.row.read.category.trim()],
          )}
          home={home}
          onClose={() => {
            setFixing(null);
            refresh();
          }}
        />
      )}
    </>
  );
}

const PILL = {
  muted: "secondary",
  active: "info",
  attention: "warning",
  done: "success",
} as const satisfies Record<AvalonBillTone, string>;

const CHANGES: ReadonlySet<AvalonBillAction> = new Set([
  "keep",
  "addAnyway",
  "dismiss",
  "readAgain",
  "fix",
]);

/** One bill as a card: its file, who was paid, how much, its state and its taps. */
const BillRow = memo(function BillRow(props: {
  readonly view: AvalonBillRowView;
  /** The smaller copy the row draws; `original` is what opens. */
  readonly src: string | null;
  readonly original: string | null;
  readonly previewKey: string;
  readonly canChange: boolean;
  readonly busy: boolean;
  readonly keeping: boolean;
  readonly problem: string | null;
  readonly onAction: (view: AvalonBillRowView, action: AvalonBillAction) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { view, src } = props;
  const labelFor = (action: AvalonBillAction) => {
    switch (action) {
      case "openDuplicate":
        return gt({
          context: "verb, opens the original expense for a duplicate bill",
        })`Open original`;
      case "openExpense":
        return gt({ context: "verb, opens the expense for a scanned bill" })`Open expense`;
      case "keep":
        return m(AVALON_BILLS.action.keep);
      default:
        return AVALON_BILLS.action[action];
    }
  };
  const opens = props.original ?? src;
  const { file } = view;
  const name = avalonBillName(view.row);
  const actions = view.actions.filter((action) => props.canChange || !CHANGES.has(action));
  const note = view.problem ?? view.skipped;
  const duplicate = view.row.state === "duplicate";
  return (
    <li
      aria-label={view.accessibilityLabel}
      className="flex flex-col gap-2 rounded-xl border border-border/80 bg-card p-3"
    >
      <div className="flex gap-3">
        {view.asFile ? (
          <a
            {...(opens === null ? {} : { href: opens, download: file.name })}
            aria-label={`Download ${name}`}
            aria-disabled={opens === null}
            className={cn(
              "flex size-16 shrink-0 flex-col items-center justify-center gap-1 border border-border/80 px-1 text-muted-foreground",
              OPENS,
            )}
          >
            <FileIcon aria-hidden className="size-5" />
            <span className="w-full truncate text-center text-3xs">{name}</span>
          </a>
        ) : src === null ? (
          <span className="block size-16 shrink-0 rounded-lg border border-border/80 bg-muted" />
        ) : (
          <button
            type="button"
            aria-label={`Open ${name}`}
            onClick={() =>
              openExpandedImagePreview(props.previewKey, {
                images: [{ src: opens ?? src, name, mimeType: file.mimeType }],
                index: 0,
              })
            }
            className="block size-16 shrink-0 cursor-zoom-in overflow-hidden rounded-lg border border-border/80 outline-none ring-ring focus-visible:ring-2 focus-visible:ring-inset"
          >
            <AttachmentImage
              name={file.name}
              mimeType={view.picture.mimeType}
              src={src}
              alt={name}
              loading="lazy"
              decoding="async"
              className="block size-full object-cover object-top"
            />
          </button>
        )}
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <p className="line-clamp-2 text-sm font-medium text-foreground">
              {view.vendor ?? name}
            </p>
            <p className="text-xs text-muted-foreground">{view.details}</p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {view.amount === null ? null : (
              <p className="text-base font-semibold text-foreground tabular-nums">{view.amount}</p>
            )}
            <Badge variant={PILL[view.tone]}>
              {duplicate ? m(AVALON_BILL_COMPARE.possible) : view.label}
            </Badge>
          </div>
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5 sm:ps-19">
        {duplicate ? <p className="text-xs text-foreground">{view.label}</p> : null}
        {view.compare === null ? null : <Compare compare={view.compare} />}
        {view.currencyNote === null ? null : (
          <p className="text-xs text-muted-foreground">{view.currencyNote}</p>
        )}
        {view.mailLine === null ? null : (
          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{view.mailLine}</p>
        )}
        {note === null ? null : <p className="text-xs text-muted-foreground">{note}</p>}
        {props.problem === null ? null : (
          <p role="alert" className="text-xs text-destructive-foreground">
            {props.problem}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-1.5">
          {actions.map((action) => {
            const label = labelFor(action);
            return (
              <Button
                key={action}
                size={action === "keep" ? "sm" : "xs"}
                variant={
                  action === "keep"
                    ? "default"
                    : action === "addAnyway" || action === "fix"
                      ? "outline"
                      : "ghost"
                }
                disabled={props.busy && CHANGES.has(action)}
                aria-busy={action === "keep" && props.keeping}
                aria-label={`${label}: ${view.name}`}
                onClick={() => props.onAction(view, action)}
              >
                {label}
              </Button>
            );
          })}
        </div>
      </div>
    </li>
  );
});

/** This bill beside the one it looks like: what differs is marked, not only coloured. */
function Compare(props: { readonly compare: AvalonBillCompare }) {
  const m = useMessages();
  const { compare } = props;
  return (
    <table className="w-full table-fixed rounded-lg bg-muted/50 text-xs">
      <thead>
        <tr className="text-start text-muted-foreground">
          <th scope="col" className="w-1/4 px-2 pt-1.5" />
          <th scope="col" className="truncate px-2 pt-1.5 text-start font-medium">
            {m(AVALON_BILL_COMPARE.thisBill)}
          </th>
          <th scope="col" className="truncate px-2 pt-1.5 text-start font-medium">
            {compare.key ?? m(AVALON_BILL_COMPARE.anotherBill)}
          </th>
          <th scope="col" className="w-8 pt-1.5" />
        </tr>
      </thead>
      <tbody>
        {compare.rows.map((row) => {
          const Mark = row.same ? EqualIcon : EqualNotIcon;
          return (
            <tr key={row.key} className={row.same ? "text-foreground" : "font-medium"}>
              <th scope="row" className="px-2 py-1 text-start font-normal text-muted-foreground">
                {row.label}
              </th>
              <td className="px-2 py-1 tabular-nums [overflow-wrap:anywhere]">{row.mine}</td>
              <td className="px-2 py-1 tabular-nums [overflow-wrap:anywhere]">{row.other}</td>
              <td className="pe-2">
                <Mark
                  role="img"
                  aria-label={m(
                    row.same ? AVALON_BILL_COMPARE.same : AVALON_BILL_COMPARE.different,
                  )}
                  className={cn(
                    "size-3.5",
                    row.same ? "text-muted-foreground" : "text-warning-foreground",
                  )}
                />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
