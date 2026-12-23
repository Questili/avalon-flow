import { msg, useGT, useMessages } from "gt-react";
import {
  AVALON_MORE_FAILED,
  AVALON_RETRY,
  avalonFailure,
} from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonEntryFacts } from "@t3tools/client-runtime/avalon/avalonAttention";
import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_LISTS,
  AVALON_LIST_LABEL_MAX,
  AVALON_LIST_WATCH,
  AVALON_LIST_WATCHES_CHANGE,
  avalonCategoryLabel,
  avalonListCanOpenToTeam,
  avalonListOffersArchiveOrRestore,
  avalonListCanTogglePayments,
  avalonListChips,
  avalonListColumns,
  avalonListOffersClients,
  avalonListEditDraftOf,
  avalonListEditInput,
  avalonListFooter,
  avalonListGroupings,
  avalonListGroupedChip,
  avalonListHeader,
  avalonListNarrowings,
  avalonListNothing,
  avalonListOpenToTeam,
  avalonListRow,
  avalonListStateLabel,
  avalonListCheckDraftOf,
  avalonListCheckFields,
  avalonListCheckInput,
  avalonListCheckWords,
  avalonListMissing,
  avalonListRemindChoices,
  avalonListWatches,
  avalonListWatchesEditable,
  type AvalonListCheckDraft,
  type AvalonListFilter,
  type AvalonListRowView,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_MONEY_FORMS } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import type { AvalonWorkRef } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonWorkDayOf } from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonInvoiceEmpty } from "@t3tools/client-runtime/avalon/avalonMoneyLists";
import { avalonMoneyListChips } from "@t3tools/client-runtime/avalon/avalonMoney";
import type { AvalonWorkLive } from "@t3tools/client-runtime/avalon/avalonWorkStream";
import type {
  AvalonListDefinition,
  AvalonListGroupBy,
  AvalonListId,
  AvalonListUpdateInput,
  AvalonRecordKey,
} from "@t3tools/contracts";
import { PlusIcon, Settings2Icon, TableIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Switch } from "../components/ui/switch";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "../components/ui/table";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { cn } from "../lib/utils";
import {
  AvalonFilter,
  type AvalonFilterGroup,
  AvalonWorkNotice,
  AvalonWorkRowSkeletons,
  AvalonWorkSection,
  AvalonLoadFailed,
  AvalonWorkStaleLine,
} from "./AvalonWorkParts";
import { AvalonNewExpenseDialog, AvalonNewInvoiceDialog } from "./AvalonMoneyForms";
import { AvalonBillsLink } from "./AvalonBillsLink";
import { AvalonWorkStateIcon } from "./AvalonWorkStateIcon";
import { avalonClient } from "./avalonClient";
import { SpaceEntryNewDialog } from "./space/SpaceEntryNew";
import { AvalonPinnedTable } from "./AvalonPinnedTable";
import { AvalonPlaceCombobox } from "./AvalonPlaceCombobox";
import {
  useAvalonInlinePay,
  useAvalonListChanges,
  useAvalonListContext,
  useAvalonListEntries,
  useAvalonLists,
} from "./useAvalonMoney";
import { AvalonTasksUndoToast } from "./AvalonWorkTasks";
import { useNowMinuteMs } from "./useAvalonClock";
import {
  useAvalonWorkChoices,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./useAvalonWork";
import { useAvalonAttention } from "./useAvalonAttention";
import { useAvalonAccessMeAt, useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import { useAvalonSectionNamed, useAvalonSectionOn, useAvalonShell } from "./useAvalonShell";

const ANY = "any";
const NONE = "none";
// "No client" in the client filter: not a client, so its key can never be a record's.
const NO_CLIENT: AvalonWorkRef = { key: "none", title: AVALON_LISTS.noClient };

/** One list, found among all of them: its page once it is known, or why there isn't one. */
export function AvalonWorkListPage(
  props: AvalonWorkTarget & {
    readonly list: AvalonListId;
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly initial: AvalonListFilter;
    readonly openKey: AvalonRecordKey | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly onGone: () => void;
    /** The page around it already says the list's name, so the list doesn't say it again. */
    readonly titled?: boolean;
    /** Opens bills added in bulk, where Expenses links to them. */
    readonly onBills?: (batchId: string | null) => void;
  },
) {
  const m = useMessages();
  // A list that was put away is still a page: that is where it is brought back.
  const lists = useAvalonLists(props, {
    enabled: true,
    archived: true,
  });
  const { state } = lists;
  const missing = avalonListMissing(useAvalonAccessMeAt(props.environmentId));
  if (state._tag === "refused") return <AvalonWorkNotice {...AVALON_LISTS.onlyOwner} />;
  if (state._tag === "loading") {
    return (
      <div className="mx-auto w-full max-w-5xl p-4" role="status" aria-label="Loading list">
        <AvalonWorkRowSkeletons />
      </div>
    );
  }
  const def =
    state._tag === "ready" ? state.value.lists.find((one) => one.list === props.list) : undefined;
  if (def === undefined && state._tag === "ready" && missing === AVALON_LISTS.onlyOwner)
    return <AvalonWorkNotice {...missing} />;
  if (def === undefined) {
    const failure = avalonFailure(state._tag === "failed" ? state.cause : null, "", undefined, m);
    const retry = state._tag !== "ready" && failure.retry;
    return (
      <AvalonWorkNotice
        title={state._tag === "ready" ? m(AVALON_LISTS.listGone) : AVALON_LISTS.loadFailed}
        detail={state._tag === "ready" ? m(AVALON_LISTS.goneDetail) : failure.text.trim()}
        action={
          <Button size="sm" variant="outline" onClick={retry ? lists.refresh : props.onGone}>
            {retry ? m(AVALON_RETRY) : m(msg("Open Lists"))}
          </Button>
        }
      />
    );
  }
  return <AvalonListEntries {...props} def={def} />;
}

type Layout = "rows" | "table";
const GROUP_NONE: AvalonListGroupBy = "none";

function AvalonListEntries(
  props: AvalonWorkTarget & {
    readonly def: AvalonListDefinition;
    readonly live: AvalonWorkLive;
    readonly stale: boolean;
    readonly directory: AvalonWorkDirectory;
    readonly initial: AvalonListFilter;
    readonly openKey: AvalonRecordKey | null;
    readonly onOpenKey: (key: AvalonRecordKey) => void;
    readonly titled?: boolean;
    readonly onBills?: (batchId: string | null) => void;
  },
) {
  const m = useMessages();
  const gt = useGT();
  const { def } = props;
  const context = useAvalonListContext(props, props.directory);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const canEdit =
    useAtomValue(avalonClient.workListUpdate.permissionAtom(props.environmentId)) &&
    (ownerLevel || (!def.builtIn && def.team === true));
  const { state, entries, totals } = useAvalonListEntries(
    props,
    def.list,
    props.initial,
    props.stale ? null : props.live.seq,
  );
  const inlinePay = useAvalonInlinePay(props, { onChanged: entries.refresh });
  const [layout, setLayout] = useState<Layout>("rows");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingEntry, setAddingEntry] = useState(false);
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(props.environmentId));
  const canInvoice = useAtomValue(avalonClient.workNewInvoice.permissionAtom(props.environmentId));
  const canExpense = useAtomValue(avalonClient.workNewExpense.permissionAtom(props.environmentId));
  // Invoices and Expenses take a new one typed by hand; no other list has a form of its own.
  const adds =
    def.archivedAt !== null
      ? null
      : def.list === "invoices" && canInvoice
        ? AVALON_MONEY_FORMS.invoice.title
        : def.list === "expenses" && canExpense
          ? AVALON_MONEY_FORMS.expense.title
          : null;
  const { filter } = state;
  const header = avalonListHeader(def, filter, totals, state.total, context.yearStartMonth);
  const rows = state.records.map((record) =>
    avalonListRow(record, def, context, { party: filter.party?.key ?? null }),
  );
  const columns = avalonListColumns(def, state.records, m);
  const narrowings = avalonListNarrowings(filter, def);
  const groupings = avalonListGroupings(def);
  const grouped = avalonListGroupedChip(filter.groupBy);
  const { clients } = useAvalonWorkChoices(props, true);
  const clientsOn = useAvalonSectionOn(props.environmentId, "clients");
  const named = useAvalonSectionNamed(props.environmentId);
  const category = filter.noCategory ? NONE : (filter.category ?? ANY);
  const invoiceEmpty = def.list === "invoices" ? avalonInvoiceEmpty(filter, m) : null;
  const allClients = invoiceEmpty?.allClients;
  const nothing = invoiceEmpty ?? avalonListNothing(def, filter);
  const footer = avalonListFooter(rows.length, state.total, state.more);
  const searchId = useId();
  const watches = avalonListWatches(def);
  const shell = useAvalonShell(props.environmentId);
  // The Space's own Add entry, under its own rule: a team list, added to through Work.
  const entryAdd =
    adds === null && def.archivedAt === null && canCreate && avalonListOpenToTeam(def, shell);
  // Late, due today or off its check, in the host's own words: the pulse read Tasks shares.
  const facts = avalonEntryFacts(useAvalonAttention(props));
  // Money's own lists open on its few tabs; every other list keeps a chip per status.
  const now = useNowMinuteMs();
  const month = avalonWorkDayOf(new Date(now)).slice(0, 7);
  const chips = avalonMoneyListChips(def, filter, month, m) ?? avalonListChips(def, filter, m);
  return (
    // Sized by its own width, not the window's: beside an open entry the list is a narrow pane.
    <div className="@container min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8 scrollbar-gutter-both">
      <div
        className={cn(
          "mx-auto flex w-full flex-col gap-3 px-4 pt-3",
          layout === "table" ? "max-w-6xl" : "max-w-5xl",
        )}
      >
        <div className="flex items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            {props.titled === true ? null : (
              <h2 className="truncate text-base font-medium text-foreground">{def.name}</h2>
            )}
            {def.archivedAt === null ? null : (
              <p className="text-xs text-muted-foreground">
                {AVALON_LISTS.archived}. {AVALON_LISTS.edit.archiveDetail}
              </p>
            )}
            {avalonListWatchesEditable(def, shell, canEdit) ? (
              <AvalonListWatchControls {...props} def={def} />
            ) : watches.length === 0 ? null : (
              <div className="flex flex-col text-xs text-muted-foreground">
                {watches.map((line) => (
                  <p key={line}>{line}</p>
                ))}
                {ownerLevel ? <p>{AVALON_LIST_WATCHES_CHANGE}</p> : null}
              </div>
            )}
          </div>
          {adds === null ? null : (
            <Button size="sm" variant="default" onClick={() => setAdding(true)}>
              <PlusIcon />
              {adds}
            </Button>
          )}
          {entryAdd ? (
            <Button size="sm" variant="default" onClick={() => setAddingEntry(true)}>
              <PlusIcon />
              {gt`Add entry`}
            </Button>
          ) : null}
          {canEdit ? (
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={AVALON_LISTS.edit.title}
              title={AVALON_LISTS.edit.title}
              onClick={() => setEditing(true)}
            >
              <Settings2Icon />
            </Button>
          ) : null}
        </div>
        {props.stale || state.stale ? (
          <AvalonWorkStaleLine environmentId={props.environmentId} onRetry={entries.refresh} />
        ) : null}
        {def.list === "expenses" && props.onBills !== undefined ? (
          <AvalonBillsLink {...props} onOpen={props.onBills} />
        ) : null}
        <div className="-mx-1 overflow-x-auto px-1 py-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <ToggleGroup
            variant="pill"
            size="sm"
            aria-label={m(AVALON_LISTS.entry.status)}
            value={[chips.find((chip) => chip.selected)?.id ?? "all"]}
            onValueChange={(value) => {
              const chip = chips.find((held) => held.id === value[0]);
              if (chip !== undefined) entries.setFilter(chip.filter);
            }}
          >
            {chips.map((chip) => (
              <Toggle key={chip.id} value={chip.id}>
                {chip.label}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        <div className="flex flex-col gap-2 @2xl:flex-row @2xl:items-center">
          <div className="min-w-0 flex-1">
            <Input
              id={searchId}
              type="search"
              aria-label={m(AVALON_LISTS.search)}
              placeholder={m(AVALON_LISTS.search)}
              value={filter.text}
              onChange={(event) =>
                entries.setFilter({ ...filter, text: event.currentTarget.value })
              }
            />
          </div>
          <AvalonFilter
            groups={[
              ...(groupings.length > 1
                ? [
                    {
                      label: AVALON_LISTS.groupBy,
                      value: filter.groupBy,
                      options: groupings.map((groupBy) => ({
                        value: groupBy,
                        label: groupBy === "none" ? "No grouping" : AVALON_LISTS.group[groupBy],
                      })),
                      onChange: (value: string) => {
                        const groupBy = groupings.find((held) => held === value) ?? GROUP_NONE;
                        entries.setFilter({ ...filter, groupBy });
                      },
                    } satisfies AvalonFilterGroup,
                  ]
                : []),
              ...(def.categories.length === 0
                ? []
                : [
                    {
                      label: AVALON_LISTS.entry.category,
                      value: category,
                      long: def.categories.length > 6,
                      options: [
                        { value: ANY, label: AVALON_LISTS.anyCategory },
                        ...def.categories.map((held) => ({
                          value: held,
                          label: avalonCategoryLabel(held, def),
                        })),
                        { value: NONE, label: AVALON_LISTS.noCategory },
                      ],
                      onChange: (value: string) =>
                        entries.setFilter({
                          ...filter,
                          noCategory: value === NONE,
                          category: value === ANY || value === NONE ? null : value,
                        }),
                    } satisfies AvalonFilterGroup,
                  ]),
            ]}
            chip={null}
            onClear={() => {}}
            grouped={
              grouped === null
                ? null
                : {
                    label: grouped,
                    onClear: () => entries.setFilter({ ...filter, groupBy: GROUP_NONE }),
                  }
            }
          />
          {!clientsOn || !avalonListOffersClients(state.records, filter) ? null : (
            <div className="w-full min-w-0 @2xl:w-44">
              <AvalonPlaceCombobox
                target={props}
                noun="client"
                label={named(AVALON_LISTS.clientFilter)}
                labelHidden
                placeholder={named(AVALON_LISTS.anyClient)}
                value={filter.noParty ? NO_CLIENT : filter.party}
                choices={clients}
                extra={NO_CLIENT}
                onChange={(party) =>
                  entries.setFilter(
                    party?.key === NO_CLIENT.key
                      ? { ...filter, noParty: true, party: null }
                      : { ...filter, noParty: false, party },
                  )
                }
              />
            </div>
          )}
          <div>
            <ToggleGroup
              aria-label="Layout"
              value={[layout]}
              onValueChange={(value) => {
                if (value[0] === "rows" || value[0] === "table") setLayout(value[0]);
              }}
            >
              <Toggle value="rows">{AVALON_LISTS.rows}</Toggle>
              <Toggle value="table">
                <TableIcon />
                {AVALON_LISTS.table}
              </Toggle>
            </ToggleGroup>
          </div>
        </div>
        {narrowings.length === 0 ? null : (
          <div className="flex flex-wrap gap-1.5">
            {narrowings.map((narrowing) => (
              <Button
                key={narrowing.id}
                size="xs"
                variant="outline"
                aria-label={`${narrowing.label}. Clear`}
                onClick={() => entries.setFilter(narrowing.cleared)}
              >
                {narrowing.label}
                <XIcon />
              </Button>
            ))}
          </div>
        )}
        {state.loading || state.failed !== null ? null : (
          <dl className="flex flex-wrap items-end gap-x-6 gap-y-1 px-2">
            {header.figures.map((figure, index) => (
              <div key={figure.id} className="flex flex-col">
                {figure.label === null ? null : (
                  <dt className="text-xs text-muted-foreground">{figure.label}</dt>
                )}
                <dd
                  className={cn(
                    "flex flex-col tracking-tight tabular-nums",
                    index === 0
                      ? "text-lg font-semibold text-foreground"
                      : "text-sm text-muted-foreground",
                  )}
                >
                  {figure.lines.map((line) => (
                    <span key={line}>{line}</span>
                  ))}
                </dd>
              </div>
            ))}
            {header.count === null ? null : (
              <div className="pb-0.5 text-xs text-muted-foreground tabular-nums">
                {header.count}
              </div>
            )}
          </dl>
        )}
        {header.groups.length === 0 ? null : (
          <ul aria-label={AVALON_LISTS.group[filter.groupBy]} className="flex flex-col">
            {header.groups.map((group) => {
              const { narrowed } = group;
              const body = (
                <>
                  <span className="min-w-0 flex-1 truncate text-sm text-foreground">
                    {group.label}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {group.count}
                  </span>
                  <span className="flex w-36 shrink-0 flex-col items-end text-sm text-foreground tabular-nums">
                    {group.totals.map((line) => (
                      <span key={line}>{line}</span>
                    ))}
                    {group.billed === null ? null : (
                      <span className="text-xs text-muted-foreground">{group.billed}</span>
                    )}
                  </span>
                </>
              );
              return (
                <li key={group.key} className="border-b border-border/60 last:border-b-0">
                  {narrowed === null ? (
                    <div className="flex items-start gap-3 px-2 py-1.5">{body}</div>
                  ) : (
                    <button
                      type="button"
                      aria-pressed={group.selected}
                      onClick={() => entries.setFilter(narrowed)}
                      className="flex w-full items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset aria-pressed:bg-accent"
                    >
                      {body}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className={cn(state.refreshing && "opacity-70")}>
          {state.loading ? (
            <div role="status" aria-label="Loading entries">
              <AvalonWorkRowSkeletons />
            </div>
          ) : state.failed !== null ? (
            <AvalonLoadFailed
              what={AVALON_LISTS.entriesFailed}
              cause={state.failed}
              onRetry={entries.refresh}
              className="py-4"
            />
          ) : rows.length === 0 ? (
            <AvalonWorkNotice
              {...nothing}
              action={
                allClients == null ? undefined : (
                  <Button variant="outline" onClick={() => entries.setFilter(allClients.filter)}>
                    {named(allClients.label)}
                  </Button>
                )
              }
            />
          ) : layout === "table" ? (
            <AvalonPinnedTable>
              <TableHeader>
                <TableRow>
                  {columns.map((column) => (
                    <TableHead key={column.id} className={cn(column.numeric && "text-right")}>
                      {column.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow
                    key={row.key}
                    data-state={row.key === props.openKey ? "selected" : undefined}
                  >
                    {columns.map((column) => (
                      <TableCell key={column.id}>
                        <div
                          className={cn(
                            "max-w-64 truncate",
                            column.numeric && "text-right tabular-nums",
                          )}
                        >
                          {column.id === "title" ? (
                            <button
                              type="button"
                              data-avalon-row={row.key}
                              aria-label={row.accessibilityLabel}
                              onClick={() => props.onOpenKey(row.key)}
                              className="flex max-w-full items-center gap-2 rounded-sm text-start outline-none ring-ring hover:underline focus-visible:ring-2 focus-visible:ring-inset"
                            >
                              <span className="truncate text-foreground">{row.title}</span>
                              <span className="shrink-0 text-muted-foreground">{row.key}</span>
                            </button>
                          ) : column.id === "state" && facts.has(row.key) ? (
                            <span className="text-destructive-foreground">
                              {facts.get(row.key)?.join(" ")}
                            </span>
                          ) : column.id === "due" && row.late ? (
                            <span className="text-destructive-foreground">
                              {row.cells[column.id]}
                            </span>
                          ) : (
                            (row.cells[column.id] ?? "")
                          )}
                        </div>
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </AvalonPinnedTable>
          ) : (
            <ul className="flex flex-col">
              {rows.map((row) => (
                <li key={row.key} className="border-b border-border/60 last:border-b-0">
                  <AvalonListRow
                    row={row}
                    facts={facts.get(row.key)}
                    saving={inlinePay.busyKey === row.key}
                    onMarkPaid={
                      inlinePay.canMark(row.payable)
                        ? () => void inlinePay.markPaid(row)
                        : undefined
                    }
                    onOpen={() => props.onOpenKey(row.key)}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        {footer === null ? null : (
          <div className="flex items-center gap-3 px-2">
            <p className="text-xs text-muted-foreground" role="status">
              {state.moreFailed ? m(AVALON_MORE_FAILED) : footer}
            </p>
            <Button
              size="xs"
              variant="outline"
              disabled={state.loadingMore}
              aria-busy={state.loadingMore}
              onClick={() => void entries.loadMore()}
            >
              {state.moreFailed ? m(AVALON_RETRY) : "Show more"}
            </Button>
          </div>
        )}
      </div>
      {editing ? (
        <AvalonListSettings
          {...props}
          def={def}
          onClose={() => {
            setEditing(false);
            // What the list adds up depends on its settings, so its figures are read again.
            entries.refresh();
          }}
        />
      ) : null}
      {addingEntry ? (
        <SpaceEntryNewDialog
          kit={{ target: { environmentId: props.environmentId, orgId: props.orgId } }}
          list={def.list}
          onAdded={(key) => {
            setAddingEntry(false);
            props.onOpenKey(key);
          }}
          onClose={() => setAddingEntry(false)}
        />
      ) : null}
      {!adding ? null : def.list === "invoices" ? (
        <AvalonNewInvoiceDialog
          {...props}
          party={filter.party}
          onOpenKey={props.onOpenKey}
          onClose={() => setAdding(false)}
        />
      ) : (
        <AvalonNewExpenseDialog
          {...props}
          onOpenKey={props.onOpenKey}
          onClose={() => setAdding(false)}
        />
      )}
      {inlinePay.notice === null ? null : (
        <AvalonTasksUndoToast
          key={inlinePay.notice.id}
          text={inlinePay.notice.text}
          tone={inlinePay.notice.kind === "failed" ? "error" : "success"}
          onUndo={inlinePay.notice.undo}
          onDismiss={inlinePay.dismiss}
        />
      )}
    </div>
  );
}

/** An entry of any list as a row: what it is, where it stands, and its amount when it has one. */
export function AvalonListRow(props: {
  readonly row: AvalonListRowView;
  /** What the host says of it being late, due today or off its check. */
  readonly facts?: ReadonlyArray<string> | undefined;
  readonly saving?: boolean | undefined;
  readonly onMarkPaid?: (() => void) | undefined;
  readonly onOpen: () => void;
}) {
  const { row, onMarkPaid } = props;
  const m = useMessages();
  const content = (
    <>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span
          className={cn(
            "line-clamp-2 text-sm",
            row.state === "dropped" ? "text-muted-foreground line-through" : "text-foreground",
          )}
        >
          {row.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">{row.line}</span>
        {props.facts === undefined ? null : (
          <span className="text-xs text-destructive-foreground">{props.facts.join(" ")}</span>
        )}
      </span>
      {row.late ? (
        <Badge size="sm" variant="error">
          {m(AVALON_LISTS.late)}
        </Badge>
      ) : null}
      {row.amount === null ? null : (
        <span className="flex shrink-0 flex-col items-end gap-0.5">
          <span className="text-sm text-foreground tabular-nums">{row.amount}</span>
          {row.owed === null ? null : (
            <span className="text-xs text-muted-foreground tabular-nums">{row.owed}</span>
          )}
        </span>
      )}
    </>
  );
  if (onMarkPaid === undefined) {
    return (
      <button
        type="button"
        data-avalon-row={row.key}
        aria-label={row.accessibilityLabel}
        onClick={props.onOpen}
        className="flex w-full items-start gap-3 rounded-md px-2 py-2 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        <span className="pt-0.5">
          <AvalonWorkStateIcon state={row.state} />
        </span>
        {content}
      </button>
    );
  }
  return (
    <div className="flex items-start gap-1 py-0.5" aria-busy={props.saving}>
      <span className="pt-1.5">
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={props.saving}
          aria-label={`${AVALON_LISTS.entry.markPaid}: ${row.title}`}
          title={AVALON_LISTS.entry.markPaid}
          onClick={(event) => {
            event.stopPropagation();
            if (event.detail > 1) return;
            onMarkPaid();
          }}
        >
          <AvalonWorkStateIcon state={row.state} />
        </Button>
      </span>
      <button
        type="button"
        data-avalon-row={row.key}
        aria-label={row.accessibilityLabel}
        onClick={props.onOpen}
        className="flex min-w-0 flex-1 items-start gap-3 rounded-md px-2 py-1.5 text-start outline-none ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
      >
        {content}
      </button>
    </div>
  );
}

/** A list's own settings: what it and its statuses are called, which details it keeps, and putting it away. */
// A fixed number in a check, not a field: field keys start with a letter.
const A_NUMBER = "#number";

/** What Avalon watches on a section list, set by the owner level here: its reminder day and its check. */
function AvalonListWatchControls(props: AvalonWorkTarget & { readonly def: AvalonListDefinition }) {
  const { def, orgId } = props;
  const changes = useAvalonListChanges(props);
  const [draft, setDraft] = useState<AvalonListCheckDraft | null>(null);
  const remind = avalonListRemindChoices(def);
  const numbers = avalonListCheckFields(def);
  const rule = avalonListCheckWords(def);
  const send = (patch: Pick<AvalonListUpdateInput, "remindOn" | "check">) =>
    changes.send({ orgId, list: def.list, rev: def.rev, accept: ["remindOn", "check"], ...patch });
  const save = async (held: AvalonListCheckDraft) => {
    const checked = avalonListCheckInput(held);
    if (!checked.ok) return changes.setProblem(checked.problem);
    if (await send({ check: checked.check })) setDraft(null);
  };
  const others = draft === null ? [] : numbers.filter((field) => field.key !== draft.field);
  return (
    <div className="flex flex-col gap-1.5 pt-1 text-xs text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <span>{AVALON_LIST_WATCH.remindOn}</span>
        <Select
          value={remind.current}
          disabled={changes.busy}
          onValueChange={(id) => {
            const choice = remind.choices.find((one) => one.id === id);
            if (choice !== undefined && id !== remind.current)
              void send({ remindOn: choice.remindOn });
          }}
        >
          <SelectTrigger
            size="xs"
            className="w-auto min-w-0"
            aria-label={AVALON_LIST_WATCH.remindOn}
          >
            <SelectValue>
              {remind.choices.find((one) => one.id === remind.current)?.label}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {remind.choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
      {numbers.length === 0 && rule === null ? null : draft === null ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{AVALON_LIST_WATCH.warnWhen}</span>
          <span className="text-foreground">{rule ?? AVALON_LIST_WATCH.notSet}</span>
          {numbers.length === 0 ? null : (
            <Button
              size="xs"
              variant="outline"
              disabled={changes.busy}
              onClick={() => {
                changes.dismiss();
                setDraft(avalonListCheckDraftOf(def));
              }}
            >
              {AVALON_LIST_WATCH.change}
            </Button>
          )}
          {rule === null ? null : (
            <Button
              size="xs"
              variant="ghost"
              disabled={changes.busy}
              onClick={() => void send({ check: null })}
            >
              {AVALON_LIST_WATCH.stop}
            </Button>
          )}
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void save(draft);
          }}
        >
          <span>{AVALON_LIST_WATCH.warnWhen}</span>
          <Select
            value={draft.field}
            disabled={changes.busy}
            onValueChange={(field) =>
              field !== null &&
              setDraft({ ...draft, field, other: draft.other === field ? "" : draft.other })
            }
          >
            <SelectTrigger
              size="xs"
              className="w-auto min-w-0"
              aria-label={AVALON_LIST_WATCH.field}
            >
              <SelectValue>
                {numbers.find((field) => field.key === draft.field)?.label ?? draft.field}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              {numbers.map((field) => (
                <SelectItem key={field.key} value={field.key}>
                  {field.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          <Select
            value={draft.side}
            disabled={changes.busy}
            onValueChange={(side) =>
              (side === "below" || side === "above") && setDraft({ ...draft, side })
            }
          >
            <SelectTrigger size="xs" className="w-auto min-w-0" aria-label={AVALON_LIST_WATCH.side}>
              <SelectValue>{AVALON_LIST_WATCH[draft.side]}</SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <SelectItem value="below">{AVALON_LIST_WATCH.below}</SelectItem>
              <SelectItem value="above">{AVALON_LIST_WATCH.above}</SelectItem>
            </SelectPopup>
          </Select>
          <Select
            value={draft.other === "" ? A_NUMBER : draft.other}
            disabled={changes.busy}
            onValueChange={(other) =>
              other !== null && setDraft({ ...draft, other: other === A_NUMBER ? "" : other })
            }
          >
            <SelectTrigger
              size="xs"
              className="w-auto min-w-0"
              aria-label={AVALON_LIST_WATCH.compare}
            >
              <SelectValue>
                {others.find((field) => field.key === draft.other)?.label ??
                  AVALON_LIST_WATCH.aNumber}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup alignItemWithTrigger={false}>
              <SelectItem value={A_NUMBER}>{AVALON_LIST_WATCH.aNumber}</SelectItem>
              {others.map((field) => (
                <SelectItem key={field.key} value={field.key}>
                  {field.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {draft.other === "" ? (
            <div className="w-24">
              <Input
                size="sm"
                inputMode="decimal"
                aria-label={AVALON_LIST_WATCH.number}
                value={draft.number}
                disabled={changes.busy}
                autoComplete="off"
                onChange={(event) => setDraft({ ...draft, number: event.target.value })}
              />
            </div>
          ) : null}
          <Button type="submit" size="xs" disabled={changes.busy}>
            {AVALON_LIST_WATCH.save}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={changes.busy}
            onClick={() => {
              changes.dismiss();
              setDraft(null);
            }}
          >
            {AVALON_LIST_WATCH.cancel}
          </Button>
        </form>
      )}
      {changes.problem === null ? null : (
        <Alert variant="error">
          <AlertDescription>{changes.problem}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

function AvalonListSettings(
  props: AvalonWorkTarget & { readonly def: AvalonListDefinition; readonly onClose: () => void },
) {
  const { def, orgId } = props;
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const changes = useAvalonListChanges(props);
  const [draft, setDraft] = useState(() => avalonListEditDraftOf(def));
  const ids = {
    name: useId(),
    states: useId(),
    categories: useId(),
    payments: useId(),
    team: useId(),
  };
  const locked = def.builtIn;
  const save = async () => {
    const checked = avalonListEditInput(orgId, def, draft);
    if (!checked.ok) return changes.setProblem(checked.problem);
    if (checked.input === null || (await changes.send(checked.input))) props.onClose();
  };
  const change = (patch: {
    readonly archived?: boolean;
    readonly retireFields?: ReadonlyArray<string>;
    readonly restoreFields?: ReadonlyArray<string>;
  }) => changes.send({ orgId, list: def.list, rev: def.rev, ...patch });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !changes.busy) props.onClose();
      }}
    >
      <DialogPopup className="max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{AVALON_LISTS.edit.title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-5">
              {locked ? (
                <p className="text-sm text-muted-foreground">{AVALON_LISTS.edit.builtIn}</p>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.name}>{AVALON_LISTS.edit.name}</Label>
                <Input
                  id={ids.name}
                  value={draft.name}
                  maxLength={AVALON_LIST_LABEL_MAX}
                  disabled={locked || changes.busy}
                  autoComplete="off"
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </div>
              <fieldset className="flex flex-col gap-2" aria-labelledby={ids.states}>
                <legend id={ids.states} className="text-sm font-medium text-foreground">
                  {AVALON_LISTS.edit.states}
                </legend>
                {def.states.map((state) => (
                  <div key={state} className="flex items-center gap-2">
                    <AvalonWorkStateIcon state={state} />
                    <Input
                      aria-label={`Name for ${avalonListStateLabel(null, state).toLowerCase()}`}
                      value={draft.stateLabels[state] ?? ""}
                      maxLength={AVALON_LIST_LABEL_MAX}
                      disabled={locked || changes.busy}
                      autoComplete="off"
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          stateLabels: { ...draft.stateLabels, [state]: event.target.value },
                        })
                      }
                    />
                  </div>
                ))}
              </fieldset>
              {def.categories.length === 0 ? null : (
                <fieldset className="flex flex-col gap-2" aria-labelledby={ids.categories}>
                  <legend id={ids.categories} className="text-sm font-medium text-foreground">
                    {AVALON_LISTS.edit.categories}
                  </legend>
                  {def.categories.map((held) => (
                    <div key={held} className="flex items-center gap-2">
                      <span className="w-28 shrink-0 truncate text-xs text-muted-foreground">
                        {avalonCategoryLabel(held, null)}
                      </span>
                      <Input
                        aria-label={`Name for ${avalonCategoryLabel(held, null)}`}
                        value={draft.categoryLabels[held] ?? ""}
                        placeholder={avalonCategoryLabel(held, null)}
                        maxLength={AVALON_LIST_LABEL_MAX}
                        disabled={locked || changes.busy}
                        autoComplete="off"
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            categoryLabels: { ...draft.categoryLabels, [held]: event.target.value },
                          })
                        }
                      />
                    </div>
                  ))}
                </fieldset>
              )}
              {ownerLevel && avalonListCanTogglePayments(def) ? (
                <div className="flex items-start gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Label htmlFor={ids.payments}>{AVALON_LISTS.edit.payments}</Label>
                    <p className="text-xs text-muted-foreground">
                      {AVALON_LISTS.edit.paymentsDetail}
                    </p>
                  </div>
                  <Switch
                    id={ids.payments}
                    checked={draft.payments}
                    disabled={changes.busy}
                    onCheckedChange={(payments) => setDraft({ ...draft, payments })}
                  />
                </div>
              ) : null}
              {ownerLevel && avalonListCanOpenToTeam(def) ? (
                <div className="flex items-start gap-3">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <Label htmlFor={ids.team}>{AVALON_LISTS.edit.team}</Label>
                    <p className="text-xs text-muted-foreground">{AVALON_LISTS.edit.teamDetail}</p>
                  </div>
                  <Switch
                    id={ids.team}
                    checked={draft.team}
                    disabled={changes.busy}
                    onCheckedChange={(team) => setDraft({ ...draft, team })}
                  />
                </div>
              ) : null}
              {def.fields.length === 0 ? null : (
                <AvalonWorkSection title={AVALON_LISTS.edit.fields}>
                  <ul className="flex flex-col gap-1">
                    {def.fields.map((field) => {
                      const canChangeField =
                        !locked &&
                        (ownerLevel ||
                          (field.type !== "money" && !(field.sensitive && field.type !== "file")));
                      return (
                        <li key={field.key} className="flex items-center gap-3">
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span
                              className={cn(
                                "truncate text-sm",
                                field.retired ? "text-muted-foreground" : "text-foreground",
                              )}
                            >
                              {field.label}
                            </span>
                            {field.retired ? (
                              <span className="text-xs text-muted-foreground">
                                {AVALON_LISTS.edit.retired}
                              </span>
                            ) : null}
                          </span>
                          {canChangeField ? (
                            <Button
                              type="button"
                              size="xs"
                              variant="outline"
                              disabled={changes.busy}
                              onClick={() =>
                                void change(
                                  field.retired
                                    ? { restoreFields: [field.key] }
                                    : { retireFields: [field.key] },
                                )
                              }
                            >
                              {field.retired ? AVALON_LISTS.edit.restore : AVALON_LISTS.edit.retire}
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </AvalonWorkSection>
              )}
              {changes.problem === null ? null : (
                <Alert variant="error">
                  <AlertDescription>{changes.problem}</AlertDescription>
                </Alert>
              )}
            </div>
          </DialogPanel>
          <DialogFooter>
            {locked || !avalonListOffersArchiveOrRestore(def, ownerLevel) ? null : (
              <div className="me-auto">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={changes.busy}
                  title={def.archivedAt === null ? AVALON_LISTS.edit.archiveDetail : undefined}
                  onClick={() =>
                    void change({ archived: def.archivedAt === null }).then((ok) => {
                      if (ok) props.onClose();
                    })
                  }
                >
                  {def.archivedAt === null
                    ? AVALON_LISTS.edit.archive
                    : AVALON_LISTS.edit.restoreList}
                </Button>
              </div>
            )}
            <Button type="button" variant="outline" disabled={changes.busy} onClick={props.onClose}>
              {AVALON_LISTS.edit.cancel}
            </Button>
            <Button type="submit" disabled={locked || changes.busy} aria-busy={changes.busy}>
              {AVALON_LISTS.edit.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
