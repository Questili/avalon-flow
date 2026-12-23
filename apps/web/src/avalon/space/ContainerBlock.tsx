import {
  avalonSpaceCommandRow,
  avalonSpaceIsNativeSlot,
  type AvalonSpaceBlock,
  type AvalonSpaceContainer,
} from "@t3tools/contracts";

import { useSpaceFocus } from "@t3tools/client-runtime/avalon/react/avalonSpaceFocus";
import { cn } from "../../lib/utils";
import { BlockHeader } from "./BlockHeader";
import { FigureBlock } from "./FigureBlock";
import { FigureStrip } from "./FigureTile";
import type { Kit } from "./kit";
import { spaceBlockShows, useSpaceAddsOn } from "./SpaceAdds";

/** Columns for a row of n parts: they share the width evenly, two to a line on a phone. */
const COLUMNS = [
  "",
  "grid-cols-1",
  "grid-cols-2",
  "grid-cols-2 sm:grid-cols-3",
  "grid-cols-2 lg:grid-cols-4",
];
const columnsFor = (count: number) => COLUMNS[Math.min(count, 4)]!;
/** An odd one out on the last line takes the whole line instead of leaving a hole. */
const LAST_ODD = "max-sm:[&:last-child:nth-child(odd)]:col-span-2";

/**
 * Parts side by side or stacked. A row of figures is one strip, divided by hairlines, so the
 * page's numbers read together as its first stop: a figure with a breakdown takes the room, a plain
 * number keeps a compact tile. Any other row shares the width evenly.
 */
export function ContainerBlock(props: {
  readonly block: AvalonSpaceContainer;
  readonly kit: Kit;
  /** How a child is drawn: the space's own block switch. */
  readonly Child: React.ComponentType<{ readonly block: AvalonSpaceBlock; readonly kit: Kit }>;
}) {
  const { block, kit } = props;
  const focus = useSpaceFocus();
  const lifting = useSpaceAddsOn();
  const visible = block.blocks.filter((child) => child.hidden !== true);
  // On a home the header carries the adds: they stay mounted for what they open, out of the frame.
  const shown = lifting ? visible.filter(spaceBlockShows) : visible;
  const lifted = lifting
    ? visible
        .filter((child) => !spaceBlockShows(child))
        .map((child) => <props.Child key={child.id} block={child} kit={kit} />)
    : null;
  if (lifting && shown.length === 0 && visible.length > 0) return <>{lifted}</>;
  const row = block.direction === "row";
  const native =
    row && shown.some((child) => child.type === "slot" && avalonSpaceIsNativeSlot(child.slot));
  const strip = row && shown.length > 1 && shown.every((child) => child.type === "figure");
  const chips =
    strip && shown.length <= 4 && shown.every((child) => child.type === "figure" && !child.groupBy);
  if (chips && kit.listTools && focus?.focus) return null;
  const commands = avalonSpaceCommandRow(block);
  return (
    <section className="flex min-w-0 flex-col gap-3" data-avalon-block={block.id}>
      {block.title === undefined ? null : <BlockHeader block={block} kit={kit} />}
      {shown.length === 0 ? null : strip ? (
        <FigureStrip
          chips={chips}
          items={shown.flatMap((child) =>
            child.type === "figure"
              ? [
                  {
                    id: child.id,
                    broken: child.groupBy !== undefined,
                    tile: <FigureBlock block={child} kit={kit} framed={false} compact={chips} />,
                  },
                ]
              : [],
          )}
        />
      ) : commands ? (
        // A row of commands is one toolbar; a command that opens in place takes the whole line.
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {shown.map((child) => (
            <props.Child key={child.id} block={child} kit={kit} />
          ))}
        </div>
      ) : row ? (
        <div
          className={cn(
            "grid items-stretch gap-3",
            native
              ? "grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))]"
              : columnsFor(shown.length),
          )}
        >
          {shown.map((child) => (
            <div key={child.id} className={cn("min-w-0", !native && LAST_ODD)}>
              <props.Child block={child} kit={kit} />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-8">
          {shown.map((child) => (
            <div key={child.id} className="min-w-0">
              <props.Child block={child} kit={kit} />
            </div>
          ))}
        </div>
      )}
      {lifted}
    </section>
  );
}
