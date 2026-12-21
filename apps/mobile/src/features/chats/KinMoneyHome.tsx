import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { KIN_BILLS } from "@t3tools/client-runtime/kin/kinBills";
import { kinHostLink } from "@t3tools/client-runtime/kin/kinHost";
import { KIN_BANK } from "@t3tools/client-runtime/kin/kinLists";
import type { KinAttentionRow } from "@t3tools/client-runtime/kin/kinAttention";
import {
  KIN_MONEY,
  type KinListOpen,
  type KinMoneyView,
} from "@t3tools/client-runtime/kin/kinMoney";
import { KIN_SUBSCRIPTIONS } from "@t3tools/client-runtime/kin/kinSubscriptions";
import { kinOutlookView } from "@t3tools/client-runtime/kin/kinMoneyAnswers";
import { kinNow } from "@t3tools/client-runtime/kin/kinNow";
import {
  KIN_MONEY_HOME,
  KIN_MONEY_HOME_COPY,
  kinLookItems,
  kinBankHero,
  kinMonthFold,
  kinNextDaysLine,
  kinOwedRows,
  kinPartnerRows,
  kinRecentView,
  type KinBankFigureView,
} from "@t3tools/client-runtime/kin/kinMoneyHome";
import { kinWorkReadUnreachable } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinListDefinition, KinMoneySummary, KinRecordKey } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { KinStatusChip } from "./components/KinStatusChip";
import { ListSection } from "../../components/ui/ListSection";
import { RowPressable } from "../../components/ui/RowPressable";
import { useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { KinLoadFailedRow } from "./components/KinLoadFailed";
import {
  KinMoneyHeroSkeleton,
  KinSkeletonBlock,
  KinSkeletonStatus,
} from "./components/KinSkeletons";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { KinPartnersToName } from "./KinMoneyAnswers";
import { KinMoneyLedgerChips } from "./KinMoneyLedgers";
import { kinClient } from "./state/kinClient";
import { useKinAskAgent, useKinRates } from "./state/useKinMoney";
import { useKinCash, useKinOutlook } from "./state/useKinMoneyAnswers";
import { useKinHostAt } from "./state/useKinHost";
import type { KinWorkTarget } from "./state/useKinWork";

/** The pages Money's home opens, each one tap away. */
export type KinMoneyPageName = "bank" | "month" | "outlook" | "look" | "setup" | "entries";

export type KinMoneyPageParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly page: KinMoneyPageName;
  /** For `entries`: the figure ID and display label, separated by a new line. */
  readonly figure?: string;
};

export function useKinOpenMoneyPage(target: KinWorkTarget) {
  const navigation = useNavigation();
  return (page: KinMoneyPageName, figure?: string) =>
    navigation.navigate("KinMoneyPage", {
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
export function KinMoneyRow(props: {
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
  const grows = useKinTextGrows();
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
        <Text textRole="body" numberOfLines={kinLines(1, grows)} className="text-foreground">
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
              <KinStatusChip tone="warning" label={KIN_MONEY_HOME.needsReview} />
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
export function KinHeroFigure(props: {
  readonly figure: KinBankFigureView;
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
 * In the bank: the bank's own figure first, never with Kin's records added in. A tap opens what
 * it is made of. Absent for whoever can't read the bank, as before.
 */
export function KinMoneyBank(
  props: KinWorkTarget & {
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
  // The bank is the owner level's (`kin.work.cash`): decided before the first draw, so no heading
  // flashes for a teammate while the host's refusal is on its way, and the read is never sent.
  const { ownerLevel } = props;
  const { state, refresh } = useKinCash(props, ownerLevel);
  const rates = useKinRates(props);
  const title = props.title ?? KIN_MONEY_HOME.bank;
  const link = kinHostLink(useKinHostAt(props.environmentId));
  if (!ownerLevel || state._tag === "refused" || state._tag === "gone") return null;
  if (kinWorkReadUnreachable(state, link)) return null;
  if (
    props.unreadOnly &&
    state._tag === "ready" &&
    kinBankHero(state.value, now, rates?.home ?? null).state !== "notRead"
  )
    return null;
  if (props.slot === "bankAlerts" || props.slot === "bankStatement") {
    // A setup-only Space never goes blank: a slow balance holds the place, a failed one keeps the action.
    if (props.unreadOnly && state._tag === "loading")
      return (
        <KinSkeletonStatus label={KIN_MONEY_HOME.loading}>
          <KinSkeletonBlock className="h-11 w-full rounded-full" />
        </KinSkeletonStatus>
      );
    return <KinBankSetup {...props} action={props.slot} />;
  }
  const heading = (estimate: boolean) => (
    <View className="flex-row flex-wrap items-center gap-2">
      <Text textRole="footnote" className="shrink font-t3-medium text-foreground-muted">
        {title}
      </Text>
      {estimate ? <KinStatusChip tone="warning" label={KIN_MONEY_HOME.estimate} /> : null}
    </View>
  );
  if (state._tag === "loading")
    return (
      <View className="gap-2">
        <View className="px-2">{heading(false)}</View>
        <KinSkeletonStatus label={KIN_MONEY_HOME.loading}>
          <KinMoneyHeroSkeleton heroOnly />
        </KinSkeletonStatus>
      </View>
    );
  if (state._tag !== "ready")
    return (
      <View className="gap-2">
        <View className="px-2">{heading(false)}</View>
        <ListSection>
          <KinLoadFailedRow
            title={KIN_MONEY_HOME.loadFailed}
            cause={state._tag === "failed" ? state.cause : null}
            onRetry={refresh}
          />
        </ListSection>
      </View>
    );
  const hero = kinBankHero(state.value, now, rates?.home ?? null);
  if (hero.state === "notRead") {
    return (
      <View className="gap-3 px-2">
        <View className="gap-0.5">
          {heading(false)}
          <Text textRole="title" className="font-t3-bold text-foreground-muted">
            {KIN_MONEY_HOME.notRead}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {KIN_MONEY_HOME.notReadDetail}
          </Text>
        </View>
        {props.slot === undefined ? <KinBankSetup {...props} /> : null}
      </View>
    );
  }
  const estimate = hero.figures.some((one) => one.basis === "estimate");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        estimate ? KIN_MONEY_HOME.estimate : null,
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
        <KinHeroFigure key={figure.id} figure={figure} first={index === 0} />
      ))}
    </Pressable>
  );
}

/** Whether the bank's balance is read, after which a `bankUnread` setup slot is no longer shown. */
export function useKinBankRead(target: KinWorkTarget, enabled: boolean) {
  const { state } = useKinCash(target, enabled);
  return enabled && state._tag === "ready" && kinBankHero(state.value, kinNow()).state === "read";
}

/**
 * Separate Space actions use the same agent draft as an unread bank, and Money's set-up action
 * for alerts: the sender list, where approved senders are managed and new ones added.
 */
function KinBankSetup(
  props: KinWorkTarget & {
    readonly action?: "bankAlerts" | "bankStatement";
    readonly title?: string | undefined;
    readonly quiet?: boolean;
  },
) {
  const agent = useKinAskAgent(props, "money");
  const navigation = useNavigation();
  const canAlerts = useAtomValue(
    (props.action === "bankAlerts"
      ? kinClient.bankSendersList
      : kinClient.bankSendersAdd
    ).permissionAtom(props.environmentId),
  );
  const base = { environmentId: String(props.environmentId), orgId: String(props.orgId) };
  const alerts =
    canAlerts && props.action !== "bankStatement"
      ? () =>
          props.action === "bankAlerts"
            ? navigation.navigate("KinCompany", { ...base, section: "bankAlerts" })
            : navigation.navigate("KinBankSenderAdd", base)
      : null;
  const statement =
    agent === null || props.action === "bankAlerts"
      ? null
      : () => agent.ask(KIN_BANK.uploadMessage);
  return (
    <>
      {alerts === null ? null : (
        <Button
          tone={props.quiet ? "text" : "primary"}
          fullWidth
          label={props.title ?? KIN_MONEY_HOME.turnOnAlerts}
          onPress={alerts}
        />
      )}
      {statement === null ? null : (
        <Button
          tone={alerts === null && !props.quiet ? "primary" : "text"}
          fullWidth
          label={props.title ?? (alerts === null ? KIN_BANK.upload : KIN_MONEY_HOME.sendStatement)}
          onPress={statement}
        />
      )}
    </>
  );
}

/** The bank's newest lines with what each was, five at most; All opens the whole list. */
export function KinMoneyRecent(
  props: KinWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel: boolean;
    readonly onOpenList: (open: KinListOpen) => void;
  },
) {
  const now = new Date(useNowMinuteMs());
  const navigation = useNavigation();
  const { ownerLevel } = props;
  const { state } = useKinCash(props, ownerLevel);
  if (!ownerLevel || state._tag !== "ready") return null;
  const view = kinRecentView(state.value, now);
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
                label={KIN_MONEY_HOME.all}
                accessibilityLabel={`${KIN_MONEY_HOME.all}: ${props.title ?? view.title}`}
                onPress={() => props.onOpenList(all)}
              />
            ),
          })}
    >
      {view.rows.map((row) => (
        <KinMoneyRow
          key={row.key}
          label={row.title}
          line={row.line}
          look={row.look}
          amounts={[row.amount]}
          onPress={() => navigation.navigate("KinWorkItem", { ...props, task: row.key })}
        />
      ))}
    </ListSection>
  );
}

/** Clients owe you, with overdue inside it in red, then You owe; one quiet line with neither. */
export function KinMoneyOwed(props: {
  readonly title?: string | undefined;
  readonly summary: KinMoneySummary;
  readonly lists: ReadonlyArray<KinListDefinition>;
  readonly invoicesOn: boolean;
  readonly onOpenList: (open: KinListOpen) => void;
  readonly onOpenEntry: (key: KinRecordKey) => void;
}) {
  const rows = kinOwedRows(props.summary, props.lists, props.invoicesOn);
  return (
    <ListSection title={props.title ?? KIN_MONEY_HOME.owed}>
      {rows.length === 0 ? (
        <Plain>{KIN_MONEY_HOME.nothingOwed}</Plain>
      ) : (
        rows.map((row) => {
          const { open, entry } = row;
          return (
            <KinMoneyRow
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
export function KinMoneyPartners(
  props: KinWorkTarget & { readonly title?: string | undefined; readonly ownerLevel: boolean },
) {
  const now = new Date(useNowMinuteMs());
  // Cash and the outlook are the owner level's, as the host has it: never asked for by anyone else.
  const { ownerLevel } = props;
  const cash = useKinCash(props, ownerLevel).state;
  const outlook = useKinOutlook(props, ownerLevel).state;
  const rates = useKinRates(props);
  const openPage = useKinOpenMoneyPage(props);
  const rows = ownerLevel && cash._tag === "ready" ? kinPartnerRows(cash.value) : [];
  const toName =
    ownerLevel && outlook._tag === "ready" ? kinOutlookView(outlook.value, rates, now) : null;
  const unnamed = toName === null ? 0 : toName.partners.length + toName.unsaid.length;
  if (rows.length + unnamed === 0) return null;
  return (
    <ListSection title={props.title ?? KIN_MONEY_HOME.partners}>
      {rows.map((row) => (
        <KinMoneyRow
          key={row.id}
          label={row.title}
          line={row.line}
          amounts={row.amounts}
          onPress={() => openPage("entries", row.figure)}
        />
      ))}
      {toName === null ? null : (
        <KinPartnersToName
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
  const grows = useKinTextGrows();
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
          numberOfLines={kinLines(1, grows)}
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
function KinMoneyShortcuts(
  props: KinWorkTarget & { readonly ownerLevel: boolean; readonly upcomingTotal?: number },
) {
  const navigation = useNavigation();
  const canReadBills =
    useAtomValue(kinClient.billsRead.permissionAtom(props.environmentId)) && props.ownerLevel;
  const datesAllowed = useAtomValue(kinClient.workDates.permissionAtom(props.environmentId));
  const base = {
    environmentId: String(props.environmentId),
    orgId: String(props.orgId),
  };
  return (
    <ListSection title={KIN_MONEY_HOME.moreInMoney}>
      {canReadBills ? (
        <OpenRow
          title={KIN_BILLS.title}
          line={null}
          onPress={() => navigation.navigate("KinBills", base)}
        />
      ) : null}
      {datesAllowed ? (
        <OpenRow
          title={KIN_MONEY.allDates}
          line={
            props.upcomingTotal === undefined ? null : KIN_MONEY.upcomingCount(props.upcomingTotal)
          }
          onPress={() => navigation.navigate("KinDates", props)}
        />
      ) : null}
      <OpenRow
        title={KIN_SUBSCRIPTIONS.title}
        line={null}
        onPress={() => navigation.navigate("KinSubscriptions", base)}
      />
    </ListSection>
  );
}

/** This month and the next 30 days, plus shortcuts to Scanned bills, All dates, and Subscriptions. */
export function KinMoneyFolds(
  props: KinWorkTarget & {
    readonly title?: string | undefined;
    readonly ownerLevel: boolean;
    readonly summary: KinMoneySummary;
  },
) {
  const openPage = useKinOpenMoneyPage(props);
  // The next 30 days is the owner level's (`kin.work.outlook`): no "Loading…" for anyone else.
  const { ownerLevel } = props;
  const outlook = useKinOutlook(props, ownerLevel).state;
  const month = kinMonthFold(props.summary);
  return (
    <View className="gap-4">
      <ListSection title={props.title}>
        <OpenRow title={month.title} line={month.line} onPress={() => openPage("month")} />
        {!ownerLevel || outlook._tag === "refused" || outlook._tag === "gone" ? null : (
          <OpenRow
            title={KIN_MONEY_HOME.nextDays}
            line={
              outlook._tag === "ready"
                ? kinNextDaysLine(outlook.value)
                : outlook._tag === "loading"
                  ? KIN_MONEY_HOME.loading
                  : null
            }
            onPress={() => openPage("outlook")}
          />
        )}
      </ListSection>
      <KinMoneyShortcuts
        environmentId={props.environmentId}
        orgId={props.orgId}
        ownerLevel={ownerLevel}
        upcomingTotal={props.summary.upcomingTotal}
      />
    </View>
  );
}

/** Reports and shortcuts while the month has nothing to show. */
export function KinMoneySetupRow(
  props: KinWorkTarget & { readonly title?: string | undefined; readonly ownerLevel?: boolean },
) {
  const openPage = useKinOpenMoneyPage(props);
  return (
    <View className="gap-4">
      <ListSection title={props.title}>
        <OpenRow
          title={KIN_MONEY_HOME.moreTitle}
          line={KIN_MONEY_HOME.setup}
          onPress={() => openPage("setup")}
        />
      </ListSection>
      <KinMoneyShortcuts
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
export function KinMoneyLook(
  props: KinWorkTarget & {
    readonly title?: string | undefined;
    readonly summary: KinMoneySummary;
    readonly facts: ReadonlyArray<KinAttentionRow>;
    readonly suggested: KinMoneyView["suggested"];
    readonly onOpenEntry: (key: KinRecordKey) => void;
  },
) {
  const m = useMessages();
  const openPage = useKinOpenMoneyPage(props);
  const { rows, more } = kinLookItems({
    facts: props.facts,
    summary: props.summary,
    suggested: props.suggested,
  });
  if (rows.length === 0) return null;
  return (
    <ListSection title={props.title ?? KIN_MONEY_HOME.toLook}>
      {rows.map((row) => {
        const { key } = row;
        return (
          <KinMoneyRow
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
        <ListActionRow label={m(KIN_MONEY_HOME_COPY.seeAll)} onPress={() => openPage("look")} />
      ) : null}
    </ListSection>
  );
}

/** Money's daily ledgers, a tap from its home: Overview (here), each list this viewer has, Reports. */
export function KinMoneyLedgers(
  props: KinWorkTarget & {
    readonly title?: string | undefined;
    readonly lists: ReadonlyArray<KinListDefinition>;
    readonly invoicesOn: boolean;
    readonly onOpenList: (open: KinListOpen) => void;
  },
) {
  const openPage = useKinOpenMoneyPage(props);
  return (
    <KinMoneyLedgerChips
      title={props.title}
      lists={props.lists}
      invoicesOn={props.invoicesOn}
      onOpenList={props.onOpenList}
      onReports={() => openPage("setup")}
    />
  );
}
