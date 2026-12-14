import {
  KinRecordKey,
  kinSpaceVisibleBlocks,
  type KinSpacePage,
  type KinSpaceSlot,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { KinSpaceRecordActionInput } from "./kinSpaceRecordActions.ts";
import type { KinWorkRef } from "./kinWork.ts";

const isKey = Schema.is(KinRecordKey);

/** The phone lifts commands to the page bar; web keeps the slot. Both start from the
 * opened client, never a first-page row or a key supplied by the layout. */
export function kinSpaceCommandParty(
  { view, param, openKey }: KinSpaceRecordActionInput,
  placement: KinSpacePage | KinSpaceSlot | undefined,
  canPick: boolean,
): KinWorkRef | null {
  if (!canPick || !placement || !view.me.trim() || param !== openKey || !isKey(openKey))
    return null;
  const client = view.opened?.find((one) => one.list === "clients" && one.row.key === openKey);
  const title = client?.row.values.title;
  if (typeof title !== "string" || !title.trim()) return null;
  for (const page of view.body.pages) {
    if (page.param !== "key" || ("blocks" in placement && page.id !== placement.id)) continue;
    const blocks = kinSpaceVisibleBlocks(page.blocks);
    if (!blocks.some((block) => block.type === "record" && block.list === "clients")) continue;
    if (
      blocks.some(
        (block) =>
          block.type === "slot" &&
          (block.slot === "newTask" || block.slot === "newProject") &&
          ("blocks" in placement || block.id === placement.id),
      )
    )
      return { key: openKey, title };
  }
  return null;
}
