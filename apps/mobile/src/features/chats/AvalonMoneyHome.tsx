import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { AVALON_BILLS } from "@t3tools/client-runtime/avalon/avalonBills";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_BANK } from "@t3tools/client-runtime/avalon/avalonLists";
import type { AvalonAttentionRow } from "@t3tools/client-runtime/avalon/avalonAttention";
import {
  AVALON_MONEY,
  type AvalonListOpen,
  type AvalonMoneyView,
} from "@t3tools/client-runtime/avalon/avalonMoney";
import { AVALON_SUBSCRIPTIONS } from "@t3tools/client-runtime/avalon/avalonSubscriptions";
import { avalonOutlookView } from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import { avalonNow } from "@t3tools/client-runtime/avalon/avalonNow";
import {
  AVALON_MONEY_HOME,
  AVALON_MONEY_HOME_COPY,
  avalonLookItems,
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
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AvalonStatusChip } from "./components/AvalonStatusChip";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import {
  AvalonMoneyHeroSkeleton,
  AvalonSkeletonBlock,
  AvalonSkeletonStatus,
} from "./components/AvalonSkeletons";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { AvalonPartnersToName } from "./AvalonMoneyAnswers";
import { AvalonMoneyLedgerChips } from "./AvalonMoneyLedgers";
import { avalonClient } from "./state/avalonClient";
import { useAvalonAskAgent, useAvalonRates } from "./state/useAvalonMoney";
import { useAvalonCash, useAvalonOutlook } from "./state/useAvalonMoneyAnswers";
import { useAvalonHostAt } from "./state/useAvalonHost";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

/** The pages Money's home opens, each one tap away. */
export type AvalonMoneyPageName = "bank" | "month" | "outlook" | "look" | "setup" | "entries";

export type AvalonMoneyPageParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly page: AvalonMoneyPageName;
  /** For `entries`: the figure ID and display label, separated by a new line. */
  readonly figure?: string;
};

export function useAvalonOpenMoneyPage(target: AvalonWorkTarget) {
  const navigation = useNavigation();
  return (page: AvalonMoneyPageName, figure?: string) =>
    navigation.navigate("AvalonMoneyPage", {
      environmentId: String(target.environmentId),
      orgId: String(target.orgId),
      page,
      ...(figure === undefined ? {} : { figure }),
    });
}

const Chevron = () => (
  <SymbolView
    name="chevron.right"
    size={13}
    tintColorClassName="accent-icon-muted"
    type="monochrome"
  />
);

/**
 * A row with its name and line on the left and its exact amounts on the right. The amounts never
 * shrink or cut; the name takes the squeeze, and the line wraps so a status word is never cut.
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
  readonly onPress?: (() => void) | null;
}) {
  const grows = useAvalonTextGrows();
  const onPress = props.onPress ?? null;
  const amounts = props.amounts ?? [];
  const line = props.line ?? null;
  return (
    <RowPressable
      accessibilityRole={onPress === null ? "text" : "button"}
      accessibilityLabel={[props.label, line, props.late ?? null, ...amounts, props.about ?? null]
        .filter((part) => part !== null && part !== "")
        .join(". ")}
      disabled={onPress === null}
      onPress={onPress ?? undefined}
      className={cn(
        "min-h-11 bg-grouped-card px-4 py-2.5",
        grows ? "gap-1" : "flex-row items-center gap-3",
      )}
    >
      <View className={cn("gap-1", !grows && "min-w-0 flex-1")}>
        <Text textRole="body" numberOfLines={avalonLines(1, grows)} className="text-foreground">
          {props.label}
        </Text>
        {line === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        )}
        {props.late != null || props.look ? (
          <View className="flex-row flex-wrap items-center gap-1.5 pt-0.5">
            {props.late == null ? null : (
              <View className="rounded-full bg-danger/15 px-2 py-0.5">
                <Text textRole="caption" className="font-t3-medium text-danger-foreground">
                  {props.late}
                </Text>
              </View>
            )}
            {props.look ? (
              <AvalonStatusChip tone="warning" label={AVALON_MONEY_HOME.needsReview} />
            ) : null}
          </View>
        ) : null}
      </View>
      {amounts.length === 0 && onPress === null ? null : (
        <View className={cn("flex-row items-center gap-2", !grows && "shrink-0")}>
          <View className={grows ? "items-start" : "items-end"}>
            {amounts.map((amount) => (
              <Text key={amount} textRole="body" className="tabular-nums text-foreground">
                {amount}
              </Text>
            ))}
            {props.about == null ? null : (
              <Text textRole="footnote" className="tabular-nums text-foreground-muted">
                {props.about}
              </Text>
            )}
          </View>
          {onPress === null || grows ? null : <Chevron />}
        </View>
      )}
    </RowPressable>
  );
}

function Plain(props: { readonly children: string }) {
  return (
    <Text textRole="body" className="bg-grouped-card px-4 py-3 text-foreground-muted">
      {props.children}
    </Text>
  );
}

/** One currency's figure: the bank's own, or a labelled estimate, with where it came from. */
export function AvalonHeroFigure(props: {
  readonly figure: AvalonBankFigureView;
  readonly first: boolean;
}) {
  const { figure } = props;
  return (
    <View className="gap-0.5">
      {figure.amount === null ? null : (
        <Text
          textRole={figure.large && props.first ? "largeTitle" : "title"}
          selectable
          className="font-t3-bold tabular-nums text-foreground"
        >
          {figure.amount}
        </Text>
      )}
      <Text
        textRole="footnote"
        className={
          figure.basis === "withheld" ? "text-warning-foreground" : "text-foreground-muted"
        }
      >
        {figure.source}
      </Text>
      {figure.since === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {figure.since}
        </Text>
      )}
    </View>
  );
}

/**
 * In the bank: the bank's own figure first, never with Avalon's records added in. A tap opens what
 * it is made of. Absent for whoever can't read the bank, as before.
 */
export function AvalonMoneyBank(
  props: AvalonWorkTarget & {
    readonly ownerLevel: boolean;
    readonly onOpen: () => void;
    readonly title?: string | undefined;
    readonly slot?: string | undefined;
    readonly unreadOnly?: boolean;
    /** Another button is the page's one primary action: these stay text buttons. */
    readonly quiet?: boolean;
  },
) {
  const now = new Date(useNowMinuteMs());
  // The bank is the owner level's (`avalon.work.cash`): decided before the first draw, so no heading
  // flashes for a teammate while the host's refusal is on its way, and the read is never sent.
  const { ownerLevel } = props;
  const { state, refresh } = useAvalonCash(props, ownerLevel);
  const rates = useAvalonRates(props);
  const title = props.title ?? AVALON_MONEY_HOME.bank;
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  if (!ownerLevel || state._tag === "refused" || state._tag === "gone") return null;
  if (avalonWorkReadUnreachable(state, link)) return null;
  if (
    props.unreadOnly &&
    state._tag === "ready" &&
    avalonBankHero(state.value, now, rates?.home ?? null).state !== "notRead"
  )
    return null;
  if (props.slot === "bankAlerts" || props.slot === "bankStatement") {
    // A setup-only Space never goes blank: a slow balance holds the place, a failed one keeps the action.
    if (props.unreadOnly && state._tag === "loading")
      return (
        <AvalonSkeletonStatus label={AVALON_MONEY_HOME.loading}>
          <AvalonSkeletonBlock className="h-11 w-full rounded-full" />
        </AvalonSkeletonStatus>
      );
    return <AvalonBankSetup {...props} action={props.slot} />;
  }
  const heading = (estimate: boolean) => (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
        {title}
      </Text>
      {estimate ? <AvalonStatusChip tone="warning" label={AVALON_MONEY_HOME.estimate} /> : null}
    </View>
  );
  if (state._tag === "loading")
    return (
      <View className="gap-2">
        <View className="px-2">{heading(false)}</View>
        <AvalonSkeletonStatus label={AVALON_MONEY_HOME.loading}>
          <AvalonMoneyHeroSkeleton heroOnly />
        </AvalonSkeletonStatus>
      </View>
    );
  if (state._tag !== "ready")
    return (
      <View className="gap-2">
        <View className="px-2">{heading(false)}</View>
        <ListSection>
          <AvalonLoadFailedRow
            title={AVALON_MONEY_HOME.loadFailed}
            cause={state._tag === "failed" ? state.cause : null}
            onRetry={refresh}
          />
        </ListSection>
      </View>
    );
  const hero = avalonBankHero(state.value, now, rates?.home ?? null);
  if (hero.state === "notRead") {
    return (
      <View className="gap-3 px-2">
        <View className="gap-0.5">
          {heading(false)}
          <Text textRole="title" className="font-t3-bold text-foreground-muted">
            {AVALON_MONEY_HOME.notRead}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {AVALON_MONEY_HOME.notReadDetail}
          </Text>
        </View>
        {props.slot === undefined ? <AvalonBankSetup {...props} /> : null}
      </View>
    );
  }
  const estimate = hero.figures.some((one) => one.basis === "estimate");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        estimate ? AVALON_MONEY_HOME.estimate : null,
        ...hero.figures.flatMap((one) => [one.amount, one.source, one.since]),
      ]
        .filter((part) => part !== null)
        .join(". ")}
      accessibilityHint="Shows where the figure comes from"
      onPress={props.onOpen}
      className="gap-2 px-2 active:opacity-60"
    >
      {heading(estimate)}
      {hero.figures.map((figure, index) => (
        <AvalonHeroFigure key={figure.id} figure={figure} first={index === 0} />
      ))}
    </Pressable>
  );
}

/** Whether the bank's balance is read, after which a `bankUnread` setup slot is no longer shown. */
export function useAvalonBankRead(target: AvalonWorkTarget, enabled: boolean) {
  const { state } = useAvalonCash(target, enabled);
  return (
    enabled && state._tag === "ready" && avalonBankHero(state.value, avalonNow()).state === "read"
  );
}

/**
 * Separate Space actions use the same agent draft as an unread bank, and Money's set-up action
 * for alerts: the sender list, where approved senders are managed and new ones added.
 */
function AvalonBankSetup(
  props: AvalonWorkTarget & {
    readonly action?: "bankAlerts" | "bankStatement";
    readonly title?: string | undefined;
    readonly quiet?: boolean;
  },
) {
  const agent = useAvalonAskAgent(props, "money");
  const navigation = useNavigation();
  const canAlerts = useAtomValue(
    (props.action === "bankAlerts"
      ? avalonClient.bankSendersList
      : avalonClient.bankSendersAdd
    ).permissionAtom(props.environmentId),
  );
  const base = { environmentId: String(props.environmentId), orgId: String(props.orgId) };
  const alerts =
    canAlerts && props.action !== "bankStatement"
      ? () =>
          props.action === "bankAlerts"
            ? navigation.navigate("AvalonCompany", { ...base, section: "bankAlerts" })
            : navigation.navigate("AvalonBankSenderAdd", base)
      : null;
  const statement =
    agent === null || props.action === "bankAlerts"
      ? null
      : () => agent.ask(AVALON_BANK.uploadMessage);
  return (
    <>
      {alerts === null ? null : (
        <Button
          tone={props.quiet ? "text" : "primary"}
          fullWidth
          label={props.title ?? AVALON_MONEY_HOME.turnOnAlerts}
          onPress={alerts}
        />
      )}
      {statement === null ? null : (
        <Button
          tone={alerts === null && !props.quiet ? "primary" : "text"}
          fullWidth
          label={
            props.title ?? (alerts === null ? AVALON_BANK.upload : AVALON_MONEY_HOME.sendStatement)
          }
          onPress={statement}
        />
      )}
    </>
  );
}

/** The bank's newest lines with what each was, five at most; All opens the whole list. */
export function AvalonMoneyRecent(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel: boolean;
    readonly onOpenList: (open: AvalonListOpen) => void;
  },
) {
  const now = new Date(useNowMinuteMs());
  const navigation = useNavigation();
  const { ownerLevel } = props;
  const { state } = useAvalonCash(props, ownerLevel);
  if (!ownerLevel || state._tag !== "ready") return null;
  const view = avalonRecentView(state.value, now);
  if (view === null) return null;
  const { all } = view;
  return (
    <ListSection
      title={props.title ?? view.title}
      {...(all === null
        ? {}
        : {
            trailing: (
              <Button
                tone="text"
                size="compact"
                label={AVALON_MONEY_HOME.all}
                accessibilityLabel={`${AVALON_MONEY_HOME.all}: ${props.title ?? view.title}`}
                onPress={() => props.onOpenList(all)}
              />
            ),
          })}
    >
      {view.rows.map((row) => (
        <AvalonMoneyRow
          key={row.key}
          label={row.title}
          line={row.line}
          look={row.look}
          amounts={[row.amount]}
          onPress={() => navigation.navigate("AvalonWorkItem", { ...props, task: row.key })}
        />
      ))}
    </ListSection>
  );
}

/** Clients owe you, with overdue inside it in red, then You owe; one quiet line with neither. */
export function AvalonMoneyOwed(props: {
  readonly title?: string | undefined;
  readonly summary: AvalonMoneySummary;
  readonly lists: ReadonlyArray<AvalonListDefinition>;
  readonly invoicesOn: boolean;
  readonly onOpenList: (open: AvalonListOpen) => void;
  readonly onOpenEntry: (key: AvalonRecordKey) => void;
}) {
  const rows = avalonOwedRows(props.summary, props.lists, props.invoicesOn);
  return (
    <ListSection title={props.title ?? AVALON_MONEY_HOME.owed}>
      {rows.length === 0 ? (
        <Plain>{AVALON_MONEY_HOME.nothingOwed}</Plain>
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
              onPress={
                entry !== null
                  ? () => props.onOpenEntry(entry)
                  : open === null
                    ? null
                    : () => props.onOpenList(open)
              }
            />
          );
        })
      )}
    </ListSection>
  );
}

/** Who is owed and who holds company money; absent when everyone is even. */
export function AvalonMoneyPartners(
  props: AvalonWorkTarget & { readonly title?: string | undefined; readonly ownerLevel: boolean },
) {
  const now = new Date(useNowMinuteMs());
  // Cash and the outlook are the owner level's, as the host has it: never asked for by anyone else.
  const { ownerLevel } = props;
  const cash = useAvalonCash(props, ownerLevel).state;
  const outlook = useAvalonOutlook(props, ownerLevel).state;
  const rates = useAvalonRates(props);
  const openPage = useAvalonOpenMoneyPage(props);
  const rows = ownerLevel && cash._tag === "ready" ? avalonPartnerRows(cash.value) : [];
  const toName =
    ownerLevel && outlook._tag === "ready" ? avalonOutlookView(outlook.value, rates, now) : null;
  const unnamed = toName === null ? 0 : toName.partners.length + toName.unsaid.length;
  if (rows.length + unnamed === 0) return null;
  return (
    <ListSection title={props.title ?? AVALON_MONEY_HOME.partners}>
      {rows.map((row) => (
        <AvalonMoneyRow
          key={row.id}
          label={row.title}
          line={row.line}
          amounts={row.amounts}
          onPress={() => openPage("entries", row.figure)}
        />
      ))}
      {toName === null ? null : (
        <AvalonPartnersToName
          {...props}
          seq={null}
          rates={rates}
          rows={toName.partners}
          unsaid={toName.unsaid}
        />
      )}
    </ListSection>
  );
}

function OpenRow(props: {
  readonly title: string;
  readonly line: string | null;
  readonly onPress: () => void;
}) {
  const grows = useAvalonTextGrows();
  return (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={[props.title, props.line].filter((part) => part !== null).join(". ")}
      onPress={props.onPress}
      className="min-h-11 flex-row items-center gap-3 bg-grouped-card px-4 py-2.5"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          textRole="body"
          numberOfLines={avalonLines(1, grows)}
          className="font-t3-medium text-foreground"
        >
          {props.title}
        </Text>
        {props.line === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {props.line}
          </Text>
        )}
      </View>
      <Chevron />
    </RowPressable>
  );
}

/** Discoverable shortcuts on Money Overview: Scanned bills, All dates, and Subscriptions. */
function AvalonMoneyShortcuts(
  props: AvalonWorkTarget & { readonly ownerLevel: boolean; readonly upcomingTotal?: number },
) {
  const navigation = useNavigation();
  const canReadBills =
    useAtomValue(avalonClient.billsRead.permissionAtom(props.environmentId)) && props.ownerLevel;
  const datesAllowed = useAtomValue(avalonClient.workDates.permissionAtom(props.environmentId));
  const base = {
    environmentId: String(props.environmentId),
    orgId: String(props.orgId),
  };
  return (
    <ListSection title={AVALON_MONEY_HOME.moreInMoney}>
      {canReadBills ? (
        <OpenRow
          title={AVALON_BILLS.title}
          line={null}
          onPress={() => navigation.navigate("AvalonBills", base)}
        />
      ) : null}
      {datesAllowed ? (
        <OpenRow
          title={AVALON_MONEY.allDates}
          line={
            props.upcomingTotal === undefined
              ? null
              : AVALON_MONEY.upcomingCount(props.upcomingTotal)
          }
          onPress={() => navigation.navigate("AvalonDates", props)}
        />
      ) : null}
      <OpenRow
        title={AVALON_SUBSCRIPTIONS.title}
        line={null}
        onPress={() => navigation.navigate("AvalonSubscriptions", base)}
      />
    </ListSection>
  );
}

/** This month and the next 30 days, plus shortcuts to Scanned bills, All dates, and Subscriptions. */
export function AvalonMoneyFolds(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel: boolean;
    readonly summary: AvalonMoneySummary;
  },
) {
  const openPage = useAvalonOpenMoneyPage(props);
  // The next 30 days is the owner level's (`avalon.work.outlook`): no "Loading…" for anyone else.
  const { ownerLevel } = props;
  const outlook = useAvalonOutlook(props, ownerLevel).state;
  const month = avalonMonthFold(props.summary);
  return (
    <View className="gap-4">
      <ListSection title={props.title}>
        <OpenRow title={month.title} line={month.line} onPress={() => openPage("month")} />
        {!ownerLevel || outlook._tag === "refused" || outlook._tag === "gone" ? null : (
          <OpenRow
            title={AVALON_MONEY_HOME.nextDays}
            line={
              outlook._tag === "ready"
                ? avalonNextDaysLine(outlook.value)
                : outlook._tag === "loading"
                  ? AVALON_MONEY_HOME.loading
                  : null
            }
            onPress={() => openPage("outlook")}
          />
        )}
      </ListSection>
      <AvalonMoneyShortcuts
        environmentId={props.environmentId}
        orgId={props.orgId}
        ownerLevel={ownerLevel}
        upcomingTotal={props.summary.upcomingTotal}
      />
    </View>
  );
}

/** Reports and shortcuts while the month has nothing to show. */
export function AvalonMoneySetupRow(
  props: AvalonWorkTarget & { readonly title?: string | undefined; readonly ownerLevel?: boolean },
) {
  const openPage = useAvalonOpenMoneyPage(props);
  return (
    <View className="gap-4">
      <ListSection title={props.title}>
        <OpenRow
          title={AVALON_MONEY_HOME.moreTitle}
          line={AVALON_MONEY_HOME.setup}
          onPress={() => openPage("setup")}
        />
      </ListSection>
      <AvalonMoneyShortcuts
        environmentId={props.environmentId}
        orgId={props.orgId}
        ownerLevel={props.ownerLevel ?? true}
      />
    </View>
  );
}

/**
 * To look at, on the home itself: the first three things, each opening its entry, and See all for
 * the page when there are more. Absent when there is nothing.
 */
export function AvalonMoneyLook(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly summary: AvalonMoneySummary;
    readonly facts: ReadonlyArray<AvalonAttentionRow>;
    readonly suggested: AvalonMoneyView["suggested"];
    readonly onOpenEntry: (key: AvalonRecordKey) => void;
  },
) {
  const m = useMessages();
  const openPage = useAvalonOpenMoneyPage(props);
  const { rows, more } = avalonLookItems({
    facts: props.facts,
    summary: props.summary,
    suggested: props.suggested,
  });
  if (rows.length === 0) return null;
  return (
    <ListSection title={props.title ?? AVALON_MONEY_HOME.toLook}>
      {rows.map((row) => {
        const { key } = row;
        return (
          <AvalonMoneyRow
            key={row.id}
            label={row.title}
            line={row.line}
            look={row.urgent}
            amounts={row.amount === null ? [] : [row.amount]}
            onPress={key === null ? () => openPage("look") : () => props.onOpenEntry(key)}
          />
        );
      })}
      {more ? (
        <ListActionRow label={m(AVALON_MONEY_HOME_COPY.seeAll)} onPress={() => openPage("look")} />
      ) : null}
    </ListSection>
  );
}

/** Money's daily ledgers, a tap from its home: Overview (here), each list this viewer has, Reports. */
export function AvalonMoneyLedgers(
  props: AvalonWorkTarget & {
    readonly title?: string | undefined;
    readonly lists: ReadonlyArray<AvalonListDefinition>;
    readonly invoicesOn: boolean;
    readonly onOpenList: (open: AvalonListOpen) => void;
  },
) {
  const openPage = useAvalonOpenMoneyPage(props);
  return (
    <AvalonMoneyLedgerChips
      title={props.title}
      lists={props.lists}
      invoicesOn={props.invoicesOn}
      onOpenList={props.onOpenList}
      onReports={() => openPage("setup")}
    />
  );
}
