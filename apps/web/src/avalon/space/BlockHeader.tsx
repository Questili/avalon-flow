import {
  AVALON_SPACE_COPY,
  avalonSpaceBlockTitle,
  avalonSpaceMorph,
  avalonSpaceMorphs,
  type AvalonSpaceMorph,
} from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceDrawnLayout as drawnLayout,
  avalonSpaceTableFits as tableFits,
} from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import { type AvalonSpaceBlock } from "@t3tools/contracts";
import {
  CalendarIcon,
  ChevronDownIcon,
  HashIcon,
  KanbanIcon,
  ListIcon,
  Settings2Icon,
  TableIcon,
} from "lucide-react";

import { Button } from "../../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { fieldsOf, type Kit } from "./kit";
import { Amount } from "./values";

export const SHAPE_ICONS: Record<AvalonSpaceMorph, typeof ListIcon> = {
  rows: ListIcon,
  table: TableIcon,
  board: KanbanIcon,
  calendar: CalendarIcon,
  figure: HashIcon,
};

/** The shapes a data block may take now, by name, and the one it has. */
function shapesOf(block: AvalonSpaceBlock, kit: Kit) {
  const data = block.type === "list" || block.type === "figure" ? block : null;
  const fields = data === null ? [] : fieldsOf(kit, data.source.list);
  const NAMES: Record<AvalonSpaceMorph, string> = {
    rows: kit.m(AVALON_SPACE_COPY.rows),
    table: kit.m(AVALON_SPACE_COPY.table),
    board: kit.m(AVALON_SPACE_COPY.board),
    calendar: kit.m(AVALON_SPACE_COPY.calendar),
    figure: kit.m(AVALON_SPACE_COPY.figure),
  };
  const narrow = data?.type === "list" && !tableFits(data);
  const morphs =
    data === null || fields.length === 0
      ? []
      : avalonSpaceMorphs(fields).filter((one) => !(narrow && one === "table"));
  return {
    morphs,
    names: NAMES,
    current: (data === null
      ? null
      : data.type === "figure"
        ? "figure"
        : drawnLayout(data)) as AvalonSpaceMorph | null,
    to: (next: AvalonSpaceMorph) =>
      kit.reshape(avalonSpaceMorph(kit.view.body, block.id, next, fields)),
  };
}

/**
 * "Show as": a small quiet button naming the block's shape, opening every shape its records fit. With
 * a fine pointer it waits for the block to be pointed at or focused; on touch it is always there.
 */
export function ShapeMenu(props: {
  readonly block: AvalonSpaceBlock;
  readonly kit: Kit;
  /** The group whose hover or focus shows it, as a Tailwind group name; always shown in a toolbar. */
  readonly reveal: "block" | "figure" | "always";
  readonly className?: string | undefined;
}) {
  const { kit, block } = props;
  if (kit.view.team?.archived || kit.view.privateArchived) return null;
  const shapes = shapesOf(block, kit);
  if (shapes.morphs.length < 2 || shapes.current === null) return null;
  const title = avalonSpaceBlockTitle(block);
  const Icon = block.type === "list" ? Settings2Icon : SHAPE_ICONS[shapes.current];
  return (
    <div
      className={cn(
        props.reveal !== "always" &&
          "pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:duration-150 motion-reduce:transition-none pointer-fine:focus-within:opacity-100 pointer-fine:has-data-popup-open:opacity-100",
        props.reveal === "block" &&
          "pointer-fine:group-hover/block:opacity-100 pointer-fine:group-focus-within/block:opacity-100",
        props.reveal === "figure" &&
          "pointer-fine:group-hover/figure:opacity-100 pointer-fine:group-focus-within/figure:opacity-100",
        props.className,
      )}
    >
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={kit.settling}
              aria-label={`${kit.m(AVALON_SPACE_COPY.showAs)}: ${title}, ${shapes.names[shapes.current]}`}
            >
              <Icon />
              {/* A figure's tile is often narrow; its button keeps to the icon. */}
              {props.reveal === "figure" || block.type === "list" ? null : (
                <span className="max-sm:hidden">{shapes.names[shapes.current]}</span>
              )}
              {block.type === "list" ? null : <ChevronDownIcon />}
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>{kit.m(AVALON_SPACE_COPY.showAs)}</MenuGroupLabel>
            <MenuRadioGroup
              value={shapes.current}
              onValueChange={(next) => shapes.to(next as AvalonSpaceMorph)}
            >
              {shapes.morphs.map((to) => {
                const ItemIcon = SHAPE_ICONS[to];
                return (
                  <MenuRadioItem key={to} value={to} closeOnClick>
                    <span className="flex items-center gap-2">
                      <ItemIcon className="size-4 text-muted-foreground" />
                      {shapes.names[to]}
                    </span>
                  </MenuRadioItem>
                );
              })}
            </MenuRadioGroup>
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/**
 * A block's title and count, and its "Show as". Only the shapes its records fit; everything else
 * about a layout is asked of the person's agent. A total is shown only where nothing on the page
 * already says it.
 */
export function BlockHeader(props: {
  readonly block: AvalonSpaceBlock;
  /** For the lone "Show as"; a header with its own tools needs none. */
  readonly kit?: Kit;
  readonly count?: number;
  readonly total?: string | null;
  /** A list's own tools (whose, search, filter, view), in place of the lone "Show as". */
  readonly tools?: React.ReactNode;
}) {
  const { kit, block } = props;
  return (
    <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">
          {avalonSpaceBlockTitle(block)}
        </h2>
        {props.count === undefined ? null : (
          <span className="shrink-0 rounded-md bg-foreground/[0.06] px-1.5 py-0.5 text-xs leading-none font-medium tabular-nums text-foreground/70">
            {props.count}
          </span>
        )}
      </div>
      <div className="ms-auto flex shrink-0 items-center gap-3">
        {props.total === undefined || props.total === null ? null : (
          <Amount text={props.total} className="text-sm font-semibold text-foreground" />
        )}
        {props.tools === undefined && kit !== undefined ? (
          <ShapeMenu block={block} kit={kit} reveal="block" className="-me-1.5" />
        ) : null}
      </div>
      {props.tools}
    </div>
  );
}
