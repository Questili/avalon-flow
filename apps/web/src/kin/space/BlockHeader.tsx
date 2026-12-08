import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceMorph,
  kinSpaceMorphs,
  type KinSpaceMorph,
} from "@t3tools/client-runtime/kin/kinSpace";
import type { KinSpaceBlock } from "@t3tools/contracts";
import {
  CalendarIcon,
  ChevronDownIcon,
  HashIcon,
  KanbanIcon,
  ListIcon,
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

const SHAPE_ICONS: Record<KinSpaceMorph, typeof ListIcon> = {
  rows: ListIcon,
  table: TableIcon,
  board: KanbanIcon,
  calendar: CalendarIcon,
  figure: HashIcon,
};

/** The shapes a data block may take now, by name, and the one it has. */
function shapesOf(block: KinSpaceBlock, kit: Kit) {
  const data = block.type === "list" || block.type === "figure" ? block : null;
  const fields = data === null ? [] : fieldsOf(kit, data.source.list);
  const NAMES: Record<KinSpaceMorph, string> = {
    rows: kit.m(KIN_SPACE_COPY.rows),
    table: kit.m(KIN_SPACE_COPY.table),
    board: kit.m(KIN_SPACE_COPY.board),
    calendar: kit.m(KIN_SPACE_COPY.calendar),
    figure: kit.m(KIN_SPACE_COPY.figure),
  };
  const morphs = data === null || fields.length === 0 ? [] : kinSpaceMorphs(fields);
  return {
    morphs,
    names: NAMES,
    current: (data === null
      ? null
      : data.type === "figure"
        ? "figure"
        : data.layout) as KinSpaceMorph | null,
    to: (next: KinSpaceMorph) => kit.reshape(kinSpaceMorph(kit.view.body, block.id, next, fields)),
  };
}

/**
 * "Show as": a small quiet button naming the block's shape, opening every shape its records fit. With
 * a fine pointer it waits for the block to be pointed at or focused; on touch it is always there.
 */
export function ShapeMenu(props: {
  readonly block: KinSpaceBlock;
  readonly kit: Kit;
  /** The group whose hover or focus shows it, as a Tailwind group name. */
  readonly reveal: "block" | "figure";
  readonly className?: string | undefined;
}) {
  const { kit, block } = props;
  const shapes = shapesOf(block, kit);
  if (shapes.morphs.length < 2 || shapes.current === null) return null;
  const title = kinSpaceBlockTitle(block);
  const Icon = SHAPE_ICONS[shapes.current];
  return (
    <div
      className={cn(
        "pointer-fine:opacity-0 pointer-fine:transition-opacity pointer-fine:duration-150 motion-reduce:transition-none pointer-fine:focus-within:opacity-100 pointer-fine:has-data-popup-open:opacity-100",
        props.reveal === "block"
          ? "pointer-fine:group-hover/block:opacity-100 pointer-fine:group-focus-within/block:opacity-100"
          : "pointer-fine:group-hover/figure:opacity-100 pointer-fine:group-focus-within/figure:opacity-100",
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
              aria-label={`${kit.m(KIN_SPACE_COPY.showAs)}: ${title}, ${shapes.names[shapes.current]}`}
            >
              <Icon />
              {/* A figure's tile is often narrow; its button keeps to the icon. */}
              {props.reveal === "figure" ? null : (
                <span className="max-sm:hidden">{shapes.names[shapes.current]}</span>
              )}
              <ChevronDownIcon />
            </Button>
          }
        />
        <MenuPopup align="end">
          <MenuGroup>
            <MenuGroupLabel>{kit.m(KIN_SPACE_COPY.showAs)}</MenuGroupLabel>
            <MenuRadioGroup
              value={shapes.current}
              onValueChange={(next) => shapes.to(next as KinSpaceMorph)}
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
  readonly block: KinSpaceBlock;
  readonly kit: Kit;
  readonly count?: number;
  readonly total?: string | null;
}) {
  const { kit, block } = props;
  return (
    <div className="flex min-h-7 min-w-0 items-center gap-x-3">
      <div className="flex min-w-0 items-center gap-2">
        <h2 className="min-w-0 truncate text-sm font-semibold text-foreground">
          {kinSpaceBlockTitle(block)}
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
        <ShapeMenu block={block} kit={kit} reveal="block" className="-me-1.5" />
      </div>
    </div>
  );
}
