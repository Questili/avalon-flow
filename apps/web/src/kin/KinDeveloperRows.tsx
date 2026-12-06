import { useAtomValue } from "@effect/atom-react";
import {
  KIN_DEVELOPER_COPY,
  kinBlockAttempt,
  kinBlockPlace,
  kinBlockRule,
} from "@t3tools/client-runtime/kin/kinBlocks";
import {
  KIN_DEVELOPER_PANEL_COPY as PANEL,
  KIN_DEVELOPER_ROW_CAP,
  kinWhyHealthLabel,
  kinWhyKindLabel,
  kinWhyPushOutcomeLabel,
  kinWhySubjectLabel,
  kinWhyWords,
} from "@t3tools/client-runtime/kin/kinDeveloper";
import { kinHostLacksCall } from "@t3tools/client-runtime/kin/kinHost";
import {
  formatKinWhen,
  KIN_BLOCK_NOTE_RULES,
  type EnvironmentId,
  type KinBlock,
  type KinChatId,
  type KinOrgId,
  type KinWhyEntry,
  type KinWhyHealthEntry,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { AsyncResult } from "effect/reactivity";
import { useState, type ReactNode } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { kinClient } from "./kinClient";

const when = (at: DateTime.Utc) => formatKinWhen(DateTime.toEpochMillis(at), "dateTime");
const notes: ReadonlySet<string> = new Set(KIN_BLOCK_NOTE_RULES);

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
  const select = props.select ?? ((rows: ReadonlyArray<Row>) => rows);
  const shown = select(all);
  const rows = shown.slice(0, KIN_DEVELOPER_ROW_CAP);
  const next = more === null ? result.value.next : more.next;
  // The cap bounds what is drawn, so rows another section keeps don't count toward it.
  const capped = shown.length >= KIN_DEVELOPER_ROW_CAP;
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
      {rows.length === 0 ? (
        <KinDeveloperQuiet>
          {next === null ? props.empty : PANEL.noneInNewest(all.length)}
        </KinDeveloperQuiet>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((row) => (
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
      {capped ? (
        <p className="text-xs text-muted-foreground">{PANEL.capped(KIN_DEVELOPER_ROW_CAP)}</p>
      ) : next === null ? null : (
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
      className="text-foreground underline underline-offset-2 outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      {chat.title ?? PANEL.directChat}
    </Link>
  );
}

type Fact = readonly [key: string, part: ReactNode];

function Facts(props: { readonly facts: ReadonlyArray<Fact> }) {
  const shown = props.facts.filter(([, part]) => part !== null && part !== undefined);
  if (shown.length === 0) return null;
  return (
    <p className="flex flex-wrap gap-x-1.5 text-xs break-words text-muted-foreground">
      {shown.map(([key, part]) => (
        <span key={key} className="after:ps-1.5 after:content-['·'] last:after:content-none">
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
  const { entry } = props;
  const words = kinWhyWords(entry.code);
  const minutes =
    entry.startedAt !== null && entry.endedAt !== null
      ? Math.round(
          (DateTime.toEpochMillis(entry.endedAt) - DateTime.toEpochMillis(entry.startedAt)) /
            60_000,
        )
      : null;
  const asked = entry.targetAgentName ?? entry.targetAgentId ?? null;
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{words.title}</span>
        {entry.subject !== null ? (
          <Badge variant="outline">{kinWhySubjectLabel(entry.subject)}</Badge>
        ) : props.showKind ? (
          <Badge variant="outline">{kinWhyKindLabel(entry.kind)}</Badge>
        ) : null}
      </div>
      {words.explanation === null ? null : (
        <p className="text-xs text-foreground">{words.explanation}</p>
      )}
      {entry.pushOutcome === null ? null : (
        <p className="text-xs text-foreground">
          {kinWhyPushOutcomeLabel(entry.pushOutcome)}
          {entry.platform === null ? "" : ` · ${entry.platform === "ios" ? "iOS" : "Android"}`}
          {entry.httpStatus === null ? "" : ` · ${PANEL.httpStatus(entry.httpStatus)}`}
        </p>
      )}
      {entry.until === null ? (
        entry.kind === "held_post" || entry.kind === "event" || entry.kind === "ask" ? (
          <p className="text-xs text-muted-foreground">{PANEL.noSetTime}</p>
        ) : null
      ) : (
        <p className="text-xs text-foreground">{PANEL.heldUntil(when(entry.until))}</p>
      )}
      <Facts
        facts={[
          ["at", when(entry.at)],
          ["agent", entry.agentName ?? entry.agentId],
          ["asked", asked === null ? null : PANEL.asked(asked)],
          ["person", entry.personName ?? entry.personId],
          [
            "attempts",
            entry.attempts !== null && entry.attempts > 1 ? PANEL.attempts(entry.attempts) : null,
          ],
          ["took", minutes === null ? null : PANEL.took(minutes)],
          [
            "chat",
            entry.chatId === null ? null : (
              <KinDeveloperChat
                environmentId={props.environmentId}
                orgId={props.orgId}
                chatId={entry.chatId}
              />
            ),
          ],
        ]}
      />
    </div>
  );
}

const amount = (value: number) =>
  Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);

/** Allowance rows say it all in their figure; their code's words would only repeat it. */
const FIGURE_ONLY: ReadonlySet<string> = new Set(["allowance", "no_allowance_limit"]);
/** Rows that are one of several of a kind, told apart by what they count. */
const NAMED_BY_ID: ReadonlySet<string> = new Set([
  "background_errors",
  "hidden_model",
  "provider_plan",
]);

export function KinWhyHealthRow(props: { readonly entry: KinWhyHealthEntry }) {
  const { entry } = props;
  const words = kinWhyWords(entry.code);
  const figure =
    entry.used === null
      ? null
      : entry.kind === "migration"
        ? PANEL.version(amount(entry.used))
        : entry.limit === null
          ? entry.code === "no_allowance_limit"
            ? `${PANEL.used(amount(entry.used))}, ${PANEL.noLimit}`
            : PANEL.used(amount(entry.used))
          : PANEL.usedOf(amount(entry.used), amount(entry.limit));
  const full = entry.used !== null && entry.limit !== null && entry.used >= entry.limit;
  const label = kinWhyHealthLabel(entry.kind);
  const said = [words.title === label ? null : words.title, words.explanation]
    .filter((part) => part !== null)
    .join(": ");
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-start gap-2">
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{label}</span>
        {figure === null ? null : (
          <Badge variant={full ? "warning" : "outline"}>
            <span className="tabular-nums">{figure}</span>
          </Badge>
        )}
      </div>
      {FIGURE_ONLY.has(entry.code) || said === "" ? null : (
        <p className="text-xs text-foreground">{said}</p>
      )}
      <Facts
        facts={[
          [
            "id",
            NAMED_BY_ID.has(entry.kind) ? <span className="break-all">{entry.id}</span> : null,
          ],
          ["person", entry.personName ?? entry.personId],
          ["provider", entry.providerId],
          ["resets", entry.resetsAt === null ? null : PANEL.resets(when(entry.resetsAt))],
          ["at", entry.at === null ? null : when(entry.at)],
        ]}
      />
    </div>
  );
}

export function KinBlockRow(props: {
  readonly block: KinBlock;
  readonly showRule: boolean;
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
}) {
  const { block } = props;
  const rule = kinBlockRule(block.rule, block.detail);
  const releaseAt = block.releaseAt ?? null;
  const held = block.rule.startsWith("hold.") || block.rule.startsWith("cap.");
  return (
    <div className="flex flex-col gap-0.5 text-xs">
      {props.showRule ? (
        <span className="flex items-start gap-2">
          <span className="min-w-0 flex-1 text-sm font-medium text-foreground">{rule.name}</span>
          {notes.has(block.rule) ? <Badge variant="outline">{PANEL.note}</Badge> : null}
        </span>
      ) : null}
      <span className="text-foreground">
        {kinBlockAttempt(block.attempted)} in {kinBlockPlace(block.place)}
      </span>
      {props.showRule ? (
        <span className="text-muted-foreground">
          {rule.shown === null
            ? KIN_DEVELOPER_COPY.silent
            : `${KIN_DEVELOPER_COPY.shown}: “${rule.shown}”`}
        </span>
      ) : null}
      {releaseAt !== null ? (
        <span className="text-foreground">{PANEL.releasesAt(when(releaseAt))}</span>
      ) : held ? (
        <span className="text-muted-foreground">{PANEL.noSetTime}</span>
      ) : null}
      <Facts
        facts={[
          ["at", when(block.at)],
          ["agent", block.agent === null ? null : (block.agent.name ?? block.agent.agentId)],
          ["person", block.person === null ? null : (block.person.name ?? block.person.personId)],
          [
            "chat",
            block.chatId == null ? null : (
              <KinDeveloperChat
                environmentId={props.environmentId}
                orgId={props.orgId}
                chatId={block.chatId}
              />
            ),
          ],
          [
            "turn",
            block.wakeupId === null ? null : (
              <span className="break-all">{`${PANEL.turn} ${block.wakeupId}`}</span>
            ),
          ],
        ]}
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
