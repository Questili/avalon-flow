import { AVALON_ENGINE_BEHIND } from "@t3tools/contracts/avalonEngine";
import { AVALON_ENGINE_PAGE_COPY } from "@t3tools/client-runtime/avalon/engine/pageCopy";
import { avalonCellText } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  AVALON_COLUMN_COPY,
  avalonColumnFields,
} from "@t3tools/client-runtime/avalon/engine/column";
import {
  avalonBoardLane,
  avalonViewControls,
  type AvalonViewQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import type {
  AvalonListLook,
  AvalonListView,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { AVALON_MANY_COPY } from "@t3tools/client-runtime/avalon/engine/many";
import { avalonWorkDueLabel } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonEngineColumn } from "@t3tools/contracts/avalonEngine";
import type { AvalonEngineSavedView } from "@t3tools/contracts/avalonEngineViews";
import type { useGT, useMessages } from "gt-react-native";

import type { ConfirmDialogRequest } from "../../../components/ui/Dialog.types";
import {
  AVALON_ACTION_ICONS,
  type AvalonBarAct,
  type AvalonBarChoice,
  type AvalonMenuIcon,
} from "../components/avalonMenus";
import {
  engineClearSort,
  engineDayAfter,
  engineFilterChoices,
  engineFilterOf,
  engineFindsKind,
  engineGrouped,
  engineSectionSearchChip,
  engineSorted,
  engineToggled,
  engineWithFilter,
  type EngineFilter,
} from "./engineQuery";
import type { EngineListState } from "./EngineLists";

/** On a record's own page, fewer sub-records than this are quicker to scan than narrow. */
const WORTH_NARROWING = 6;
const VIEW_ICONS: Record<AvalonListView, AvalonMenuIcon> = {
  rows: "list.bullet",
  board: "rectangle.split.3x1",
  calendar: "calendar.badge.clock",
};

interface Choosing {
  readonly item: AvalonBarChoice;
  /** What is chosen now, said on a chip that takes it off again. */
  readonly on: string | null;
}

/** Everything one column can be narrowed to, as its own part of the menu. */
function filterItem(input: {
  readonly column: AvalonEngineColumn;
  readonly list: AvalonListLook;
  readonly query: AvalonViewQuery;
  readonly people: ReadonlyMap<string, string>;
  readonly picked: ReadonlyMap<string, string>;
  readonly currency: string;
  readonly now: Date;
  readonly zone: string | null;
  readonly today: string;
  readonly gt: ReturnType<typeof useGT>;
  readonly onChange: (query: AvalonViewQuery) => void;
  readonly onAsk: (column: AvalonEngineColumn) => void;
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
  const day = (value: string) => avalonWorkDueLabel(value, input.now, input.zone);
  const size = (value: number) =>
    type._tag === "money"
      ? (avalonCellText(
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
  | { readonly kind: "filter"; readonly column: AvalonEngineColumn }
  /** Names a new view, or changes `view`. */
  | { readonly kind: "view"; readonly view: AvalonEngineSavedView | null };

/** The views kept for this list, and keeping how it looks now as one. */
function savedItems(input: {
  readonly label: string;
  readonly spaceName: string;
  readonly flatGroups: boolean;
  readonly state: EngineListState;
  readonly gt: ReturnType<typeof useGT>;
  readonly m: ReturnType<typeof useMessages>;
  readonly onAsk: (ask: EngineListAsk) => void;
  readonly onConfirm?: ((request: ConfirmDialogRequest) => void) | undefined;
}): ReadonlyArray<AvalonBarAct> {
  const { gt, m, state } = input;
  const { activeView: active, saved } = state;
  const pick = (views: ReadonlyArray<AvalonEngineSavedView>, icon: AvalonMenuIcon) =>
    views.map((one) => ({
      id: `saved:${one.id}`,
      title: one.name,
      icon,
      selected: one.id === active?.id,
      onPress: () => state.applyView(one),
    }));
  const mine = pick(
    saved.filter((one) => !one.shared),
    AVALON_ACTION_ICONS.savedView,
  );
  const shared = pick(
    saved.filter((one) => one.shared),
    AVALON_ACTION_ICONS.everyone,
  );
  // Android's menu has no headings inside it: a titled part would hide its views one level down.
  const group = (
    id: string,
    title: string,
    items: ReturnType<typeof pick>,
  ): ReadonlyArray<AvalonBarAct> =>
    input.flatGroups
      ? items.map((item) => ({ ...item, subtitle: title }))
      : items.length === 0
        ? []
        : [{ id, title, inline: true, items }];
  const removeView = (view: AvalonEngineSavedView) => {
    if (state.saving) return;
    if (!view.shared) {
      void state.deleteView(view.id);
      return;
    }
    const request: ConfirmDialogRequest = {
      title: m(AVALON_ENGINE_PAGE_COPY.removeViewTitle(view.name)),
      message: m(AVALON_ENGINE_PAGE_COPY.removeSharedViewMessage(input.spaceName)),
      confirmText: m(AVALON_ENGINE_PAGE_COPY.removeViewConfirm),
      destructive: true,
      onConfirm: () => void state.deleteView(view.id),
    };
    input.onConfirm?.(request);
  };
  return [
    ...(saved.length === 0
      ? []
      : [
          {
            id: "saved:none",
            title: input.label,
            icon: VIEW_ICONS.rows,
            selected: active === null,
            onPress: () => state.applyView(null),
          },
        ]),
    ...group("saved:shared", gt`For everyone`, shared),
    ...group("saved:mine", m(AVALON_ENGINE_PAGE_COPY.justForMe), mine),
    {
      id: "saved:acts",
      inline: true,
      items: [
        ...(active?.canEdit === true && state.dirty
          ? [
              {
                id: "saved:update",
                title: gt`Save changes to “${{ name: active.name }}”`,
                icon: AVALON_ACTION_ICONS.save,
                disabled: state.saving,
                onPress: () =>
                  void state.saveView({ id: active.id, name: active.name, shared: active.shared }),
              },
            ]
          : []),
        {
          id: "saved:new",
          title: m(AVALON_ENGINE_PAGE_COPY.saveCurrentView),
          icon: AVALON_ACTION_ICONS.add,
          disabled: state.saving,
          onPress: () => input.onAsk({ kind: "view", view: null }),
        },
        ...(active?.canEdit === true
          ? [
              {
                id: "saved:edit",
                title: gt`Edit “${{ name: active.name }}”…`,
                icon: AVALON_ACTION_ICONS.edit,
                disabled: state.saving,
                onPress: () => input.onAsk({ kind: "view", view: active }),
              },
              {
                id: "saved:remove",
                title: gt`Remove “${{ name: active.name }}”`,
                icon: AVALON_ACTION_ICONS.remove,
                destructive: true,
                disabled: state.saving,
                onPress: () => removeView(active),
              },
            ]
          : []),
      ],
    },
  ];
}

/** Something switched on, said on a chip that takes it off again. */
export interface EngineListChosen {
  readonly id: string;
  readonly label: string;
  readonly off: () => void;
}

/** Every way to look at one list, for the page's own menu, and what is switched on. */
export function engineListMenu(props: {
  readonly list: AvalonListLook;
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
  /** Name of the Space, used when confirming deletion of a shared saved view. */
  readonly spaceName?: string | undefined;
  /** Confirms destructive saved-view deletion (shared views). */
  readonly onConfirm?: ((request: ConfirmDialogRequest) => void) | undefined;
  /** Current text shown in the page's search bar; per-list searches that differ surface a chip. */
  readonly barSearch?: string | undefined;
  /** True on platforms whose native menus lack inline section headings (Android). */
  readonly flatGroups?: boolean | undefined;
  readonly now: Date;
  readonly zone: string | null;
  readonly today: string;
  /** Draft pages show what an agent wrote; nothing in them can be asked for again. */
  readonly fixed: boolean;
  /** True when this list sits inside a record's page rather than as a Space's own list. */
  readonly onRecord: boolean;
  readonly gt: ReturnType<typeof useGT>;
  readonly m: ReturnType<typeof useMessages>;
}): {
  readonly items: ReadonlyArray<AvalonBarAct>;
  readonly chosen: ReadonlyArray<EngineListChosen>;
} {
  const { gt, list, m, state, today } = props;
  const { block } = list;
  const { query, setQuery: change } = state;
  const controls = avalonViewControls(block);
  const sortable = controls.sort;
  const changed =
    Boolean(query.search?.trim()) ||
    Boolean(query.filters?.length) ||
    query.sort !== undefined ||
    query.group !== undefined ||
    state.saved.length > 0 ||
    !state.matched;
  const narrows = !props.fixed && (changed || list.count >= (props.onRecord ? WORTH_NARROWING : 2));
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
          (column) => !board || avalonBoardLane(block, column.name, undefined) !== undefined,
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
  const unmatched = !state.matched;
  const fills = (onFill === undefined ? [] : avalonColumnFields(block, list.titleColumn)).map(
    (column) => ({
      id: `fill:${column.name}`,
      title: column.label,
      disabled: unmatched,
      onPress: () => {
        if (!unmatched) onFill?.(column.name);
      },
    }),
  );
  const [fill, ...others] = fills;
  // One field is named right in the menu; several wait behind one item.
  const fillItems: ReadonlyArray<AvalonBarAct> =
    fill === undefined
      ? []
      : others.length === 0
        ? [
            {
              ...fill,
              title: m(AVALON_COLUMN_COPY.fillInOne(fill.title)),
              icon: AVALON_ACTION_ICONS.ask,
            },
          ]
        : [
            {
              id: "fill",
              title: m(AVALON_COLUMN_COPY.fillIn),
              icon: AVALON_ACTION_ICONS.ask,
              items: fills,
            },
          ];
  const views = list.views.map((view) => ({
    id: `view:${view}`,
    title: names[view],
    icon: VIEW_ICONS[view],
    selected: view === list.view,
    onPress: () => state.setView(view),
  }));
  // A Space's page is for looking through, so there each way is one tap away.
  const viewItem: AvalonBarAct = props.onRecord
    ? {
        id: "views",
        title: m(AVALON_ENGINE_PAGE_COPY.viewAs),
        icon: VIEW_ICONS[list.view],
        items: views,
      }
    : { id: "views", inline: true, items: views };
  const items: ReadonlyArray<AvalonBarAct> = [
    ...(views.length < 2 ? [] : [viewItem]),
    ...(filters.length > 0
      ? [
          {
            id: "filters",
            title: gt`Filter by`,
            icon: AVALON_ACTION_ICONS.filter,
            items: filters.map((one) => one.item),
          },
        ]
      : []),
    ...(narrows && sortItems.length > 0
      ? [{ id: "sort", title: gt`Sort by`, icon: AVALON_ACTION_ICONS.sort, items: sortItems }]
      : []),
    ...(narrows && groups.length > 0
      ? [{ id: "group", title: gt`Group by`, icon: AVALON_ACTION_ICONS.group, items: groupItems }]
      : []),
    // What a number counts is opened by that number, so no view of it is kept beside the list's own.
    ...(narrows && state.live && !list.id.startsWith(AVALON_ENGINE_BEHIND)
      ? [
          {
            id: "saved",
            title: gt`Saved views`,
            icon: AVALON_ACTION_ICONS.savedView,
            items: savedItems({
              label: list.label,
              spaceName: props.spaceName ?? list.label,
              flatGroups: props.flatGroups === true,
              state,
              gt,
              m,
              onAsk: props.onAsk,
              onConfirm: props.onConfirm,
            }),
          },
        ]
      : []),
    ...(props.onSelect === undefined || (list.count === 0 && !unmatched)
      ? []
      : [
          {
            id: "select",
            inline: true,
            items: [
              {
                id: "select:several",
                title: m(AVALON_MANY_COPY.selectSeveral),
                icon: AVALON_ACTION_ICONS.select,
                disabled: unmatched,
                onPress: () => {
                  if (!unmatched) props.onSelect?.();
                },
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
  const barText = (props.barSearch ?? "").trim();
  const listSearch = engineSectionSearchChip(query.search, barText);
  const searchChip: ReadonlyArray<EngineListChosen> =
    listSearch !== null
      ? [
          {
            id: "search",
            label: m(AVALON_ENGINE_PAGE_COPY.searchChip(listSearch)),
            off: () => {
              const { search: _search, ...rest } = query;
              change(barText === "" ? rest : { ...rest, search: barText });
            },
          },
        ]
      : [];
  // An unchanged view's name already says what it narrows to, except any search not shown in the bar.
  const chosen =
    activeView === null
      ? [...searchChip, ...narrowings]
      : [
          {
            id: "saved",
            label: state.dirty ? gt`${{ view: activeView.name }}, changed` : activeView.name,
            off: () => state.applyView(null),
          },
          ...searchChip,
          ...(state.dirty ? narrowings : []),
        ];
  return { items, chosen };
}

const within = <Item extends AvalonBarAct | AvalonBarChoice>(item: Item, list: string): Item =>
  "items" in item
    ? { ...item, id: `${list}:${item.id}`, items: item.items.map((one) => within(one, list)) }
    : { ...item, id: `${list}:${item.id}` };

/** The ways to look at a page's lists: one list's as they are, several each under its name. */
export function engineListMenus(
  lists: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly items: ReadonlyArray<AvalonBarAct>;
  }>,
): ReadonlyArray<AvalonBarAct> {
  const some = lists.filter((one) => one.items.length > 0);
  if (some.length === 1) return some[0]!.items;
  return some.map(({ id, title, items }) => ({
    id: `list:${id}`,
    title,
    icon: AVALON_ACTION_ICONS.filter,
    items: items.map((item) => within(item, id)),
  }));
}
