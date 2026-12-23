import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  avalonListControls,
  type AvalonListQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import type {
  AvalonListLook,
  AvalonListView,
  AvalonTabsLook,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type { AvalonEngineColumn } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import type { AppBarMenuItem } from "../../../components/ui/AppBar.types";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import {
  findAppBarMenuItem,
  menuActionsFromAppBarItems,
} from "../../../components/ui/menuActionItems";
import { Notice } from "../../../components/ui/Notice";
import { GroupHeading } from "../../../components/ui/RecordRow";
import { AvalonDayField } from "../components/AvalonDayField";
import { AvalonTabChips } from "../components/AvalonTabChips";
import { useAvalonTextGrows } from "../components/avalonTextGrows";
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
const VIEW_ICONS: Record<AvalonListView, string> = {
  rows: "list.bullet",
  board: "square.grid.2x2",
  calendar: "calendar.badge.clock",
};
const DAY_MS = 86_400_000;
const shift = (day: string, by: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);

interface Choosing {
  readonly item: AppBarMenuItem;
  /** What is chosen now, said on a chip that takes it off again. */
  readonly on: string | null;
}

/** Everything one column can be narrowed to, as its own part of the menu. */
function filterItem(input: {
  readonly column: AvalonEngineColumn;
  readonly list: AvalonListLook;
  readonly query: AvalonListQuery;
  readonly today: string;
  readonly gt: ReturnType<typeof useGT>;
  readonly onChange: (query: AvalonListQuery) => void;
}): Choosing | null {
  const { column, gt, query, today, onChange } = input;
  const { name, label } = column;
  const held = engineFilterOf(query, name);
  const choices = engineFilterChoices(
    column,
    input.list.block.rows,
    { yes: gt`Yes`, no: gt`No` },
    held?.is?.filter((one): one is string => one !== null),
  );
  if (choices === null) return null;
  const id = `filter:${name}`;
  if (choices.kind === "values") {
    const on = held?.is ?? [];
    const picked = choices.of.filter((one) => on.includes(one.id));
    return {
      on: picked.length === 0 ? null : `${label}: ${picked.map((one) => one.label).join(", ")}`,
      item: {
        id,
        title: label,
        items: choices.of.map((one) => ({
          id: `${id}:${one.id}`,
          title: one.label,
          selected: on.includes(one.id),
          onPress: () => onChange(engineToggled(query, name, one.id)),
        })),
      },
    };
  }
  const spans = [
    { id: "past", title: gt`Before today`, before: today },
    { id: "today", title: gt`Today`, from: today, before: shift(today, 1) },
    { id: "week", title: gt`Next 7 days`, from: today, before: shift(today, 7) },
    { id: "month", title: gt`Next 30 days`, from: today, before: shift(today, 30) },
  ];
  const span = spans.find((one) => one.from === held?.from && one.before === held?.before);
  return {
    on: held === undefined ? null : `${label}: ${span?.title ?? held.from ?? ""}`,
    item: {
      id,
      title: label,
      items: spans.map((one) => ({
        id: `${id}:${one.id}`,
        title: one.title,
        selected: one === span,
        onPress: () =>
          onChange(
            engineWithFilter(
              query,
              name,
              one === span ? null : { ...(one.from ? { from: one.from } : {}), before: one.before },
            ),
          ),
      })),
    },
  };
}

/** A list's name and total, one button for how to look at it, and what is switched on. */
export function EngineListHead(props: {
  readonly list: AvalonListLook;
  /** The other lists in this one's place, each a tap away. */
  readonly tabs: AvalonTabsLook | null;
  readonly onTab: (place: string, list: string) => void;
  readonly state: EngineListState;
  readonly onView: (view: AvalonListView) => void;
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
  const grows = useAvalonTextGrows();
  const { list, state, tabs, today } = props;
  const { block } = list;
  const { query, setQuery: change } = state;
  const controls = avalonListControls(block);
  const sortable = engineSortableColumns(controls.sort);
  const changed = Boolean(query.filters?.length) || query.sort !== undefined;
  const narrows =
    props.fixed !== true &&
    (changed || list.count >= (props.onRecord === true ? WORTH_NARROWING : 2));
  const names: Record<AvalonListView, string> = {
    rows: gt`List`,
    board: gt`Board`,
    calendar: gt`Calendar`,
  };
  const sorted = sortable.find((column) => column.name === query.sort?.name);
  const sortWord = (column: AvalonEngineColumn, down: boolean) =>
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
  const sortItems = sortable.flatMap((column) => {
    const isOn = query.sort?.name === column.name;
    const either = ["date", "money", "number"].includes(column.type._tag);
    return (either ? [false, true] : [isOn && query.sort?.down !== true]).map((down) => ({
      id: `sort:${column.name}:${down ? "down" : "up"}`,
      title: sortWord(column, down),
      selected: isOn && Boolean(query.sort?.down) === down,
      onPress: () => change(engineSorted(query, column.name, down)),
    }));
  });
  const filters = narrows
    ? controls.filter.flatMap(
        (column) => filterItem({ column, list, query, today, gt, onChange: change }) ?? [],
      )
    : [];
  const items: ReadonlyArray<AppBarMenuItem> = [
    ...(list.views.length > 1
      ? [
          {
            id: "views",
            inline: true,
            items: list.views.map((view) => ({
              id: `view:${view}`,
              title: names[view],
              icon: VIEW_ICONS[view],
              selected: view === list.view,
              onPress: () => props.onView(view),
            })),
          },
        ]
      : []),
    ...(filters.length > 0
      ? [{ id: "filters", inline: true, items: filters.map((one) => one.item) }]
      : []),
    ...(narrows && sortItems.length > 0
      ? [{ id: "sort", title: gt`Sort by`, icon: "arrow.up.arrow.down", items: sortItems }]
      : []),
  ];
  const chosen = [
    ...filters.flatMap(({ item, on }) =>
      on === null
        ? []
        : [
            {
              id: item.id,
              label: on,
              off: () => change(engineWithFilter(query, item.id.slice("filter:".length), null)),
            },
          ],
    ),
    ...(sorted === undefined
      ? []
      : [
          {
            id: "sorted",
            label: sortWord(sorted, query.sort?.down === true),
            off: () => change(engineClearSort(query)),
          },
        ]),
  ];
  const home = list.from === null || list.from === list.label ? null : list.from;
  // The tab above already says its name and count.
  const title =
    tabs === null ? [list.label, home].filter(Boolean).join(" · ") : (home ?? list.label);
  const detail =
    tabs === null ? [String(list.count), list.total].filter(Boolean).join(" · ") : list.total;
  const { on } = block;
  const from = on === undefined ? undefined : engineFilterOf(query, on)?.from;
  // Beside tabs, a line that would only repeat the open one is left out.
  const titled = tabs === null || home !== null || list.total !== null;
  const looks =
    items.length === 0 ? null : (
      <Menu
        title={gt`Show ${{ list: list.label }}`}
        actions={menuActionsFromAppBarItems(items)}
        onPressAction={({ nativeEvent }) => findAppBarMenuItem(items, nativeEvent.event)?.onPress()}
        accessible
        accessibilityRole="button"
        accessibilityLabel={gt`View, filter and sort ${{ list: list.label }}`}
      >
        <View pointerEvents="none" className="-my-3 -me-2 size-11 items-center justify-center">
          <SymbolView
            name={
              chosen.length > 0
                ? "line.3.horizontal.decrease.circle.fill"
                : "line.3.horizontal.decrease"
            }
            size={18}
            tintColorClassName={chosen.length > 0 ? "accent-primary" : "accent-icon-muted"}
          />
        </View>
      </Menu>
    );
  return (
    <View className="gap-3">
      {tabs === null ? null : (
        <View className="flex-row items-center">
          {/* Its strip runs past its own edge, so the button beside it keeps that much clear. */}
          <View className={titled ? "min-w-0 flex-1" : "min-w-0 flex-1 pe-4"}>
            <AvalonTabChips
              label={gt`Lists here`}
              tabs={tabs.lists.map((one) => ({
                id: one.id,
                label: `${one.label} · ${one.count}`,
                selected: one.id === list.id,
                onPress: () => props.onTab(tabs.id, one.id),
              }))}
            />
          </View>
          {titled ? null : looks}
        </View>
      )}
      {titled ? (
        <View className="flex-row items-center gap-1">
          <View className="min-w-0 flex-1">
            <GroupHeading title={title} {...(detail === null ? {} : { detail })} />
          </View>
          {looks}
        </View>
      ) : null}
      {list.same.length === 0 ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {list.same.map((cell) => `${cell.label}: ${cell.text ?? ""}`).join(" · ")}
        </Text>
      )}
      {list.view === "calendar" && on !== undefined && props.fixed !== true ? (
        <ListSection>
          <AvalonDayField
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
      {chosen.length === 0 ? null : (
        <View className="flex-row flex-wrap items-center gap-x-2">
          {chosen.map((one) => (
            <View key={one.id} className="min-h-11 justify-center">
              <Chip
                selected
                label={one.label}
                accessibilityLabel={gt`Remove ${{ filter: one.label }}`}
                trailingIcon="xmark"
                wrap={grows}
                onPress={one.off}
              />
            </View>
          ))}
        </View>
      )}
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
          {...(state.failed.retry
            ? { action: { label: m(AVALON_RETRY), onPress: state.retry } }
            : {})}
        />
      )}
    </View>
  );
}
