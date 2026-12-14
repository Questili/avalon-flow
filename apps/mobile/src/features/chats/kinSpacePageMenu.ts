import { KIN_SPACE_COPY, kinSpaceBlockTitle } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceFocusFor,
  kinSpaceReaderViews,
  type kinSpacePageControls,
} from "@t3tools/client-runtime/kin/kinSpaceBlocks";
import { KIN_WORK_HOME } from "@t3tools/client-runtime/kin/kinWorkHome";
import type {
  SpaceFocus,
  useKinSpacePageViews,
} from "@t3tools/client-runtime/kin/react/kinSpaceFocus";
import type { KinSpaceListBlock, KinSpaceView, KinSpaceWhere } from "@t3tools/contracts";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { kinSpaceFilterChoices, kinSpaceSameWhere } from "./kinSpaceRowLook";
import type { KinSpaceKit } from "./state/kinSpaceKit";

type List = KinSpaceView["lists"][number];
type PageControls = ReturnType<typeof kinSpacePageControls>;
type PageViews = ReturnType<typeof useKinSpacePageViews>;

export const KIN_SPACE_ONLY_MINE = "Only mine";

export function kinSpaceFilterLabel(count: number) {
  return count === 0 ? KIN_WORK_HOME.filter : `${KIN_WORK_HOME.filter} ${count}`;
}

/** A list's Filter: each choice field's values and due dates, toggled one per field. */
function filterItems(
  kit: Pick<KinSpaceKit, "m">,
  block: KinSpaceListBlock,
  list: List,
  focus: SpaceFocus,
): AppBarMenuItem | null {
  const choices = kinSpaceFilterChoices(list.fields, block.source.where);
  if (choices.menus.length === 0 && choices.dates.length === 0) return null;
  const where = kinSpaceFocusFor(focus.focus, list.list)?.where ?? [];
  const on = (one: KinSpaceWhere) => where.some((held) => kinSpaceSameWhere(held, one));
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
    title: kinSpaceFilterLabel(where.length),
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
              title: kit.m(KIN_SPACE_COPY.clear),
              onPress: () => focus.filter(list.list, []),
            },
          ]),
    ],
  };
}

/** How the reader sees a list for now; picking writes nothing. */
function viewItems(
  kit: Pick<KinSpaceKit, "m">,
  block: KinSpaceListBlock,
  list: List,
  views: PageViews,
): AppBarMenuItem | null {
  const offered = kinSpaceReaderViews(block, list.fields);
  if (offered.length < 2) return null;
  const shown = views.shown(block, list.fields);
  return {
    id: `view:${block.id}`,
    title: kit.m(KIN_SPACE_COPY.showAs),
    inline: true,
    items: offered.map((one) => ({
      id: `${block.id}:${one}`,
      title: kit.m(KIN_SPACE_COPY[one]),
      selected: one === shown,
      onPress: () => views.pick(block, one),
    })),
  };
}

/**
 * The reader's tools for the page's lists, for the bar's one menu: Only mine, Filter and Show as.
 * A lone list's tools sit at the top; several lists each get their own group, named as on the page.
 */
export function kinSpaceReaderMenu(input: {
  readonly kit: Pick<KinSpaceKit, "m" | "view">;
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
    const filter = filtered.has(list.list) ? null : filterItems(kit, block, list, focus);
    filtered.add(list.list);
    const items = [filter, viewItems(kit, block, list, views)].filter((one) => one !== null);
    return items.length === 0 ? [] : [{ block, items }];
  });
  const mine = plan.mine;
  const mineOn = mine !== undefined && kinSpaceFocusFor(focus.focus, mine)?.mine === true;
  return [
    ...(mine === undefined
      ? []
      : [
          {
            id: "mine",
            title: KIN_SPACE_ONLY_MINE,
            selected: mineOn,
            onPress: () => focus.mine(mine, !mineOn),
          },
        ]),
    ...(plan.single !== undefined
      ? groups.flatMap((group) => group.items)
      : groups.map(({ block, items }) => ({
          id: `list:${block.id}`,
          title: kinSpaceBlockTitle(block),
          items,
        }))),
  ];
}
