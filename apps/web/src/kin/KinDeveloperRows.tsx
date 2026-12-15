import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  KIN_DEVELOPER_ROW_CAP,
  kinBlockRowView,
  kinDeveloperFeedView,
  kinWhyHealthRowView,
  kinWhyRowView,
  type KinDeveloperFact,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import { kinHostLacksCall } from "@t3tools/client-runtime/kin/kinHost";
import type {
  EnvironmentId,
  KinBlock,
  KinChatId,
  KinOrgId,
  KinWhyEntry,
  KinWhyHealthEntry,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/utils";
import { kinClient } from "./kinClient";

/** One page of a feed, the pages read after it, and a way to read the next. */
export interface KinDeveloperPage<Row, Cursor> {
  readonly rows: ReadonlyArray<Row>;
  readonly next: Cursor | null;
}

/**
 * A feed's first page from its query atom, then "Show more" through its read command, up to
 * `KIN_DEVELOPER_ROW_CAP` rows so a busy week never draws an unbounded list.
 */
export function KinDeveloperFeed<Row, Cursor>(props: {
  readonly result: AsyncResult.AsyncResult<KinDeveloperPage<Row, Cursor>, unknown>;
  readonly onRetry: () => void;
  readonly readMore: (
    before: Cursor,
  ) => Promise<AsyncResult.AsyncResult<KinDeveloperPage<Row, Cursor>, unknown>>;
  readonly select?: (rows: ReadonlyArray<Row>) => ReadonlyArray<Row>;
  readonly rowKey: (row: Row) => string;
  readonly renderRow: (row: Row) => ReactNode;
  readonly empty: string;
}) {
  const [more, setMore] = useState<{
    readonly rows: ReadonlyArray<Row>;
    readonly next: Cursor | null;
    readonly failed: boolean;
    readonly busy: boolean;
  } | null>(null);
  const { result } = props;
  if (!AsyncResult.isSuccess(result))
    return AsyncResult.isFailure(result) ? (
      <KinDeveloperFailed unsupported={kinHostLacksCall(result.cause)} onRetry={props.onRetry} />
    ) : (
      <KinDeveloperLoading />
    );
  const all = [...result.value.rows, ...(more?.rows ?? [])];
  const next = more === null ? result.value.next : more.next;
  const view = kinDeveloperFeedView({
    read: all,
    hasNext: next !== null,
    ...(props.select === undefined ? {} : { select: props.select }),
    empty: props.empty,
  });
  const showMore = async () => {
    if (next === null || more?.busy === true) return;
    const kept = more?.rows ?? [];
    setMore({ rows: kept, next, failed: false, busy: true });
    const page = await props.readMore(next);
    setMore(
      AsyncResult.isSuccess(page)
        ? { rows: [...kept, ...page.value.rows], next: page.value.next, failed: false, busy: false }
        : { rows: kept, next, failed: true, busy: false },
    );
  };
  return (
    <div className="flex flex-col gap-2">
      {view.quiet !== null ? (
        <KinDeveloperQuiet>{view.quiet}</KinDeveloperQuiet>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {view.rows.map((row) => (
            <li key={props.rowKey(row)} className="px-3 py-2.5">
              {props.renderRow(row)}
            </li>
          ))}
        </ul>
      )}
      {more?.failed === true ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          {PANEL.failed}
        </p>
      ) : null}
      {view.capped ? (
        <p className="text-xs text-muted-foreground">{PANEL.capped(KIN_DEVELOPER_ROW_CAP)}</p>
      ) : !view.showMore ? null : (
        <Button
          size="xs"
          variant="outline"
          className="self-start"
          disabled={more?.busy === true}
          onClick={showMore}
        >
          {PANEL.more}
        </Button>
      )}
    </div>
  );
}

/** The chat a row affected: a link when the viewer can open it, plain words when not. */
function KinDeveloperChat(props: {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly chatId: KinChatId;
}) {
  const inbox = useAtomValue(kinClient.inbox({ environmentId: props.environmentId, input: {} }));
  const chat = AsyncResult.isSuccess(inbox)
    ? inbox.value.value.chats.find((one) => one.chatId === props.chatId)
    : undefined;
  if (chat === undefined)
    return <span className="text-muted-foreground">{PANEL.chatYouCantOpen}</span>;
  return (
    <Link
      to="/kin/$environmentId/$orgId/$chatId"
      params={{ environmentId: props.environmentId, orgId: props.orgId, chatId: chat.chatId }}
      className="text-foreground underline underline-offset-2 outline-none hover:text-primary dark:hover:text-info-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {chat.title ?? PANEL.directChat}
    </Link>
  );
}

function Facts(props: {
  readonly facts: ReadonlyArray<KinDeveloperFact>;
  readonly chat?: ReactNode;
  readonly turn?: string | null;
}) {
  const parts: ReadonlyArray<readonly [string, ReactNode]> = [
    ...props.facts.map((fact) => [fact.key, fact.text] as const),
    ...(props.chat === undefined || props.chat === null ? [] : [["chat", props.chat] as const]),
    ...(props.turn === undefined || props.turn === null ? [] : [["turn", props.turn] as const]),
  ];
  if (parts.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-x-1.5 text-xs break-words text-muted-foreground">
      {parts.map(([key, part]) => (
        <span
          key={key}
          className={cn(
            "after:ps-1.5 after:content-['·'] last:after:content-none",
            (key === "id" || key === "turn") && "break-all",
          )}
        >
          {part}
        </span>
      ))}
    </p>
  );
}

export function KinWhyRow(props: {
  readonly entry: KinWhyEntry;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
  readonly showKind: boolean;
}) {
  const view = kinWhyRowView(props.entry, props.showKind);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{view.title}</span>
        {view.badge === null ? null : <Badge variant="outline">{view.badge}</Badge>}
      </div>
      {view.explanation === null ? null : (
        <p className="text-xs text-foreground">{view.explanation}</p>
      )}
      {view.push === null ? null : <p className="text-xs text-foreground">{view.push}</p>}
      {view.until === null ? null : (
        <p
          className={cn("text-xs", view.until.muted ? "text-muted-foreground" : "text-foreground")}
        >
          {view.until.text}
        </p>
      )}
      <Facts
        facts={view.facts}
        chat={
          view.chatId === null ? null : (
            <KinDeveloperChat
              environmentId={props.environmentId}
              orgId={props.orgId}
              chatId={view.chatId}
            />
          )
        }
      />
    </div>
  );
}

export function KinWhyHealthRow(props: { readonly entry: KinWhyHealthEntry }) {
  const view = kinWhyHealthRowView(props.entry);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{view.label}</span>
        {view.figure === null ? null : (
          <Badge variant={view.full ? "warning" : "outline"}>
            <span className="tabular-nums">{view.figure}</span>
          </Badge>
        )}
      </div>
      {view.said === null ? null : <p className="text-xs text-foreground">{view.said}</p>}
      <Facts facts={view.facts} />
    </div>
  );
}

export function KinBlockRow(props: {
  readonly block: KinBlock;
  readonly showRule: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const view = kinBlockRowView(props.block);
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      {props.showRule ? (
        <span className="flex items-start gap-2">
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{view.name}</span>
          {view.note ? <Badge variant="outline">{PANEL.note}</Badge> : null}
        </span>
      ) : null}
      <span className="text-foreground">{view.line}</span>
      {props.showRule ? <span className="text-muted-foreground">{view.shown}</span> : null}
      {view.release === null ? null : (
        <span className={view.release.muted ? "text-muted-foreground" : "text-foreground"}>
          {view.release.text}
        </span>
      )}
      <Facts
        facts={view.facts}
        turn={view.turn}
        chat={
          view.chatId === null ? null : (
            <KinDeveloperChat
              environmentId={props.environmentId}
              orgId={props.orgId}
              chatId={view.chatId}
            />
          )
        }
      />
    </div>
  );
}

export function KinDeveloperLoading() {
  return (
    <div role="status" aria-label="Loading" className="flex flex-col gap-2">
      <Skeleton className="h-3.5 w-3/5" />
      <Skeleton className="h-3.5 w-2/5" />
    </div>
  );
}

export function KinDeveloperFailed(props: {
  readonly onRetry: () => void;
  readonly unsupported?: boolean;
}) {
  if (props.unsupported === true) return <KinDeveloperQuiet>{PANEL.unsupported}</KinDeveloperQuiet>;
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-sm text-muted-foreground">
        {PANEL.failed}
      </p>
      <Button size="xs" variant="outline" onClick={props.onRetry}>
        {PANEL.retry}
      </Button>
    </div>
  );
}

export function KinDeveloperQuiet(props: { readonly children: string }) {
  return <p className="text-sm text-muted-foreground">{props.children}</p>;
}
