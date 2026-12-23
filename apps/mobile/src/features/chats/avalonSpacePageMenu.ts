import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceFocusFor,
  avalonSpaceReaderViews,
  type avalonSpacePageControls,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { AVALON_WORK_HOME } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import type {
  SpaceFocus,
  useAvalonSpacePageViews,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import type { AvalonSpaceListBlock, AvalonSpaceView, AvalonSpaceWhere } from "@t3tools/contracts";

import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import { avalonSpaceFilterChoices, avalonSpaceSameWhere } from "./avalonSpaceRowLook";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";

type List = AvalonSpaceView["lists"][number];
type PageControls = ReturnType<typeof avalonSpacePageControls>;
type PageViews = ReturnType<typeof useAvalonSpacePageViews>;

export const AVALON_SPACE_ONLY_MINE = "Only mine";

export function avalonSpaceFilterLabel(count: number) {
  return count === 0 ? AVALON_WORK_HOME.filter : `${AVALON_WORK_HOME.filter} ${count}`;
}

/** A list's Filter: each choice field's values and due dates, toggled one per field. */
function filterItems(
  kit: Pick<AvalonSpaceKit, "m">,
  block: AvalonSpaceListBlock,
  list: List,
  focus: SpaceFocus,
): AppBarMenuItem | null {
  const choices = avalonSpaceFilterChoices(list.fields, block.source.where);
  if (choices.menus.length === 0 && choices.dates.length === 0) return null;
  const where = avalonSpaceFocusFor(focus.focus, list.list)?.where ?? [];
  const on = (one: AvalonSpaceWhere) => where.some((held) => avalonSpaceSameWhere(held, one));
  const item = (id: string, title: string): AppBarMenuItem => {
    const one = choices.byId.get(id)!;
    return {
      id: `${block.id}:${id}`,
      title,
      selected: on(one),
      onPress: () => {
        const others = where.filter((held) => held.field !== one.field);
        focus.filter(list.list, on(one) ? others : [...others, one]);
      },
    };
  };
  return {
    id: `filter:${block.id}`,
    title: avalonSpaceFilterLabel(where.length),
    items: [
      ...choices.menus.map((menu) => ({
        id: `${block.id}:${menu.id}`,
        title: menu.title,
        items: menu.items.map((one) => item(one.id, one.title)),
      })),
      ...choices.dates.map((one) => item(one.id, one.title)),
      ...(where.length === 0
        ? []
        : [
            {
              id: `${block.id}:clear`,
              title: kit.m(AVALON_SPACE_COPY.clear),
              onPress: () => focus.filter(list.list, []),
            },
          ]),
    ],
  };
}

/** How the reader sees a list for now; picking writes nothing. */
function viewItems(
  kit: Pick<AvalonSpaceKit, "m">,
  block: AvalonSpaceListBlock,
  list: List,
  views: PageViews,
): AppBarMenuItem | null {
  const offered = avalonSpaceReaderViews(block, list.fields);
  if (offered.length < 2) return null;
  const shown = views.shown(block, list.fields);
  return {
    id: `view:${block.id}`,
    title: kit.m(AVALON_SPACE_COPY.showAs),
    inline: true,
    items: offered.map((one) => ({
      id: `${block.id}:${one}`,
      title: kit.m(AVALON_SPACE_COPY[one]),
      selected: one === shown,
      onPress: () => views.pick(block, one),
    })),
  };
}

/**
 * The reader's tools for the page's lists, for the bar's one menu: Only mine, Filter and Show as.
 * A lone list's tools sit at the top; several lists each get their own group, named as on the page.
 */
export function avalonSpaceReaderMenu(input: {
  readonly kit: Pick<AvalonSpaceKit, "m" | "view">;
  readonly plan: PageControls;
  readonly focus: SpaceFocus | null;
  readonly views: PageViews;
}): AppBarMenuItem[] {
  const { kit, plan, focus, views } = input;
  if (focus === null) return [];
  const filtered = new Set<string>();
  const groups = plan.lists.flatMap((block) => {
    const list = kit.view.lists.find((one) => one.list === block.source.list);
    if (list === undefined) return [];
    // A filter narrows the whole list, so two blocks of one list share the first block's.
    const first = !filtered.has(list.list);
    const selected = avalonSpaceFocusFor(focus.focus, list.list)?.mine === true;
    const mine =
      first && plan.mine.has(list.list)
        ? {
            id: "mine:" + block.id,
            title: AVALON_SPACE_ONLY_MINE,
            selected,
            onPress: () => focus.mine(list.list, !selected),
          }
        : null;
    const filter = first ? filterItems(kit, block, list, focus) : null;
    filtered.add(list.list);
    const items = [mine, filter, viewItems(kit, block, list, views)].filter((one) => one !== null);
    return items.length === 0 ? [] : [{ block, items }];
  });
  return plan.single
    ? groups.flatMap((group) => group.items)
    : groups.map(({ block, items }) => ({
        id: "list:" + block.id,
        title: avalonSpaceBlockTitle(block),
        items,
      }));
}

/**
 * A Space's one overflow. Layout changes stay under their own name, so what isn't one (the list
 * tools, asking an agent, removing the record) never hides behind it.
 */
export function avalonSpaceOverflowItems(input: {
  readonly tools: ReadonlyArray<AppBarMenuItem>;
  readonly layout: { readonly title: string; readonly items: ReadonlyArray<AppBarMenuItem> };
  readonly rest: ReadonlyArray<AppBarMenuItem>;
}): ReadonlyArray<AppBarMenuItem> {
  const { tools, layout, rest } = input;
  return [
    ...tools,
    ...(layout.items.length === 0
      ? []
      : [{ id: "space-layout", title: layout.title, items: layout.items }]),
    ...rest,
  ];
}

/** Tasks' menus with its Space's folded in, so the bar keeps one More holding both. */
export function avalonTasksBarMenus(input: {
  readonly filterMenu: AppBarMenu;
  readonly taskMenus: ReadonlyArray<AppBarMenu>;
  readonly withinMenus?: ReadonlyArray<AppBarMenu> | undefined;
  readonly inWithin: boolean;
  readonly spaceMenus?: ReadonlyArray<AppBarMenu> | undefined;
}): ReadonlyArray<AppBarMenu> {
  if (input.inWithin) return [input.filterMenu, ...(input.withinMenus ?? [])];
  const spaceMenus = (input.spaceMenus ?? []).filter((menu) => menu.items.length > 0);
  if (input.taskMenus.length === 0) return [input.filterMenu, ...spaceMenus];
  const spaceOverflow = spaceMenus.find((menu) => menu.icon === "ellipsis");
  const extraSpaceMenus = spaceMenus.filter((menu) => menu !== spaceOverflow);
  return [
    ...input.taskMenus.map((menu, index) => ({
      ...menu,
      items: [
        {
          id: "filter",
          title: input.filterMenu.title,
          icon:
            typeof input.filterMenu.icon === "string"
              ? input.filterMenu.icon
              : input.filterMenu.icon.ios,
          items: input.filterMenu.items,
        },
        ...menu.items,
        ...(index === 0 ? (spaceOverflow?.items ?? []) : []),
      ],
    })),
    ...extraSpaceMenus,
  ];
}
