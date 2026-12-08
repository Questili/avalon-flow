import {
  KIN_SPACE_COPY,
  kinSpaceBlockTitle,
  kinSpaceMorph,
  kinSpaceMorphs,
  type KinSpaceMorph,
} from "@t3tools/client-runtime/kin/kinSpace";
import type { KinSpaceBlock } from "@t3tools/contracts";
import { EllipsisIcon } from "lucide-react";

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
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { fieldsOf, type Kit } from "./kit";
import { Amount } from "./values";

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
    current: data === null ? null : data.type === "figure" ? "figure" : data.layout,
    to: (next: KinSpaceMorph) => kit.reshape(kinSpaceMorph(kit.view.body, block.id, next, fields)),
  };
}

/** "Show as" in a menu: on a figure, and wherever the row is too narrow for the switch. */
export function ShapeMenu(props: {
  readonly block: KinSpaceBlock;
  readonly kit: Kit;
  readonly className?: string | undefined;
}) {
  const { kit, block } = props;
  const shapes = shapesOf(block, kit);
  if (shapes.morphs.length < 2) return null;
  const title = kinSpaceBlockTitle(block);
  return (
    <div className={props.className}>
      <Menu>
        <MenuTrigger
          render={
            <Button
              size="icon-sm"
              variant="ghost-muted"
              disabled={kit.settling}
              aria-label={`${kit.m(KIN_SPACE_COPY.showAs)}: ${title}`}
            >
              <EllipsisIcon />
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
              {shapes.morphs.map((to) => (
                <MenuRadioItem key={to} value={to} closeOnClick>
                  {shapes.names[to]}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        </MenuPopup>
      </Menu>
    </div>
  );
}

/** "Show as" laid out: every shape this block may take, one tap each. */
function ShapeSwitch(props: { readonly block: KinSpaceBlock; readonly kit: Kit }) {
  const { kit, block } = props;
  const shapes = shapesOf(block, kit);
  if (shapes.morphs.length < 2 || shapes.current === null) return null;
  return (
    <ToggleGroup
      aria-label={`${kit.m(KIN_SPACE_COPY.showAs)}: ${kinSpaceBlockTitle(block)}`}
      value={[shapes.current]}
      disabled={kit.settling}
      onValueChange={(value) => {
        const next = value[0] as KinSpaceMorph | undefined;
        if (next !== undefined && next !== shapes.current) shapes.to(next);
      }}
    >
      {shapes.morphs.map((to) => (
        <Toggle key={to} value={to}>
          {shapes.names[to]}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

/**
 * A block's title with its count and total, and for a list its "Show as": laid out where the block
 * is wide enough, a menu where it isn't (a phone, a side column, an open record). Only the shapes its
 * records fit. Everything else about a layout is asked of the person's agent.
 */
export function BlockHeader(props: {
  readonly block: KinSpaceBlock;
  readonly kit: Kit;
  readonly count?: number;
  readonly total?: string | null;
}) {
  const { kit, block } = props;
  const switchable = block.type === "list";
  return (
    <div className="@container/block">
      <div className="flex min-h-8 min-w-0 items-center gap-x-3 gap-y-1">
        <div className="flex min-w-0 items-baseline gap-2">
          <h2 className="min-w-0 truncate text-base font-semibold text-foreground">
            {kinSpaceBlockTitle(block)}
          </h2>
          {props.count === undefined ? null : (
            <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
              {props.count}
            </span>
          )}
        </div>
        <div className="ms-auto flex shrink-0 items-center gap-3">
          {props.total === undefined || props.total === null ? null : (
            <Amount text={props.total} className="text-sm font-semibold text-foreground" />
          )}
          {switchable ? (
            <>
              <div className="@max-xl/block:hidden">
                <ShapeSwitch block={block} kit={kit} />
              </div>
              <ShapeMenu block={block} kit={kit} className="@xl/block:hidden" />
            </>
          ) : (
            <ShapeMenu block={block} kit={kit} />
          )}
        </div>
      </div>
    </div>
  );
}
