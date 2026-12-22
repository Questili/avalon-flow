import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinListControls, type KinListQuery } from "@t3tools/client-runtime/kin/engine/lists";
import type {
  KinListLook,
  KinListView,
  KinTabsLook,
} from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineColumn } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import { Notice } from "../../../components/ui/Notice";
import { GroupHeading } from "../../../components/ui/RecordRow";
import { KinDayField } from "../components/KinDayField";
import { KinSegmentedControl } from "../components/KinSegmentedControl";
import { KinTabChips } from "../components/KinTabChips";
import { useKinTextGrows } from "../components/kinTextGrows";
import {
  engineClearSort,
  engineFilterChoices,
  engineFilterOf,
  engineSortableColumns,
  engineSorted,
  engineToggled,
  engineWithFilter,
} from "./engineQuery";
import type { EngineListState } from "./EngineLists";

/** On a record's own page, fewer sub-records than this are quicker to scan than narrow. */
const WORTH_NARROWING = 6;
const USUAL_SORT = "__usual__";
const DAY_MS = 86_400_000;
const shift = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

/** A chip that opens its own menu. */
function MenuChip(props: {
  readonly title: string;
  readonly label: string;
  readonly selected: boolean;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly on: boolean;
  }>;
  readonly onPick: (id: string) => void;
}) {
  const grows = useKinTextGrows();
  return (
    <Menu
      title={props.title}
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.label}
      actions={props.options.map((one) => ({
        id: one.id,
        title: one.title,
        state: one.on ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) => props.onPick(nativeEvent.event)}
    >
      <View pointerEvents="none" className="min-h-11 justify-center">
        <Chip
          label={props.label}
          selected={props.selected}
          trailingIcon="chevron.down"
          wrap={grows}
        />
      </View>
    </Menu>
  );
}

function FilterChip(props: {
  readonly column: KinEngineColumn;
  readonly list: KinListLook;
  readonly query: KinListQuery;
  readonly today: string;
  readonly onChange: (query: KinListQuery) => void;
}) {
  const gt = useGT();
  const { column, query, today } = props;
  const held = engineFilterOf(query, column.name);
  const choices = engineFilterChoices(
    column,
    props.list.block.rows,
    { yes: gt`Yes`, no: gt`No` },
    held?.is?.filter((one): one is string => one !== null),
  );
  if (choices === null) return null;
  if (choices.kind === "values") {
    const on = held?.is ?? [];
    const picked = choices.of.filter((one) => on.includes(one.id));
    return (
      <MenuChip
        title={column.label}
        label={
          picked.length === 0
            ? column.label
            : `${column.label}: ${picked.map((one) => one.label).join(", ")}`
        }
        selected={picked.length > 0}
        options={choices.of.map((one) => ({
          id: one.id,
          title: one.label,
          on: on.includes(one.id),
        }))}
        onPick={(id) => props.onChange(engineToggled(query, column.name, id))}
      />
    );
  }
  const spans = [
    { id: "past", title: gt`Before today`, before: today },
    { id: "today", title: gt`Today`, from: today, before: shift(today, 1) },
    { id: "week", title: gt`Next 7 days`, from: today, before: shift(today, 7) },
    { id: "month", title: gt`Next 30 days`, from: today, before: shift(today, 30) },
  ];
  const span = spans.find((one) => one.from === held?.from && one.before === held?.before);
  return (
    <MenuChip
      title={column.label}
      label={held === undefined ? column.label : `${column.label}: ${span?.title ?? held.from}`}
      selected={held !== undefined}
      options={spans.map((one) => ({
        id: one.id,
        title: one.title,
        on: held !== undefined && one === span,
      }))}
      onPick={(id) => {
        const next = spans.find((one) => one.id === id);
        if (next === undefined) return;
        props.onChange(
          engineWithFilter(
            query,
            column.name,
            held !== undefined && next === span
              ? null
              : { ...(next.from ? { from: next.from } : {}), before: next.before },
          ),
        );
      }}
    />
  );
}

/** A list's name and total, and below them the ways to look at it: its views, filters and order. */
export function EngineListHead(props: {
  readonly list: KinListLook;
  /** The other lists in this one's place, each a tap away. */
  readonly tabs: KinTabsLook | null;
  readonly onTab: (place: string, list: string) => void;
  readonly state: EngineListState;
  readonly onView: (view: KinListView) => void;
  readonly now: Date;
  readonly zone: string | null;
  readonly today: string;
  /** Draft pages show what an agent wrote; nothing in them can be asked for again. */
  readonly fixed?: boolean;
  /** True when this list sits inside a record's page rather than as a Space's own list. */
  readonly onRecord?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const grows = useKinTextGrows();
  const { list, state, tabs, today } = props;
  const { block } = list;
  const { query, setQuery: change } = state;
  const controls = kinListControls(block);
  const sortable = engineSortableColumns(controls.sort);
  const changed = Boolean(query.filters?.length) || query.sort !== undefined;
  const narrows =
    props.fixed !== true &&
    (changed || list.count >= (props.onRecord === true ? WORTH_NARROWING : 2));
  const names: Record<KinListView, string> = {
    rows: gt`List`,
    board: gt`Board`,
    calendar: gt`Calendar`,
  };
  const sorted = sortable.find((column) => column.name === query.sort?.name);
  const sortWord = (column: KinEngineColumn, down: boolean) =>
    column.type._tag === "date"
      ? down
        ? gt`${{ field: column.label }}, latest first`
        : gt`${{ field: column.label }}, earliest first`
      : column.type._tag === "money" || column.type._tag === "number"
        ? down
          ? gt`${{ field: column.label }}, most first`
          : gt`${{ field: column.label }}, least first`
        : down
          ? gt`${{ field: column.label }}, Z to A`
          : column.label;
  const sortOptions = [
    ...(sorted === undefined ? [] : [{ id: USUAL_SORT, title: gt`Usual order`, on: false }]),
    ...sortable.flatMap((column) =>
      column.type._tag === "date" || column.type._tag === "money" || column.type._tag === "number"
        ? [
            {
              id: `${column.name}:up`,
              title: sortWord(column, false),
              on: query.sort?.name === column.name && !query.sort.down,
            },
            {
              id: `${column.name}:down`,
              title: sortWord(column, true),
              on: query.sort?.name === column.name && query.sort.down === true,
            },
          ]
        : [
            {
              id: `${column.name}:toggle`,
              title:
                query.sort?.name === column.name && query.sort.down
                  ? sortWord(column, true)
                  : column.label,
              on: query.sort?.name === column.name,
            },
          ],
    ),
  ];
  const { on } = block;
  const from = on === undefined ? undefined : engineFilterOf(query, on)?.from;
  return (
    <View className="gap-3">
      {tabs === null ? null : (
        <KinTabChips
          label={gt`Lists here`}
          tabs={tabs.lists.map((one) => ({
            id: one.id,
            label: `${one.label} · ${one.count}`,
            selected: one.id === list.id,
            onPress: () => props.onTab(tabs.id, one.id),
          }))}
        />
      )}
      {tabs !== null && list.total === null ? null : (
        <GroupHeading
          title={
            list.from === null || list.from === list.label
              ? list.label
              : `${list.label} · ${list.from}`
          }
          detail={
            tabs === null
              ? [String(list.count), list.total].filter(Boolean).join(" · ")
              : (list.total ?? "")
          }
        />
      )}
      {list.same.length === 0 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {list.same.map((cell) => `${cell.label}: ${cell.text ?? ""}`).join(" · ")}
        </Text>
      )}
      {list.views.length > 1 ? (
        <KinSegmentedControl
          options={list.views.map((view) => ({ value: view, label: names[view] }))}
          selected={list.view}
          onSelect={props.onView}
        />
      ) : null}
      {list.view === "calendar" && on !== undefined && props.fixed !== true ? (
        <ListSection>
          <KinDayField
            label={gt`Go to a day`}
            icon="calendar.badge.clock"
            day={from ?? null}
            zone={props.zone}
            now={props.now}
            none={gt`Any day`}
            onPick={(day) =>
              change(engineWithFilter(query, on, day === null ? null : { from: day }))
            }
          />
        </ListSection>
      ) : null}
      {narrows ? (
        <View className="flex-row flex-wrap items-center gap-x-2">
          {controls.filter.map((column) => (
            <FilterChip
              key={column.name}
              column={column}
              list={list}
              query={query}
              today={today}
              onChange={change}
            />
          ))}
          {sortable.length === 0 ? null : (
            <MenuChip
              title={gt`Sort by`}
              label={
                sorted === undefined
                  ? gt`Sort`
                  : gt`Sorted by ${{ field: sortWord(sorted, query.sort?.down === true) }}`
              }
              selected={sorted !== undefined}
              options={sortOptions}
              onPick={(picked) => {
                if (picked === USUAL_SORT) return change(engineClearSort(query));
                const [name = "", way] = picked.split(":");
                if (way === "up") return change(engineSorted(query, name, false));
                if (way === "down") return change(engineSorted(query, name, true));
                change(engineSorted(query, name));
              }}
            />
          )}
          {changed ? (
            <View className="min-h-11 justify-center">
              <Chip
                label={gt`Clear`}
                accessibilityLabel={gt`Clear filters and sort`}
                icon="xmark"
                wrap={grows}
                onPress={() => change(query.search ? { search: query.search } : {})}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {state.fresh > 0 ? (
        <Button
          tone="secondary"
          size="compact"
          icon="arrow.up"
          label={gt`Show ${{ count: state.fresh }} new`}
          onPress={state.showNew}
        />
      ) : null}
      {state.failed === null ? null : (
        <Notice
          message={state.failed.problem}
          {...(state.failed.retry ? { action: { label: m(KIN_RETRY), onPress: state.retry } } : {})}
        />
      )}
    </View>
  );
}
