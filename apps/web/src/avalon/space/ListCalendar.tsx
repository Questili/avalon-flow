import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { avalonSpaceCalendarField } from "@t3tools/client-runtime/avalon/avalonSpaceBlocks";
import type { AvalonSpaceListBlock } from "@t3tools/contracts/avalonSpace";

import { ListRows } from "./ListRows";
import type { Drawn } from "./listParts";
import { SpaceNote } from "./surfaces";

/**
 * A list as an agenda: its records under the day lanes already worked out in client-runtime, each
 * day headed by its name.
 */
export function ListCalendar(props: Drawn) {
  const { block, kit, fields } = props;
  const field = avalonSpaceCalendarField(block, fields);
  if (field === undefined) return <SpaceNote>{kit.m(AVALON_SPACE_COPY.notHere)}</SpaceNote>;
  return (
    <ListRows
      {...props}
      block={{ ...block, groupBy: field.name } as AvalonSpaceListBlock}
      everyBand
    />
  );
}
