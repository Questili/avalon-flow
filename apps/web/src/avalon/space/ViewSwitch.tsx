import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import type { AvalonSpaceLayout, AvalonSpaceListBlock } from "@t3tools/contracts/avalonSpace";
import { CalendarIcon, ChevronDownIcon, KanbanIcon, ListIcon, TableIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../components/ui/menu";
import type { Kit } from "./kit";

const SHAPE_ICONS: Record<AvalonSpaceLayout, typeof ListIcon> = {
  rows: ListIcon,
  table: TableIcon,
  board: KanbanIcon,
  calendar: CalendarIcon,
};

/** How this reader looks at the list for now, among the ways it may be drawn. */
interface ReaderView {
  readonly views: ReadonlyArray<AvalonSpaceLayout>;
  readonly shown: AvalonSpaceLayout;
  readonly pick: (view: AvalonSpaceLayout) => void;
}

/**
 * The reader's own view of the list, on this screen: it changes only what this screen draws.
 * Hidden while there is only one.
 */
export function ViewSwitch(props: {
  readonly block: AvalonSpaceListBlock;
  readonly kit: Pick<Kit, "m">;
  readonly view: ReaderView;
  /** Only its icon, where the list is short and its header narrow. */
  readonly quiet?: boolean;
}) {
  const { kit, view } = props;
  if (view.views.length < 2) return null;
  const names: Record<AvalonSpaceLayout, string> = {
    rows: kit.m(AVALON_SPACE_COPY.rows),
    table: kit.m(AVALON_SPACE_COPY.table),
    board: kit.m(AVALON_SPACE_COPY.board),
    calendar: kit.m(AVALON_SPACE_COPY.calendar),
  };
  const Icon = SHAPE_ICONS[view.shown];
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size={props.quiet === true ? "icon-sm" : "sm"}
            variant={props.quiet === true ? "ghost-muted" : "outline"}
            aria-label={`${AVALON_LISTS.view}: ${avalonSpaceBlockTitle(props.block)}, ${names[view.shown]}`}
          >
            <Icon />
            {props.quiet === true ? null : (
              <>
                <span className="@max-md/block:hidden">{names[view.shown]}</span>
                <ChevronDownIcon />
              </>
            )}
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuRadioGroup
          value={view.shown}
          onValueChange={(value) => {
            const next = view.views.find((one) => one === value);
            if (next) view.pick(next);
          }}
        >
          {view.views.map((one) => {
            const Item = SHAPE_ICONS[one];
            return (
              <MenuRadioItem key={one} value={one} closeOnClick>
                <span className="flex min-w-0 items-center gap-2">
                  <Item />
                  {names[one]}
                </span>
              </MenuRadioItem>
            );
          })}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
