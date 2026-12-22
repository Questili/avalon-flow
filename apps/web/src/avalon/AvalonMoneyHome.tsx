import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import {
  avalonAttention,
  type AvalonAttentionRow,
} from "@t3tools/client-runtime/avalon/avalonAttention";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { AVALON_BANK } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_MONEY,
  type AvalonListOpen,
  type AvalonMoneyView,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { AVALON_SUBSCRIPTIONS } from "@t3tools/client-runtime/avalon/avalonSubscriptions";
import { avalonOutlookView } from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import {
  AVALON_MONEY_HOME,
  AVALON_MONEY_HOME_COPY,
  AVALON_MONEY_TAB_LABELS,
  avalonLookItems,
  avalonMoneyTabs,
  avalonBankHero,
  avalonMonthFold,
  avalonNextDaysLine,
  avalonOwedRows,
  avalonPartnerRows,
  avalonRecentView,
  type AvalonBankFigureView,
} from "@t3tools/client-runtime/avalon/avalonMoneyHome";
import { avalonWorkReadUnreachable } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonListDefinition, AvalonMoneySummary, AvalonRecordKey } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Skeleton } from "../components/ui/skeleton";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import { avalonAttentionNames } from "./AvalonAttention";
import { avalonClient } from "./avalonClient";
import { AvalonPartnersToName } from "./AvalonMoneyAnswers";
import { AVALON_PLACE_PATH, type AvalonMoneyPageName } from "./avalonPlaces";
import { openAvalonSettings } from "./avalonSettingsAddress";
import { useAvalonAttention } from "./useAvalonAttention";
import { useNowMinuteMs } from "./useAvalonClock";
import { useAvalonHostAt } from "./useAvalonHost";
import { useAvalonAskAgent, useAvalonRates } from "./useAvalonMoney";
import { useAvalonCash, useAvalonOutlook } from "./useAvalonMoneyAnswers";
import type { AvalonWorkDirectory, AvalonWorkTarget } from "./useAvalonWork";
import { SPACE_RAISED, SPACE_ROW_STATES } from "./space/surfaces";
import { Amount } from "./space/values";

/** Opens one of Money's pages; `figure` names a partner's for `entries`. */
export type AvalonOpenMoneyPage = (page: AvalonMoneyPageName, figure?: string) => void;

/** A heading over grouped rows, with an optional action beside it. */
export function AvalonMoneyGroup(props: {
  readonly title?: string;
  readonly action?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2" aria-label={props.title}>
      {props.title === undefined && props.action === undefined ? null : (
        <div className="flex min-h-6 items-center justify-between gap-2 px-1">
          {props.title === undefined ? null : (
            <h2 className="text-sm font-semibold text-foreground">{props.title}</h2>
          )}
          {props.action}
        </div>
      )}
      <ul
        className={cn(
          "flex flex-col divide-y overflow-hidden rounded-xl",
          SPACE_RAISED,
          "divide-border/70 dark:divide-foreground/[0.08]",
        )}
      >
        {props.children}
      </ul>
    </section>
  );
}

/**
 * A row with its name and line on the left and its exact amounts on the right. The amounts never
 * shrink; the name takes the squeeze down to a readable width (at large text the amounts drop
 * below it), and the line wraps so a status word is never cut.
 */
export function AvalonMoneyRow(props: {
  readonly label: string;
  readonly line?: string | null;
  /** Drawn after the line in red: the overdue or late part only. */
  readonly late?: string | null;
  /** The line in orange: something to look at. */
  readonly look?: boolean;
  readonly amounts?: ReadonlyArray<string>;
  readonly about?: string | null;
  readonly onOpen?: (() => void) | null;
}) {
  const onOpen = props.onOpen ?? null;
  const amounts = props.amounts ?? [];
  const line = props.line ?? null;
  const late = props.late ?? null;
  const body = (
    <>
      <span className="flex min-w-[min(100%,--spacing(24))] flex-1 flex-col gap-1">
        <span className="text-sm break-words text-foreground">{props.label}</span>
        {line === null ? null : (
          <span className="text-xs text-pretty text-muted-foreground">{line}</span>
        )}
        {late !== null || props.look ? (
          <span className="flex flex-wrap items-center gap-1.5">
            {late === null ? null : (
              <Badge size="sm" variant="error">
                {late}
              </Badge>
            )}
            {props.look ? (
              <Badge size="sm" variant="warning">
                {AVALON_MONEY_HOME.needsReview}
              </Badge>
            ) : null}
          </span>
        ) : null}
      </span>
      {amounts.length === 0 && props.about == null ? null : (
        <span className="ms-auto flex shrink-0 flex-col items-end text-sm text-foreground tabular-nums">
          {amounts.map((amount) => (
            <Amount key={amount} text={amount} className="font-semibold" />
          ))}
          {props.about == null ? null : (
            <span className="text-xs text-muted-foreground">{props.about}</span>
          )}
        </span>
      )}
      {onOpen === null ? null : (
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
    </>
  );
  const shape = "flex min-h-12 w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-start";
  return (
    <li>
      {onOpen === null ? (
        <div className={shape}>{body}</div>
      ) : (
        <button type="button" onClick={onOpen} className={cn(shape, SPACE_ROW_STATES)}>
          {body}
        </button>
      )}
    </li>
  );
}

function PlainRow(props: { readonly children: string }) {
  return <li className="px-3 py-3 text-sm text-muted-foreground">{props.children}</li>;
}

function LoadingRow(props: { readonly label: string }) {
  return (
    <li role="status" aria-label={props.label} className="flex flex-col gap-2 px-3 py-3">
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-3 w-1/2" />
    </li>
  );
}

function FailedRow(props: { readonly text: string; readonly onRetry: () => void }) {
  const m = useMessages();
  return (
    <li className="flex items-center justify-between gap-2 px-3 py-2 text-sm text-muted-foreground">
      <span>{props.text}.</span>
      <Button size="xs" variant="ghost" onClick={props.onRetry}>
        {m(AVALON_RETRY)}
      </Button>
    </li>
  );
}

/** One currency's figure: the bank's own, or a labelled estimate, with where it came from. */
export function AvalonHeroFigure(props: {
  readonly figure: AvalonBankFigureView;
  readonly first: boolean;
}) {
  const { figure } = props;
  return (
    <span className="flex flex-col gap-0.5">
      {figure.amount === null ? null : (
        <span
          className={cn(
            "font-semibold tracking-tight text-foreground tabular-nums break-words",
            props.first && figure.large ? "text-4xl" : props.first ? "text-2xl" : "text-xl",
          )}
        >
          <Amount text={figure.amount} large />
        </span>
      )}
      <span
        className={cn(
          "text-sm text-pretty",
          figure.basis === "withheld" ? "text-warning-foreground" : "text-muted-foreground",
        )}
      >
        {figure.source}
      </span>
      {figure.since === null ? null : (
        <span className="text-sm text-pretty text-muted-foreground">{figure.since}</span>
      )}
    </span>
  );
}

function BankHeading(props: { readonly estimate: boolean; readonly title: string }) {
  return (
    <span className="flex items-center gap-2">
      <span className="text-sm text-muted-foreground">{props.title}</span>
      {props.estimate ? (
        <Badge size="sm" variant="warning">
          {AVALON_MONEY_HOME.estimate}
        </Badge>
      ) : null}
    </span>
  );
}

/**
 * In the bank: the bank's own figure first, never with Avalon's records added in. A click opens what
 * it is made of. Absent for whoever can't read the bank, as before.
 */
export function AvalonMoneyBank(
  props: AvalonWorkTarget & {
    readonly onOpen: () => void;
    readonly slot?: string | undefined;
    readonly unreadOnly?: boolean;
    readonly title?: string | undefined;
  },
) {
  const title = props.title ?? AVALON_MONEY_HOME.bank;
  const m = useMessages();
  const router = useRouter();
  const now = new Date(useNowMinuteMs());
  const { state, refresh } = useAvalonCash(props, true);
  const rates = useAvalonRates(props);
  const agent = useAvalonAskAgent(props, "money");
  const canAlerts = useAtomValue(avalonClient.bankSendersAdd.permissionAtom(props.environmentId));
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  if (state._tag === "refused" || state._tag === "gone") return null;
  if (avalonWorkReadUnreachable(state, link)) return null;
  const alerts = canAlerts
    ? () => openAvalonSettings(router.history, "connections", undefined, "avalon-bank-senders")
    : null;
  const statement = agent === null ? null : () => agent.ask(AVALON_BANK.uploadMessage);
  if (
    props.unreadOnly &&
    state._tag === "ready" &&
    avalonBankHero(state.value, now, rates?.home ?? null).state !== "notRead"
  )
    return null;
  if (props.slot === "bankAlerts" || props.slot === "bankStatement") {
    const action = props.slot === "bankAlerts" ? alerts : statement;
    if (action === null) return null;
    if (state._tag === "loading")
      return (
        <div role="status" aria-label={AVALON_MONEY_HOME.loading}>
          <Skeleton className="h-9 w-44 max-w-full sm:h-8" />
        </div>
      );
    // A failed read still offers the action: it needs no balance, and a setup-only Space stays usable.
    return (
      <Button className="max-w-full self-start" onClick={action}>
        <span className="truncate">
          {props.title ??
            (props.slot === "bankAlerts"
              ? AVALON_MONEY_HOME.turnOnAlerts
              : AVALON_MONEY_HOME.sendStatement)}
        </span>
      </Button>
    );
  }
  if (state._tag !== "ready")
    return (
      <section aria-label={title} className="flex flex-col gap-2">
        <BankHeading title={title} estimate={false} />
        {state._tag === "loading" ? (
          <div role="status" aria-label={AVALON_MONEY_HOME.loading} className="flex flex-col gap-2">
            <Skeleton className="h-9 w-64" />
            <Skeleton className="h-4 w-80 max-w-full" />
          </div>
        ) : (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <span>{AVALON_MONEY_HOME.loadFailed}.</span>
            <Button size="xs" variant="ghost" onClick={refresh}>
              {m(AVALON_RETRY)}
            </Button>
          </div>
        )}
      </section>
    );
  const hero = avalonBankHero(state.value, now, rates?.home ?? null);
  if (hero.state === "notRead") {
    return (
      <section aria-label={title} className="flex flex-col items-start gap-3">
        <span className="flex flex-col gap-0.5">
          <BankHeading title={title} estimate={false} />
          <span className="text-2xl font-semibold tracking-tight text-muted-foreground">
            {AVALON_MONEY_HOME.notRead}
          </span>
          <span className="text-sm text-pretty text-muted-foreground">
            {AVALON_MONEY_HOME.notReadDetail}
          </span>
        </span>
        {props.slot === undefined ? (
          <span className="flex flex-wrap items-center gap-2">
            {alerts === null ? null : (
              <Button size="multiline" className="max-w-full" onClick={alerts}>
                {AVALON_MONEY_HOME.turnOnAlerts}
              </Button>
            )}
            {statement === null ? null : (
              <Button
                size="multiline"
                variant={alerts === null ? "default" : "ghost"}
                className="max-w-full"
                onClick={statement}
              >
                {alerts === null ? AVALON_BANK.upload : AVALON_MONEY_HOME.sendStatement}
              </Button>
            )}
          </span>
        ) : null}
      </section>
    );
  }
  const estimate = hero.figures.some((one) => one.basis === "estimate");
  return (
    <section aria-label={title}>
      <button
        type="button"
        aria-label={[
          title,
          estimate ? AVALON_MONEY_HOME.estimate : null,
          ...hero.figures.flatMap((one) => [one.amount, one.source, one.since]),
        ]
          .filter((part) => part !== null)
          .join(". ")}
        onClick={props.onOpen}
        className={cn(
          "-mx-2 flex w-[calc(100%+1rem)] flex-col gap-2 rounded-lg p-2 text-start",
          SPACE_ROW_STATES,
        )}
      >
        <BankHeading title={title} estimate={estimate} />
        {hero.figures.map((figure, index) => (
          <AvalonHeroFigure key={figure.id} figure={figure} first={index === 0} />
        ))}
      </button>
    </section>
  );
}

/** The bank's newest lines with what each was, five at most; All opens the whole list. */
export function AvalonMoneyRecent(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly onOpenList: (open: AvalonListOpen) => void;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
  },
) {
  const now = new Date(useNowMinuteMs());
  const { state } = useAvalonCash(props, true);
  if (state._tag !== "ready") return null;
  const view = avalonRecentView(state.value, now);
  if (view === null) return null;
  const { all } = view;
  const title = props.title ?? view.title;
  return (
    <AvalonMoneyGroup
      title={title}
      action={
        all === null ? undefined : (
          <Button
            size="xs"
            variant="ghost"
            aria-label={`${AVALON_MONEY_HOME.all}: ${title}`}
            onClick={() => props.onOpenList(all)}
          >
            {AVALON_MONEY_HOME.all}
          </Button>
        )
      }
    >
      {view.rows.map((row) => (
        <AvalonMoneyRow
          key={row.key}
          label={row.title}
          line={row.line}
          look={row.look}
          amounts={[row.amount]}
          onOpen={() => props.onOpenKey(row.key)}
        />
      ))}
    </AvalonMoneyGroup>
  );
}

/** Clients owe you, with overdue inside it in red, then You owe; one quiet line with neither. */
export function AvalonMoneyOwed(props: {
  readonly title?: string | undefined;
  readonly summary: AvalonMoneySummary | null;
  readonly failed?: (() => void) | null;
  readonly lists: ReadonlyArray<AvalonListDefinition>;
  readonly invoicesOn: boolean;
  readonly onOpenList: (open: AvalonListOpen) => void;
  /** The one invoice owed opens itself, where any record opens, not a list of one. */
  readonly onOpenKey: (key: AvalonRecordKey) => void;
}) {
  const { summary } = props;
  const rows = summary === null ? [] : avalonOwedRows(summary, props.lists, props.invoicesOn);
  const failed = props.failed ?? null;
  return (
    <AvalonMoneyGroup title={props.title ?? AVALON_MONEY_HOME.owed}>
      {summary === null ? (
        failed === null ? (
          <LoadingRow label={AVALON_MONEY_HOME.loading} />
        ) : (
          <FailedRow text={AVALON_MONEY.loadFailed} onRetry={failed} />
        )
      ) : rows.length === 0 ? (
        <PlainRow>{AVALON_MONEY_HOME.nothingOwed}</PlainRow>
      ) : (
        rows.map((row) => {
          const { open, entry } = row;
          return (
            <AvalonMoneyRow
              key={row.id}
              label={row.title}
              line={row.line}
              late={row.late}
              amounts={row.amounts}
              about={row.about}
              onOpen={
                entry !== null
                  ? () => props.onOpenKey(entry)
                  : open === null
                    ? null
                    : () => props.onOpenList(open)
              }
            />
          );
        })
      )}
    </AvalonMoneyGroup>
  );
}

/** Summary loading or failure when Owed is hidden so partial loading and Retry stay visible. */
export function AvalonMoneySummaryStatus(props: { readonly failed: (() => void) | null }) {
  return (
    <AvalonMoneyGroup>
      {props.failed === null ? (
        <LoadingRow label={AVALON_MONEY_HOME.loading} />
      ) : (
        <FailedRow text={AVALON_MONEY.loadFailed} onRetry={props.failed} />
      )}
    </AvalonMoneyGroup>
  );
}

/** Who is owed and who holds company money; absent when everyone is even. */
export function AvalonMoneyPartners(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel: boolean;
    readonly onOpenPage: AvalonOpenMoneyPage;
  },
) {
  const now = new Date(useNowMinuteMs());
  // Cash and the outlook are the owner level's, as the host has it: never asked for by anyone else.
  const { ownerLevel } = props;
  const cash = useAvalonCash(props, ownerLevel).state;
  const outlook = useAvalonOutlook(props, ownerLevel).state;
  const rates = useAvalonRates(props);
  const rows = ownerLevel && cash._tag === "ready" ? avalonPartnerRows(cash.value) : [];
  const toName =
    ownerLevel && outlook._tag === "ready" ? avalonOutlookView(outlook.value, rates, now) : null;
  const unnamed = toName === null ? 0 : toName.partners.length + toName.unsaid.length;
  if (rows.length + unnamed === 0) return null;
  const title = props.title ?? AVALON_MONEY_HOME.partners;
  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 ? (
        <h2 className="px-1 text-sm font-semibold text-foreground">{title}</h2>
      ) : (
        <AvalonMoneyGroup title={title}>
          {rows.map((row) => (
            <AvalonMoneyRow
              key={row.id}
              label={row.title}
              line={row.line}
              amounts={row.amounts}
              // The figure's own id, never its label: an address carries no person's name.
              onOpen={() => props.onOpenPage("entries", row.id)}
            />
          ))}
        </AvalonMoneyGroup>
      )}
      {toName === null ? null : (
        <AvalonPartnersToName
          {...props}
          seq={null}
          rates={rates}
          rows={toName.partners}
          unsaid={toName.unsaid}
        />
      )}
    </div>
  );
}

/** Money facts open for this person, as the To look at page lists them. */
export function useAvalonMoneyFacts(
  target: AvalonWorkTarget,
  names: AvalonWorkDirectory["names"],
): ReadonlyArray<AvalonAttentionRow> {
  const read = useAvalonAttention(target, true, false, { type: "money" });
  const now = new Date(useNowMinuteMs());
  return avalonAttention(read, {
    scope: { type: "money" },
    names: avalonAttentionNames(names),
    now,
  }).open;
}

/**
 * To look at, on the home itself: the first three things, each opening its entry, and See all for
 * the page when there are more. Absent when there is nothing.
 */
export function AvalonMoneyLook(props: {
  readonly title?: string | undefined;
  readonly summary: AvalonMoneySummary;
  readonly facts: ReadonlyArray<AvalonAttentionRow>;
  readonly suggested: AvalonMoneyView["suggested"];
  readonly onOpenPage: AvalonOpenMoneyPage;
  readonly onOpenKey: (key: AvalonRecordKey) => void;
}) {
  const m = useMessages();
  const { rows, more } = avalonLookItems({
    facts: props.facts,
    summary: props.summary,
    suggested: props.suggested,
  });
  if (rows.length === 0) return null;
  const title = props.title ?? AVALON_MONEY_HOME.toLook;
  return (
    <AvalonMoneyGroup
      title={title}
      action={
        more ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label={`${m(AVALON_MONEY_HOME_COPY.seeAll)}: ${title}`}
            onClick={() => props.onOpenPage("look")}
          >
            {m(AVALON_MONEY_HOME_COPY.seeAll)}
          </Button>
        ) : undefined
      }
    >
      {rows.map((row) => {
        const { key } = row;
        return (
          <AvalonMoneyRow
            key={row.id}
            label={row.title}
            line={row.line}
            look={row.urgent}
            amounts={row.amount === null ? [] : [row.amount]}
            onOpen={key === null ? () => props.onOpenPage("look") : () => props.onOpenKey(key)}
          />
        );
      })}
    </AvalonMoneyGroup>
  );
}

/**
 * Money's daily ledgers, a click from its home: Overview (the home), each list this viewer has,
 * and Reports.
 */
export function AvalonMoneyLedgerTabs(props: {
  readonly lists: ReadonlyArray<AvalonListDefinition>;
  readonly invoicesOn: boolean;
  readonly onOpenList: (open: AvalonListOpen) => void;
  readonly onOpenPage: AvalonOpenMoneyPage;
}) {
  const m = useMessages();
  const tabs = avalonMoneyTabs(props.lists, props.invoicesOn);
  return (
    <nav aria-label={m(AVALON_MONEY_HOME_COPY.ledgers)}>
      <ToggleGroup
        className="flex-wrap"
        value={["overview"]}
        onValueChange={(value) => {
          const tab = tabs.find((one) => one.id === value[0]);
          if (tab === undefined) return;
          if (tab.id === "reports") props.onOpenPage("more");
          else if (tab.open !== null) props.onOpenList(tab.open);
        }}
      >
        {tabs.map((tab) => (
          <Toggle key={tab.id} value={tab.id}>
            {m(AVALON_MONEY_TAB_LABELS[tab.id])}
          </Toggle>
        ))}
      </ToggleGroup>
    </nav>
  );
}

/** Discoverable shortcuts on Money Overview: Scanned bills, All dates, and Subscriptions. */
function AvalonMoneyShortcuts(
  props: AvalonWorkTarget & {
    readonly ownerLevel: boolean;
    readonly upcomingTotal?: number;
    readonly onDates?: () => void;
  },
) {
  const navigate = useNavigate();
  const canReadBills =
    useAtomValue(avalonClient.billsRead.permissionAtom(props.environmentId)) && props.ownerLevel;
  const datesAllowed = useAtomValue(avalonClient.workDates.permissionAtom(props.environmentId));
  const params = { environmentId: props.environmentId, orgId: props.orgId };
  return (
    <AvalonMoneyGroup title={AVALON_MONEY_HOME.moreInMoney}>
      {canReadBills ? (
        <AvalonMoneyRow
          label={AVALON_BILLS.title}
          onOpen={() =>
            void navigate({ to: AVALON_PLACE_PATH.money, params, search: { bills: true } })
          }
        />
      ) : null}
      {datesAllowed ? (
        <AvalonMoneyRow
          label={AVALON_MONEY.allDates}
          line={
            props.upcomingTotal === undefined
              ? null
              : AVALON_MONEY.upcomingCount(props.upcomingTotal)
          }
          onOpen={() =>
            props.onDates
              ? props.onDates()
              : void navigate({ to: AVALON_PLACE_PATH.money, params, search: { dates: true } })
          }
        />
      ) : null}
      <AvalonMoneyRow
        label={AVALON_SUBSCRIPTIONS.title}
        onOpen={() =>
          void navigate({ to: AVALON_PLACE_PATH.money, params, search: { subscriptions: true } })
        }
      />
    </AvalonMoneyGroup>
  );
}

/** This month and the next 30 days, plus shortcuts to Scanned bills, All dates, and Subscriptions. */
export function AvalonMoneyMonthAndNext(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly summary: AvalonMoneySummary;
    /** Whether the viewer may read the next 30 days (owner level); otherwise it is never asked. */
    readonly outlook: boolean;
    readonly onOpenPage: AvalonOpenMoneyPage;
    readonly onDates?: () => void;
  },
) {
  const outlook = useAvalonOutlook(props, props.outlook).state;
  const month = avalonMonthFold(props.summary);
  return (
    <div className="flex flex-col gap-4">
      <AvalonMoneyGroup title={props.title ?? AVALON_MONEY_HOME.monthAndNext}>
        <AvalonMoneyRow
          label={month.title}
          line={month.line}
          onOpen={() => props.onOpenPage("month")}
        />
        {!props.outlook || outlook._tag === "refused" || outlook._tag === "gone" ? null : (
          <AvalonMoneyRow
            label={AVALON_MONEY_HOME.nextDays}
            line={
              outlook._tag === "ready"
                ? avalonNextDaysLine(outlook.value)
                : outlook._tag === "loading"
                  ? AVALON_MONEY_HOME.loading
                  : null
            }
            onOpen={() => props.onOpenPage("outlook")}
          />
        )}
      </AvalonMoneyGroup>
      <AvalonMoneyShortcuts
        environmentId={props.environmentId}
        orgId={props.orgId}
        ownerLevel={props.outlook}
        upcomingTotal={props.summary.upcomingTotal}
        {...(props.onDates === undefined ? {} : { onDates: props.onDates })}
      />
    </div>
  );
}

/** Reports and shortcuts while the month has nothing to show. */
export function AvalonMoneyMoreRow(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel?: boolean;
    readonly onOpenPage: AvalonOpenMoneyPage;
    readonly onDates?: () => void;
  },
) {
  return (
    <div className="flex flex-col gap-4">
      <AvalonMoneyGroup {...(props.title === undefined ? {} : { title: props.title })}>
        <AvalonMoneyRow
          label={AVALON_MONEY_HOME.moreTitle}
          line={AVALON_MONEY_HOME.setup}
          onOpen={() => props.onOpenPage("more")}
        />
      </AvalonMoneyGroup>
      <AvalonMoneyShortcuts
        environmentId={props.environmentId}
        orgId={props.orgId}
        ownerLevel={props.ownerLevel ?? true}
        {...(props.onDates === undefined ? {} : { onDates: props.onDates })}
      />
    </div>
  );
}
