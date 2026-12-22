import { useGT, useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonRates } from "@t3tools/client-runtime/avalon/avalonCurrency";
import { avalonHostLink } from "@t3tools/client-runtime/avalon/avalonHost";
import { AVALON_INVOICES, avalonConfirmTotal } from "@t3tools/client-runtime/avalon/avalonInvoices";
import {
  AVALON_LIST_DEFAULT_FILTER,
  avalonCategoryLabel,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY, type AvalonListOpen } from "@t3tools/client-runtime/avalon/avalonMoney";
import { avalonWorkReadUnreachable } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import { avalonListShown } from "@t3tools/client-runtime/avalon/avalonWorkList";
import {
  AVALON_BUDGETS,
  AVALON_EMPTY_LINE,
  AVALON_LINES,
  AVALON_OUTLOOK,
  AVALON_OUTLOOK_MORE,
  AVALON_QUOTES,
  AVALON_QUOTES_LIST,
  avalonBudgetCategoryShown,
  avalonBudgetDraftOf,
  avalonBudgetInput,
  avalonBudgetRemoval,
  avalonBudgetsView,
  avalonOutlookView,
  type AvalonOutlookView,
  avalonQuoteActions,
  avalonQuoteInvoice,
  avalonQuoteRow,
  avalonQuotesSummary,
  avalonBudgetsSummary,
  type AvalonBudgetDraft,
  type AvalonBudgetView,
  type AvalonLineDraft,
  type AvalonOutlookRowView,
  type AvalonQuoteRowView,
} from "@t3tools/client-runtime/avalon/avalonMoneyAnswers";
import type { AvalonLineTax } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  EnvironmentId,
  AvalonMoneyBudget,
  AvalonOrgId,
  AvalonPersonId,
  type AvalonListDefinition,
  type AvalonRecordDetail,
  type AvalonRecordKey,
  type AvalonRecordState,
  AVALON_DEFAULT_HOME_CURRENCY,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";
import type { AvalonMakeStep } from "./avalonMakeStep";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AvalonLoadFailedRow } from "./components/AvalonLoadFailed";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { Notice } from "../../components/ui/Notice";
import { cn } from "../../lib/cn";
import { useNowMinuteMs } from "../../lib/clock";
import { uuidv4 } from "../../lib/uuid";
import {
  AvalonFoldSection,
  AvalonWorkFrame,
  AvalonWorkTextField,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import {
  avalonListsOf,
  useAvalonListEntries,
  useAvalonAskAgent,
  useAvalonLists,
  useAvalonMoneyActions,
  useAvalonRates,
} from "./state/useAvalonMoney";
import {
  useAvalonBudgets,
  useAvalonBudgetSet,
  useAvalonInvoiceFromQuote,
  useAvalonMatchPartner,
  useAvalonOutlook,
} from "./state/useAvalonMoneyAnswers";
import { useAvalonHostAt } from "./state/useAvalonHost";
import {
  useAvalonWorkChoices,
  useAvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonWorkPlacePicker } from "./components/AvalonWorkPlacePicker";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { useAvalonShell } from "./state/useAvalonShell";

const PEEK = 5;
type Section = AvalonWorkTarget & {
  readonly seq: number | null;
  readonly rates: AvalonRates | null;
};

/** A name and its note on the left; one amount and its "about ₹x" on the right. */
function Row(props: {
  readonly label: string;
  readonly note?: string | null;
  readonly late?: boolean;
  readonly amount: string | null;
  readonly estimate?: string | null;
  readonly extra?: ReadonlyArray<string>;
  readonly onPress?: () => void;
  readonly children?: React.ReactNode;
}) {
  const grows = useAvalonTextGrows();
  return (
    <Pressable
      accessibilityRole={props.onPress === undefined ? "text" : "button"}
      accessibilityLabel={[props.label, props.amount, props.note ?? null, ...(props.extra ?? [])]
        .filter((part) => part !== null && part !== "")
        .join(". ")}
      disabled={props.onPress === undefined}
      onPress={props.onPress}
      className="min-h-11 flex-row items-start gap-3 bg-grouped-card px-4 py-2.5 active:opacity-60"
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="body" numberOfLines={avalonLines(1, grows)} className="text-foreground">
          {props.label}
        </Text>
        {props.note == null || props.note === "" ? null : (
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(1, grows)}
            className={props.late ? "text-danger-foreground" : "text-foreground-muted"}
          >
            {props.note}
          </Text>
        )}
        {(props.extra ?? []).map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))}
        {props.children}
      </View>
      {props.amount === null ? null : (
        <View className="items-end">
          <Text textRole="body" className="tabular-nums text-foreground">
            {props.amount}
          </Text>
          {props.estimate == null ? null : (
            <Text textRole="footnote" className="tabular-nums text-foreground-muted">
              {props.estimate}
            </Text>
          )}
        </View>
      )}
    </Pressable>
  );
}

function Plain(props: { readonly children: string; readonly danger?: boolean }) {
  return (
    <Text
      textRole="body"
      className={cn(
        "bg-grouped-card px-4 py-3",
        props.danger ? "text-danger-foreground" : "text-foreground-muted",
      )}
    >
      {props.children}
    </Text>
  );
}

const useOpenEntry = (target: AvalonWorkTarget) => {
  const navigation = useNavigation();
  return (task: AvalonRecordKey) => navigation.navigate("AvalonWorkItem", { ...target, task });
};

function OutlookRows(props: {
  readonly title: string;
  readonly rows: ReadonlyArray<AvalonOutlookRowView>;
  readonly all: boolean;
  readonly more: number;
  readonly onOpen: (key: AvalonRecordKey) => void;
  readonly onMore: () => void;
}) {
  if (props.rows.length === 0 || !props.all) return null;
  return (
    <>
      <Text textRole="footnote" className="bg-grouped-card px-4 pt-2 text-foreground-muted">
        {props.title}
      </Text>
      {props.rows.map((row) => (
        <Row
          key={row.id}
          label={row.title}
          note={row.note}
          amount={row.amount}
          estimate={row.estimate}
          {...(row.key === null ? {} : { onPress: () => props.onOpen(row.key!) })}
        />
      ))}
      {props.all && props.more > 0 ? (
        <ListActionRow label={AVALON_OUTLOOK.more(props.more)} onPress={props.onMore} />
      ) : null}
    </>
  );
}

/** Who the company owes back; one no teammate is matched to yet gets a person picked. */
export function AvalonPartnersToName(
  props: Section & {
    readonly rows: AvalonOutlookView["partners"];
    readonly unsaid: AvalonOutlookView["unsaid"];
  },
) {
  const directory = useAvalonWorkDirectory(
    props,
    props.rows.some((one) => one.match !== null) || props.unsaid.length > 0,
  );
  const matching = useAvalonMatchPartner(props);
  const people = [...directory.names.people].sort((a, b) => a[1].localeCompare(b[1]));
  if (props.rows.length + props.unsaid.length === 0) return null;
  // While one pick saves, the menus open greyed and say so: a second pick is never lost silently.
  const pickable = people.map(([id, name]) => ({
    id,
    title: name,
    attributes: { disabled: matching.busy },
  }));
  const say = (row: AvalonOutlookView["unsaid"][number], event: string) => {
    const [personId, settled] = event.split("\n");
    const name = people.find(([id]) => id === personId)?.[1];
    if (matching.busy || name === undefined || (settled !== "owed" && settled !== "repaid")) return;
    Dialog.confirm({
      title: AVALON_OUTLOOK.sayTitle(row.address),
      message: `${name}: ${settled === "owed" ? AVALON_OUTLOOK.stillOwed : AVALON_OUTLOOK.paidBack}. ${settled === "owed" ? AVALON_OUTLOOK.stillOwedHint : AVALON_OUTLOOK.paidBackHint}`,
      cancelText: AVALON_OUTLOOK.cancel,
      confirmText: AVALON_OUTLOOK.confirm,
      onConfirm: () =>
        void matching.match(row.address, row.seen, AvalonPersonId.make(personId!), settled),
    });
  };
  return (
    <>
      {props.rows.length === 0 ? null : (
        <Text textRole="footnote" className="bg-grouped-card px-4 pt-2 text-foreground-muted">
          {AVALON_OUTLOOK.partners}
        </Text>
      )}
      {props.rows.map((row) =>
        row.match === null ? (
          <ListRowLayout key={row.id} label={row.name} description={row.note} detail={row.amount} />
        ) : (
          <Menu
            key={row.id}
            title={AVALON_OUTLOOK.whoIsThis}
            accessibilityRole="button"
            accessibilityLabel={`${row.name}, ${row.amount}. ${AVALON_OUTLOOK.whoIsThis}`}
            actions={pickable}
            onPressAction={({ nativeEvent: { event } }) => {
              if (!matching.busy)
                void matching.match(
                  row.match!.address,
                  row.match!.seen,
                  AvalonPersonId.make(event),
                );
            }}
          >
            <View pointerEvents="none">
              <ListRowLayout
                label={row.name}
                description={`${row.note} · ${matching.busy ? AVALON_OUTLOOK.saving : AVALON_OUTLOOK.whoIsThis}`}
                detail={row.amount}
              />
            </View>
          </Menu>
        ),
      )}
      {props.unsaid.length === 0 ? null : (
        <Text textRole="footnote" className="bg-grouped-card px-4 pt-2 text-foreground-muted">
          {AVALON_OUTLOOK.unsaid}
        </Text>
      )}
      {props.unsaid.map((row) => (
        <Menu
          key={row.address}
          title={AVALON_OUTLOOK.sayWho}
          accessibilityRole="button"
          accessibilityLabel={`${row.address}, ${row.amount}. ${AVALON_OUTLOOK.sayWho}`}
          actions={people.map(([id, name]) => ({
            id,
            title: name,
            attributes: { disabled: matching.busy },
            subactions: (
              [
                ["owed", AVALON_OUTLOOK.stillOwed],
                ["repaid", AVALON_OUTLOOK.paidBack],
              ] as const
            ).map(([settled, title]) => ({ id: `${id}\n${settled}`, title })),
          }))}
          onPressAction={({ nativeEvent: { event } }) => say(row, event)}
        >
          <View pointerEvents="none">
            <ListRowLayout
              label={row.address}
              description={`${row.note} · ${matching.busy ? AVALON_OUTLOOK.saving : AVALON_OUTLOOK.sayWho}`}
              detail={row.amount}
            />
          </View>
        </Menu>
      ))}
      {matching.problem === null ? null : (
        <Text textRole="footnote" className="bg-grouped-card px-4 py-1 text-danger-foreground">
          {matching.problem}
        </Text>
      )}
    </>
  );
}

/** What is expected in and out over the next 30 days, by currency, and runway. */
export function AvalonOutlookSection(
  props: Section & {
    /** False where Money's Partners section already names who is owed. */
    readonly partners?: boolean;
  },
) {
  const now = new Date(useNowMinuteMs());
  const navigation = useNavigation();
  const open = useOpenEntry(props);
  const openMore = (more: AvalonListOpen) =>
    navigation.navigate("AvalonList", {
      environmentId: props.environmentId,
      orgId: props.orgId,
      list: more.list,
      filter: JSON.stringify(more.filter),
    });
  const { state, refresh } = useAvalonOutlook(props, true);
  const [all, setAll] = useState(false);
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  if (state._tag === "refused" || state._tag === "gone") return null;
  if (avalonWorkReadUnreachable(state, link)) return null;
  const view = state._tag === "ready" ? avalonOutlookView(state.value, props.rates, now) : null;
  const longer = view !== null && view.incoming.length + view.outgoing.length > 0;
  return (
    <ListSection title={AVALON_OUTLOOK.title}>
      {state._tag === "loading" ? (
        <Plain>Loading…</Plain>
      ) : view === null ? (
        <AvalonLoadFailedRow
          title={AVALON_OUTLOOK.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      ) : (
        <>
          {view.empty ? (
            <Plain>{AVALON_OUTLOOK.empty}</Plain>
          ) : (
            <View className="flex-row gap-3 bg-grouped-card px-4 py-2.5">
              {(
                [
                  [AVALON_OUTLOOK.comingIn, view.comingIn],
                  [AVALON_OUTLOOK.goingOut, view.goingOut],
                  [AVALON_OUTLOOK.net, view.net],
                ] as const
              ).map(([label, lines]) => (
                <View key={label} className="min-w-0 flex-1 gap-0.5">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {label}
                  </Text>
                  {(lines.length === 0 ? [AVALON_OUTLOOK.nothing] : lines).map((line) => (
                    <View key={line}>
                      <Text textRole="body" className="font-t3-bold tabular-nums text-foreground">
                        {line}
                      </Text>
                      {view.estimates.get(line) === undefined ? null : (
                        <Text textRole="footnote" className="text-foreground-muted">
                          {view.estimates.get(line)}
                        </Text>
                      )}
                    </View>
                  ))}
                </View>
              ))}
            </View>
          )}
          <OutlookRows
            title={AVALON_OUTLOOK.comingIn}
            rows={view.incoming}
            all={all}
            more={view.more.incoming}
            onOpen={open}
            onMore={() => openMore(AVALON_OUTLOOK_MORE.incoming)}
          />
          <OutlookRows
            title={AVALON_OUTLOOK.goingOut}
            rows={view.outgoing}
            all={all}
            more={view.more.outgoing}
            onOpen={open}
            onMore={() => openMore(AVALON_OUTLOOK_MORE.outgoing)}
          />
          {props.partners === false ? null : (
            <AvalonPartnersToName {...props} rows={view.partners} unsaid={view.unsaid} />
          )}
          {view.overdue === null ? null : (
            <ListRow
              label={view.overdue.action}
              description={view.overdue.note}
              onPress={() =>
                view.overdue!.open._tag === "record"
                  ? open(view.overdue!.open.key)
                  : openMore(view.overdue!.open.list)
              }
            />
          )}
          {view.notes.length + view.runway.length === 0 ? null : (
            <Text textRole="footnote" className="bg-grouped-card px-4 py-2 text-foreground-muted">
              {[...view.notes, ...view.runway.map((one) => one.text)].join(" ")}
            </Text>
          )}
          {longer ? (
            <ListActionRow
              label={all ? "Show less" : AVALON_QUOTES.seeAll}
              onPress={() => setAll(!all)}
            />
          ) : null}
        </>
      )}
    </ListSection>
  );
}

// As Money counts them: no suggestion is an open quote until it is kept.
const OPEN_QUOTES = { ...AVALON_LIST_DEFAULT_FILTER, show: "notClosed" as const, kept: true };

/** Open quotes first, each opening the quote; See all opens the whole list. */
export function AvalonQuotesSection(
  props: Section & { readonly lists: ReadonlyArray<AvalonListDefinition> },
) {
  const agent = useAvalonAskAgent(props, "money");
  const add =
    agent === null ? null : (
      <ListActionRow
        icon="plus"
        label={AVALON_MONEY.newQuote}
        onPress={() => agent.ask(AVALON_QUOTES.askMessage)}
      />
    );
  if (props.lists.some((one) => one.list === AVALON_QUOTES_LIST))
    return <QuotesPeek {...props} add={add} />;
  // Before the first quote, only the way to ask for one.
  if (add === null) return null;
  return <ListSection title={AVALON_QUOTES.title}>{add}</ListSection>;
}

function QuotesPeek(props: Section & { readonly add: React.ReactNode }) {
  const navigation = useNavigation();
  const now = new Date(useNowMinuteMs());
  const open = useOpenEntry(props);
  const { state } = useAvalonListEntries(props, AVALON_QUOTES_LIST, OPEN_QUOTES, props.seq);
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  const rows = state.records.map((record) => avalonQuoteRow(record, props.rates, now));
  if (avalonListShown(state, link) === "offline") return null;
  return (
    <AvalonFoldSection
      title={AVALON_QUOTES.title}
      summary={state.loading && rows.length === 0 ? null : avalonQuotesSummary(rows, state.total)}
    >
      {state.loading && rows.length === 0 ? (
        <Plain>Loading…</Plain>
      ) : state.failed != null && rows.length === 0 ? (
        <Plain danger>{`${AVALON_QUOTES.loadFailed}.`}</Plain>
      ) : rows.length === 0 ? (
        <Plain>{AVALON_QUOTES.noneOpen}</Plain>
      ) : (
        rows
          .slice(0, PEEK)
          .map((row) => (
            <Row
              key={row.key}
              label={`${row.number} · ${row.party}`}
              note={[row.stateLabel, row.when].filter(Boolean).join(" · ")}
              late={row.state === "expired"}
              amount={row.amount}
              estimate={row.estimate}
              onPress={() => open(row.key)}
            />
          ))
      )}
      <ListActionRow
        label={AVALON_QUOTES.seeAll}
        onPress={() =>
          navigation.navigate("AvalonList", {
            environmentId: props.environmentId,
            orgId: props.orgId,
            list: AVALON_QUOTES_LIST,
            filter: JSON.stringify(AVALON_LIST_DEFAULT_FILTER),
          })
        }
      />
      {props.add}
    </AvalonFoldSection>
  );
}

function BudgetRow(props: { readonly view: AvalonBudgetView; readonly onPress?: () => void }) {
  const grows = useAvalonTextGrows();
  const { view } = props;
  return (
    <Pressable
      accessibilityRole={props.onPress === undefined ? "text" : "button"}
      accessibilityLabel={[view.label, view.spent, view.standing, view.notCounted, view.about]
        .filter((part) => part !== null)
        .join(". ")}
      {...(props.onPress === undefined ? {} : { accessibilityHint: AVALON_BUDGETS.edit })}
      disabled={props.onPress === undefined}
      onPress={props.onPress}
      className="min-h-11 gap-1.5 bg-grouped-card px-4 py-2.5 active:opacity-60"
    >
      <View className="flex-row justify-between gap-3">
        <Text
          textRole="body"
          numberOfLines={avalonLines(1, grows)}
          className="min-w-0 flex-1 text-foreground"
        >
          {view.label}
        </Text>
        <Text textRole="body" className="tabular-nums text-foreground">
          {view.spent}
        </Text>
      </View>
      <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <View
          className={cn(
            "h-full rounded-full",
            view.status === "over"
              ? "bg-danger-foreground"
              : view.status === "near"
                ? "bg-warning-foreground"
                : "bg-primary",
          )}
          style={{ width: `${Math.round(view.share * 100)}%` }}
        />
      </View>
      <Text
        textRole="footnote"
        className={view.status === "over" ? "text-danger-foreground" : "text-foreground-muted"}
      >
        {[
          view.status === "near" ? AVALON_BUDGETS.near : null,
          view.standing,
          view.estimate === null ? null : `limit ${view.estimate}`,
        ]
          .filter((part) => part !== null)
          .join(" · ")}
      </Text>
      {view.notCounted === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {view.notCounted}
        </Text>
      )}
      {view.about === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {view.about}
        </Text>
      )}
    </Pressable>
  );
}

/** This month's budgets, over and near first; the owner sets, changes and removes them. */
export function AvalonBudgetsSection(
  props: Section & { readonly lists: ReadonlyArray<AvalonListDefinition> },
) {
  const navigation = useNavigation();
  const { state, refresh } = useAvalonBudgets(props, true);
  const canChange = useAtomValue(avalonClient.workSetBudget.permissionAtom(props.environmentId));
  const [all, setAll] = useState(false);
  const expenses = props.lists.find((one) => one.list === "expenses") ?? null;
  const link = avalonHostLink(useAvalonHostAt(props.environmentId));
  if (state._tag === "refused" || state._tag === "gone") return null;
  if (avalonWorkReadUnreachable(state, link)) return null;
  const views = state._tag === "ready" ? avalonBudgetsView(state.value, expenses, props.rates) : [];
  // With none set, only for whoever can set the first one.
  if (state._tag === "ready" && views.length === 0 && !(canChange && expenses !== null))
    return null;
  const edit = (budget: AvalonMoneyBudget | null) =>
    navigation.navigate("AvalonBudget", {
      environmentId: String(props.environmentId),
      orgId: String(props.orgId),
      ...(budget === null ? {} : { budget: JSON.stringify(budget) }),
    });
  // With none yet, only the way to set the first one.
  if (state._tag === "ready" && views.length === 0)
    return (
      <ListSection title={AVALON_BUDGETS.title}>
        <ListActionRow icon="plus" label={AVALON_BUDGETS.add} onPress={() => edit(null)} />
      </ListSection>
    );
  return (
    <AvalonFoldSection
      title={AVALON_BUDGETS.title}
      summary={views.length === 0 ? null : avalonBudgetsSummary(views)}
    >
      {state._tag === "loading" ? (
        <Plain>Loading…</Plain>
      ) : state._tag === "failed" ? (
        <AvalonLoadFailedRow
          title={AVALON_BUDGETS.loadFailed}
          cause={state._tag === "failed" ? state.cause : null}
          onRetry={refresh}
        />
      ) : views.length === 0 ? (
        <Plain>{AVALON_BUDGETS.empty}</Plain>
      ) : (
        (all ? views : views.slice(0, PEEK)).map((view) => (
          <BudgetRow
            key={view.id}
            view={view}
            {...(canChange ? { onPress: () => edit(view.budget) } : {})}
          />
        ))
      )}
      {views.length > PEEK ? (
        <ListActionRow
          label={all ? "Show less" : AVALON_QUOTES.seeAll}
          onPress={() => setAll(!all)}
        />
      ) : null}
      {canChange && expenses !== null ? (
        <ListActionRow icon="plus" label={AVALON_BUDGETS.add} onPress={() => edit(null)} />
      ) : null}
    </AvalonFoldSection>
  );
}

export type AvalonBudgetParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** The budget being changed, as Money read it; absent for a new one. */
  readonly budget?: string;
};

const decodeBudget = Schema.decodeUnknownOption(Schema.fromJsonString(AvalonMoneyBudget));

/** The owner's budget form, a sheet over Money. */
export function AvalonBudgetScreen({ route }: StaticScreenProps<AvalonBudgetParams>) {
  const target = {
    environmentId: EnvironmentId.make(route.params.environmentId),
    orgId: AvalonOrgId.make(route.params.orgId),
  };
  const budget =
    route.params.budget === undefined ? null : Option.getOrNull(decodeBudget(route.params.budget));
  return <BudgetForm {...target} budget={budget} />;
}

function BudgetForm(props: AvalonWorkTarget & { readonly budget: AvalonMoneyBudget | null }) {
  const navigation = useNavigation();
  const { budget } = props;
  const rates = useAvalonRates(props);
  const lists = useAvalonLists(props, { enabled: true });
  const expenses = avalonListsOf(lists).find((one) => one.list === "expenses") ?? null;
  const { projects } = useAvalonWorkChoices(props, true);
  const [draft, setDraft] = useState<AvalonBudgetDraft>(() => avalonBudgetDraftOf(budget));
  const [requestId] = useState(uuidv4);
  const [problem, setProblem] = useState<string | null>(null);
  const setter = useAvalonBudgetSet(props);
  const close = () => navigation.goBack();
  const categories = expenses?.categories ?? [];
  const label = (category: string) => avalonCategoryLabel(category, expenses);
  const home = rates?.home ?? expenses?.currency ?? AVALON_DEFAULT_HOME_CURRENCY;
  const save = async () => {
    const checked = avalonBudgetInput(props.orgId, draft, home, requestId);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    // A changed target or currency is another budget: the old one goes, so none is left behind.
    const old =
      budget === null ? null : avalonBudgetRemoval(props.orgId, budget, `${requestId}:old`);
    const moved =
      old !== null &&
      (old.category !== checked.input.category ||
        old.project !== checked.input.project ||
        old.currency !== checked.input.currency);
    if (!(await setter.set(checked.input))) return;
    if (moved && !(await setter.set(old))) return;
    close();
  };
  const remove = () => {
    const input =
      budget === null ? null : avalonBudgetRemoval(props.orgId, budget, `${requestId}:rm`);
    if (input === null) return;
    Dialog.confirm({
      title: AVALON_BUDGETS.removeTitle,
      message: AVALON_BUDGETS.removeDetail,
      confirmText: AVALON_BUDGETS.remove,
      destructive: true,
      onConfirm: () => void setter.set(input).then((ok) => (ok ? close() : undefined)),
    });
  };
  const shownProblem = problem ?? setter.problem;
  const ANY = "__any__";
  return (
    <AvalonWorkFrame
      form
      title={budget === null ? AVALON_BUDGETS.add : AVALON_BUDGETS.edit}
      onClose={close}
      confirm={{
        label: AVALON_BUDGETS.save,
        loading: setter.busy,
        disabled: setter.busy,
        onPress: () => void save(),
      }}
    >
      <Text textRole="footnote" className="px-2 text-foreground-muted">
        {AVALON_BUDGETS.detail}
      </Text>
      <ListSection>
        <Menu
          title={AVALON_BUDGETS.category}
          accessibilityRole="button"
          accessibilityLabel={`${AVALON_BUDGETS.category}: ${avalonBudgetCategoryShown(draft, label)}. Change`}
          actions={[ANY, ...categories].map((one) => ({
            id: one,
            title: one === ANY ? AVALON_BUDGETS.anyCategory : label(one),
            state: (draft.category ?? ANY) === one ? ("on" as const) : ("off" as const),
          }))}
          onPressAction={({ nativeEvent: { event } }) =>
            setDraft({ ...draft, category: categories.find((one) => one === event) ?? null })
          }
        >
          <View pointerEvents="none">
            <ListRowLayout
              label={avalonBudgetCategoryShown(draft, label)}
              detail={AVALON_BUDGETS.category}
            />
          </View>
        </Menu>
        <AvalonWorkPlacePicker
          target={props}
          noun="project"
          icon="folder"
          label={AVALON_BUDGETS.project}
          none={AVALON_BUDGETS.anyProject}
          held={draft.project}
          choices={projects}
          disabled={setter.busy}
          onPick={(project) => setDraft({ ...draft, project })}
        />
      </ListSection>
      <ListSection>
        <AvalonWorkTextField
          label={AVALON_BUDGETS.limit}
          value={draft.limit}
          keyboard="numbers"
          disabled={setter.busy}
          onChangeText={(limit) => setDraft({ ...draft, limit })}
        />
      </ListSection>
      {shownProblem === null ? null : <Notice message={shownProblem} tone="danger" />}
      {budget === null ? null : (
        <Button
          tone="text"
          fullWidth
          label={AVALON_BUDGETS.remove}
          disabled={setter.busy}
          onPress={remove}
        />
      )}
    </AvalonWorkFrame>
  );
}

/** A quote's taps: sent, accepted or declined and back, its PDF, and its invoice made from it. */
export function AvalonQuoteActions(
  props: AvalonWorkTarget & {
    readonly item: AvalonRecordDetail;
    readonly quote: AvalonQuoteRowView;
    readonly def: AvalonListDefinition | null;
    readonly busy: boolean;
    readonly canChange: boolean;
    readonly onState: (state: AvalonRecordState) => void;
    /** Opens Make its PDF as the entry sheet's next step. */
    readonly onMakePdf: (step: AvalonMakeStep) => void;
  },
) {
  const { environmentId, item, quote } = props;
  const actions = useAvalonMoneyActions(props);
  const m = useMessages();
  const invoicing = useAvalonInvoiceFromQuote(props, m);
  const open = useOpenEntry(props);
  const allowed = {
    render: useAtomValue(avalonClient.docRender.permissionAtom(environmentId)),
    issue: useAtomValue(avalonClient.workIssue.permissionAtom(environmentId)),
    invoice: useAtomValue(avalonClient.workInvoiceFromQuote.permissionAtom(environmentId)),
  };
  const gt = useGT();
  const invoiced = avalonQuoteInvoice(item.links, invoicing.invoice);
  const openLabel =
    invoiced?.number == null ? m(AVALON_QUOTES.openDraft) : AVALON_QUOTES.openInvoice;
  const can = avalonQuoteActions(
    quote.state,
    props.def?.numbering !== undefined,
    invoiced !== null,
    useAvalonShell(environmentId),
  );
  const [requestId] = useState(uuidv4);
  const busy = props.busy || actions.busy || invoicing.busy;
  const numbered = quote.number !== item.key;
  const said = invoicing.problem ?? invoicing.notice ?? actions.problem ?? actions.notice;
  return (
    <View className="gap-2">
      {can.makeInvoice && allowed.invoice ? (
        <Button
          tone="primary"
          fullWidth
          icon="doc.text"
          label={m(invoicing.busy ? AVALON_QUOTES.makingInvoice : AVALON_QUOTES.makeInvoice)}
          loading={invoicing.busy}
          disabled={busy}
          onPress={() => void invoicing.make(item.key, requestId)}
        />
      ) : null}
      {invoiced === null ? null : (
        // The invoice it became opens from the line that names it.
        <ListSection>
          <ListRow
            icon="doc.text"
            label={openLabel}
            detail={invoiced.number ?? undefined}
            onPress={() => open(invoiced.key)}
          />
        </ListSection>
      )}
      {can.send && allowed.issue ? (
        <Button
          tone="secondary"
          fullWidth
          label={AVALON_QUOTES.send}
          disabled={busy}
          onPress={() =>
            Dialog.confirm({
              title: AVALON_QUOTES.sendTitle,
              message: [
                avalonConfirmTotal(item.amount, item.party?.title),
                AVALON_QUOTES.sendDetail,
              ]
                .filter((line) => line !== null)
                .join("\n"),
              confirmText: AVALON_QUOTES.send,
              onConfirm: () => void actions.issue(item.key),
            })
          }
        />
      ) : null}
      {can.accept && props.canChange ? (
        <Button
          tone="secondary"
          fullWidth
          icon="checkmark.circle"
          label={AVALON_QUOTES.accept}
          disabled={busy}
          onPress={() => props.onState("done")}
        />
      ) : null}
      {can.unaccept && props.canChange ? (
        <Button
          tone="secondary"
          fullWidth
          icon="arrow.uturn.backward"
          label={AVALON_QUOTES.unaccept}
          disabled={busy}
          onPress={() => props.onState(numbered ? "waiting" : "open")}
        />
      ) : null}
      {can.undecline && allowed.issue ? (
        <Button
          tone="secondary"
          fullWidth
          icon="arrow.uturn.backward"
          label={AVALON_QUOTES.undecline}
          disabled={busy}
          onPress={() => void actions.unvoid(item.key)}
        />
      ) : null}
      {quote.state !== "declined" && allowed.render ? (
        <Button
          tone="secondary"
          fullWidth
          icon="doc.text"
          label={AVALON_INVOICES.makePdf}
          disabled={busy}
          onPress={() =>
            props.onMakePdf({
              list: AVALON_QUOTES_LIST,
              currency:
                item.amount?.currency ?? props.def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY,
              party: item.party ?? null,
            })
          }
        />
      ) : null}
      {can.decline && allowed.issue ? (
        <Button
          tone="text"
          fullWidth
          label={AVALON_QUOTES.decline}
          disabled={busy}
          onPress={() =>
            Dialog.confirm({
              title: gt`Mark this quote declined?`,
              message: gt`It stays in the list and stops counting as open. You can undo this.`,
              confirmText: AVALON_QUOTES.decline,
              destructive: true,
              onConfirm: () => void actions.void(item.key),
            })
          }
        />
      ) : null}
      {said === null ? null : (
        <Notice
          message={said}
          tone={invoicing.problem !== null || actions.problem !== null ? "danger" : "default"}
        />
      )}
    </View>
  );
}

/** An invoice's or quote's lines, each with its SAC or HSN code, in the Make sheet. */
export function AvalonLinesFields(props: {
  readonly lines: ReadonlyArray<AvalonLineDraft>;
  readonly disabled: boolean;
  readonly onChange: (lines: ReadonlyArray<AvalonLineDraft>) => void;
  /** Each line's SAC or HSN code, which only India's invoices carry; shown unless false. */
  readonly codes?: boolean;
  readonly detail?: string;
  /** Per-line Tax % input and placeholder, or the client-accounts line when hidden for that reason. */
  readonly tax?: AvalonLineTax;
}) {
  const showTax = props.tax?.show === true;
  const defaultRate = props.tax?.show ? props.tax.defaultRate : null;
  const taxNote = props.tax?.show ? AVALON_LINES.taxDetail(defaultRate) : (props.tax?.note ?? null);
  const set = (index: number, patch: Partial<AvalonLineDraft>) =>
    props.onChange(props.lines.map((one, at) => (at === index ? { ...one, ...patch } : one)));
  return (
    <>
      <View className="gap-0.5 px-2">
        <Text textRole="headline" className="text-foreground">
          {AVALON_LINES.title}
        </Text>
        <Text textRole="footnote" className="text-foreground-muted">
          {props.detail ?? AVALON_LINES.detail}
        </Text>
        {taxNote === null ? null : (
          <Text textRole="footnote" className="text-foreground-muted">
            {taxNote}
          </Text>
        )}
      </View>
      {props.lines.map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- lines have no id; a row is its place
        <ListSection key={index} title={`Line ${index + 1}`}>
          <AvalonWorkTextField
            label={AVALON_LINES.description}
            value={line.description}
            maxLength={300}
            disabled={props.disabled}
            onChangeText={(description) => set(index, { description })}
          />
          {props.codes === false ? null : (
            <AvalonWorkTextField
              label={AVALON_LINES.sac}
              value={line.sac}
              maxLength={8}
              keyboard="decimal"
              disabled={props.disabled}
              onChangeText={(sac) => set(index, { sac })}
            />
          )}
          <AvalonWorkTextField
            label={AVALON_LINES.quantity}
            value={line.quantity}
            keyboard="decimal"
            disabled={props.disabled}
            onChangeText={(quantity) => set(index, { quantity })}
          />
          <AvalonWorkTextField
            label={AVALON_LINES.unit}
            value={line.unit}
            maxLength={20}
            disabled={props.disabled}
            onChangeText={(unit) => set(index, { unit })}
          />
          <AvalonWorkTextField
            label={AVALON_LINES.rate}
            value={line.rate}
            keyboard="numbers"
            disabled={props.disabled}
            onChangeText={(rate) => set(index, { rate })}
          />
          {showTax ? (
            <AvalonWorkTextField
              label={AVALON_LINES.tax}
              value={line.taxRate}
              {...(defaultRate === null ? {} : { placeholder: defaultRate })}
              maxLength={7}
              keyboard="decimal"
              disabled={props.disabled}
              onChangeText={(taxRate) => set(index, { taxRate })}
            />
          ) : null}
          <ListActionRow
            label={AVALON_LINES.remove}
            onPress={() => props.onChange(props.lines.filter((_, at) => at !== index))}
          />
        </ListSection>
      ))}
      <Button
        tone="secondary"
        fullWidth
        icon="plus"
        label={AVALON_LINES.add}
        disabled={props.disabled}
        onPress={() => props.onChange([...props.lines, AVALON_EMPTY_LINE])}
      />
    </>
  );
}
