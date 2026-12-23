import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { kinCellText } from "@t3tools/client-runtime/kin/engine/cells";
import {
  kinBoardLane,
  kinViewControls,
  type KinViewQuery,
} from "@t3tools/client-runtime/kin/engine/lists";
import { KIN_COLUMN_COPY, kinColumnFields } from "@t3tools/client-runtime/kin/engine/column";
import { KIN_MANY_COPY } from "@t3tools/client-runtime/kin/engine/many";
import type {
  KinListLook,
  KinListView,
  KinTabsLook,
} from "@t3tools/client-runtime/kin/engine/lookTypes";
import { kinWorkDueLabel } from "@t3tools/client-runtime/kin/kinWork";
import type { KinEngineColumn, KinEngineSavedView } from "@t3tools/contracts";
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
import { KinDayField } from "../components/KinDayField";
import { KinTabChips } from "../components/KinTabChips";
import { useKinTextGrows } from "../components/kinTextGrows";
import {
  engineClearSort,
  engineDayAfter,
  engineFilterChoices,
  engineFilterOf,
  engineFindsKind,
  engineGrouped,
  engineSorted,
  engineToggled,
  engineWithFilter,
  type EngineFilter,
} from "./engineQuery";
import type { EngineListState } from "./EngineLists";

/** On a record's own page, fewer sub-records than this are quicker to scan than narrow. */
const WORTH_NARROWING = 6;
const VIEW_ICONS: Record<KinListView, string> = {
  rows: "list.bullet",
  board: "rectangle.split.3x1",
  calendar: "calendar.badge.clock",
};

interface Choosing {
  readonly item: AppBarMenuItem;
  /** What is chosen now, said on a chip that takes it off again. */
  readonly on: string | null;
}

/** Everything one column can be narrowed to, as its own part of the menu. */
function filterItem(input: {
  readonly column: KinEngineColumn;
  readonly list: KinListLook;
  readonly query: KinViewQuery;
  readonly people: ReadonlyMap<string, string>;
  readonly picked: ReadonlyMap<string, string>;
  readonly currency: string;
  readonly now: Date;
  readonly zone: string | null;
  readonly today: string;
  readonly gt: ReturnType<typeof useGT>;
  readonly onChange: (query: KinViewQuery) => void;
  readonly onAsk: (column: KinEngineColumn) => void;
}): Choosing {
  const { column, gt, query, today, onChange } = input;
  const { name, label, type } = column;
  const held = engineFilterOf(query, name);
  const id = `filter:${name}`;
  const put = (filter: Omit<EngineFilter, "name"> | null) =>
    onChange(engineWithFilter(query, name, filter));
  const choices = engineFilterChoices(
    column,
    input.list.block.rows,
    { yes: gt`Yes`, no: gt`No`, chosen: gt`Chosen earlier` },
    held?.is?.filter((one): one is string => one !== null),
    type._tag === "person" ? input.people : input.picked,
  );
  const values = choices?.kind === "values" ? choices.of : [];
  const spans =
    choices?.kind === "days"
      ? [
          { id: "past", title: gt`Before today`, before: today },
          { id: "today", title: gt`Today`, from: today, before: engineDayAfter(today, 1) },
          { id: "week", title: gt`Next 7 days`, from: today, before: engineDayAfter(today, 7) },
          { id: "month", title: gt`Next 30 days`, from: today, before: engineDayAfter(today, 30) },
          {
            id: "last",
            title: gt`Last 14 days`,
            from: engineDayAfter(today, -14),
            before: engineDayAfter(today, 1),
          },
        ]
      : [];
  const span =
    held?.from === undefined && held?.before === undefined
      ? undefined
      : spans.find((one) => one.from === held.from && one.before === held.before);
  const dated = held?.from !== undefined || held?.before !== undefined;
  const ranged = held?.min !== undefined || held?.max !== undefined;
  const ask =
    type._tag === "date"
      ? { title: gt`Other days…`, selected: dated && span === undefined }
      : type._tag === "money" || type._tag === "number"
        ? { title: gt`From and to…`, selected: ranged }
        : type._tag === "text"
          ? { title: gt`Contains…`, selected: held?.contains !== undefined }
          : engineFindsKind(column) !== null
            ? { title: gt`Choose…`, selected: false }
            : null;
  const blanks = [
    { id: "blank", title: gt`Blank`, blank: true },
    { id: "filled", title: gt`Not blank`, blank: false },
  ];
  const day = (value: string) => kinWorkDueLabel(value, input.now, input.zone);
  const size = (value: number) =>
    type._tag === "money"
      ? (kinCellText(
          { _tag: "money" },
          {
            _tag: "money",
            amounts: [{ minor: value, currency: held?.currency ?? input.currency }],
          },
          { now: input.now.getTime() },
        ) ?? String(value))
      : String(value);
  const words = (filter: EngineFilter): string => {
    if (filter.blank !== undefined) return filter.blank ? gt`Blank` : gt`Not blank`;
    if (filter.contains !== undefined) return gt`contains “${{ text: filter.contains }}”`;
    if (span !== undefined) return span.title;
    const { from, before, min, max } = filter;
    if (from !== undefined && before !== undefined)
      return gt`${{ from: day(from) }} to ${{ to: day(engineDayAfter(before, -1)) }}`;
    if (from !== undefined) return gt`from ${{ from: day(from) }}`;
    if (before !== undefined) return gt`until ${{ to: day(engineDayAfter(before, -1)) }}`;
    if (min !== undefined && max !== undefined)
      return gt`${{ from: size(min) }} to ${{ to: size(max) }}`;
    if (min !== undefined) return gt`${{ from: size(min) }} or more`;
    if (max !== undefined) return gt`${{ to: size(max) }} or less`;
    return (filter.is ?? [])
      .map((value) =>
        value === null ? gt`Blank` : (values.find((one) => one.id === value)?.label ?? value),
      )
      .join(", ");
  };
  return {
    on: held === undefined ? null : `${label}: ${words(held)}`,
    item: {
      id,
      title: label,
      items: [
        ...values.map((one) => ({
          id: `${id}:${one.id}`,
          title: one.label,
          selected: held?.is?.includes(one.id) === true,
          onPress: () => onChange(engineToggled(query, name, one.id)),
        })),
        ...spans.map((one) => ({
          id: `${id}:${one.id}`,
          title: one.title,
          selected: one === span,
          onPress: () =>
            put(
              one === span ? null : { ...(one.from ? { from: one.from } : {}), before: one.before },
            ),
        })),
        ...(ask === null ? [] : [{ id: `${id}:ask`, ...ask, onPress: () => input.onAsk(column) }]),
        {
          id: `${id}:blanks`,
          inline: true,
          items: blanks.map((one) => ({
            id: `${id}:${one.id}`,
            title: one.title,
            selected: held?.blank === one.blank,
            onPress: () => put(held?.blank === one.blank ? null : { blank: one.blank }),
          })),
        },
      ],
    },
  };
}

/** What a list asks for that a menu can't hold. */
export type EngineListAsk =
  | { readonly kind: "filter"; readonly column: KinEngineColumn }
  /** Names a new view, or changes `view`. */
  | { readonly kind: "view"; readonly view: KinEngineSavedView | null };

/** The views kept for this list, and keeping how it looks now as one. */
function savedItems(input: {
  readonly label: string;
  readonly state: EngineListState;
  readonly gt: ReturnType<typeof useGT>;
  readonly onAsk: (ask: EngineListAsk) => void;
}): ReadonlyArray<AppBarMenuItem> {
  const { gt, state } = input;
  const { activeView: active, saved } = state;
  const pick = (views: ReadonlyArray<KinEngineSavedView>, icon: string) =>
    views.map((one) => ({
      id: `saved:${one.id}`,
      title: one.name,
      icon,
      selected: one.id === active?.id,
      onPress: () => state.applyView(one),
    }));
  const mine = pick(
    saved.filter((one) => !one.shared),
    "star",
  );
  const shared = pick(
    saved.filter((one) => one.shared),
    "person.2",
  );
  const group = (id: string, title: string, items: ReadonlyArray<AppBarMenuItem>) =>
    items.length === 0 ? [] : [{ id, title, inline: true, items }];
  return [
    ...(saved.length === 0
      ? []
      : [
          {
            id: "saved:none",
            title: input.label,
            selected: active === null,
            onPress: () => state.applyView(null),
          },
        ]),
    ...group("saved:shared", gt`For everyone`, shared),
    ...group("saved:mine", gt`Just for me`, mine),
    {
      id: "saved:acts",
      inline: true,
      items: [
        ...(active?.canEdit === true && state.dirty
          ? [
              {
                id: "saved:update",
                title: gt`Save changes to “${{ name: active.name }}”`,
                onPress: () =>
                  void state.saveView({ id: active.id, name: active.name, shared: active.shared }),
              },
            ]
          : []),
        {
          id: "saved:new",
          title: gt`Save current view…`,
          onPress: () => input.onAsk({ kind: "view", view: null }),
        },
        ...(active?.canEdit === true
          ? [
              {
                id: "saved:edit",
                title: gt`Edit “${{ name: active.name }}”…`,
                onPress: () => input.onAsk({ kind: "view", view: active }),
              },
              {
                id: "saved:remove",
                title: gt`Remove “${{ name: active.name }}”`,
                destructive: true,
                onPress: () => void state.deleteView(active.id),
              },
            ]
          : []),
      ],
    },
  ];
}

/** A list's name and total, one button for how to look at it, and what is switched on. */
export function EngineListHead(props: {
  readonly list: KinListLook;
  /** The other lists in this one's place, each a tap away. */
  readonly tabs: KinTabsLook | null;
  readonly onTab: (place: string, list: string) => void;
  readonly state: EngineListState;
  readonly people: ReadonlyMap<string, string>;
  /** Names of the records picked in a filter here, by id. */
  readonly picked: ReadonlyMap<string, string>;
  /** What an amount is typed in. */
  readonly currency: string;
  readonly onAsk: (ask: EngineListAsk) => void;
  /** Chooses several of its records, to change them together. */
  readonly onSelect: (() => void) | undefined;
  /** Types one field down the list, a value on each record. */
  readonly onFill: ((field: string) => void) | undefined;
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
  const controls = kinViewControls(block);
  const sortable = controls.sort;
  const changed =
    Boolean(query.filters?.length) ||
    query.sort !== undefined ||
    query.group !== undefined ||
    state.saved.length > 0;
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
    ? controls.filter.map((column) =>
        filterItem({
          column,
          list,
          query,
          people: props.people,
          picked: props.picked,
          currency: props.currency,
          now: props.now,
          zone: props.zone,
          today,
          gt,
          onChange: change,
          onAsk: (one) => props.onAsk({ kind: "filter", column: one }),
        }),
      )
    : [];
  const board = list.view === "board";
  // A calendar is already by day, and a board's lanes have to be something a card can move along.
  const groups =
    list.view === "calendar"
      ? []
      : controls.group.filter(
          (column) => !board || kinBoardLane(block, column.name, undefined) !== undefined,
        );
  const groupItems = [
    {
      id: "group:usual",
      title: block.by === undefined ? gt`No groups` : gt`Usual groups`,
      group: undefined,
    },
    ...(board || block.by === undefined
      ? []
      : [{ id: "group:none", title: gt`No groups`, group: null }]),
    ...groups.map((column) => ({
      id: `group:${column.name}`,
      title: column.label,
      group: column.name,
    })),
  ].map(({ group, ...item }) => ({
    ...item,
    selected: query.group === group,
    onPress: () => change(engineGrouped(query, group)),
  }));
  const grouped =
    query.group === null ? null : groups.find((column) => column.name === query.group);
  const { onFill } = props;
  const fills = (onFill === undefined ? [] : kinColumnFields(block, list.titleColumn)).map(
    (column) => ({
      id: `fill:${column.name}`,
      title: column.label,
      onPress: () => onFill?.(column.name),
    }),
  );
  const [fill, ...others] = fills;
  // One field is named right in the menu; several wait behind one item.
  const fillItems: ReadonlyArray<AppBarMenuItem> =
    fill === undefined
      ? []
      : others.length === 0
        ? [{ ...fill, title: m(KIN_COLUMN_COPY.fillInOne(fill.title)), icon: "square.and.pencil" }]
        : [
            {
              id: "fill",
              title: m(KIN_COLUMN_COPY.fillIn),
              icon: "square.and.pencil",
              items: fills,
            },
          ];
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
              onPress: () => state.setView(view),
            })),
          },
        ]
      : []),
    ...(filters.length > 0
      ? [
          {
            id: "filters",
            title: gt`Filter by`,
            icon: "line.3.horizontal.decrease",
            items: filters.map((one) => one.item),
          },
        ]
      : []),
    ...(narrows && sortItems.length > 0
      ? [{ id: "sort", title: gt`Sort by`, icon: "arrow.up.arrow.down", items: sortItems }]
      : []),
    ...(narrows && groups.length > 0
      ? [{ id: "group", title: gt`Group by`, icon: "list.bullet.indent", items: groupItems }]
      : []),
    ...(narrows && state.live
      ? [
          {
            id: "saved",
            title: gt`Saved views`,
            icon: "star",
            items: savedItems({ label: list.label, state, gt, onAsk: props.onAsk }),
          },
        ]
      : []),
    ...(props.onSelect === undefined || list.count === 0
      ? []
      : [
          {
            id: "select",
            inline: true,
            items: [
              {
                id: "select:several",
                title: m(KIN_MANY_COPY.selectSeveral),
                icon: "checkmark.circle",
                onPress: props.onSelect,
              },
              ...fillItems,
            ],
          },
        ]),
  ];
  const narrowings = [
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
    ...(grouped === undefined || (grouped === null && board)
      ? []
      : [
          {
            id: "grouped",
            label: grouped === null ? gt`No groups` : gt`By ${{ field: grouped.label }}`,
            off: () => change(engineGrouped(query, undefined)),
          },
        ]),
  ];
  const { activeView } = state;
  // An unchanged view's name already says what it narrows to.
  const chosen =
    activeView === null
      ? narrowings
      : [
          {
            id: "saved",
            label: state.dirty ? gt`${{ view: activeView.name }}, changed` : activeView.name,
            off: () => state.applyView(null),
          },
          ...(state.dirty ? narrowings : []),
        ];
  const home = list.from === null || list.from === list.label ? null : list.from;
  // The tab above already says its name and count.
  const title =
    tabs === null ? [list.label, home].filter(Boolean).join(" · ") : (home ?? list.label);
  const detail =
    tabs === null && list.count > 0
      ? [String(list.count), list.total].filter(Boolean).join(" · ")
      : list.total;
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
            <KinTabChips
              label={gt`Lists here`}
              tabs={tabs.lists.map((one) => ({
                id: one.id,
                label: one.count === 0 ? one.label : `${one.label} · ${one.count}`,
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
      {state.saveProblem === null ? null : (
        <Notice tone="danger" message={state.saveProblem} onDismiss={state.clearSaveProblem} />
      )}
      {state.failed === null ? null : (
        <Notice
          message={state.failed.problem}
          {...(state.failed.retry ? { action: { label: m(KIN_RETRY), onPress: state.retry } } : {})}
        />
      )}
    </View>
  );
}
