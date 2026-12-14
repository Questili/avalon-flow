import type { KinSpacePage, KinSpaceSlot } from "@t3tools/contracts";
import { kinSpacePageRecord, type KinSpaceRecordActionInput } from "./kinSpaceRecordActions.ts";
import type { KinWorkRef } from "./kinWork.ts";

/** The phone lifts commands to the page bar; web keeps the slot. Both start from the
 * opened client, never a first-page row or a key supplied by the layout. */
export function kinSpaceCommandParty(
  input: KinSpaceRecordActionInput,
  placement: KinSpacePage | KinSpaceSlot | undefined,
  canPick: boolean,
): KinWorkRef | null {
  if (!canPick || !placement) return null;
  const record = kinSpacePageRecord(input, placement);
  if (record?.list !== "clients") return null;
  // A picker needs the host's client name even when the layout omits the Name field.
  const title = record.row.values.title;
  if (typeof title !== "string" || !title.trim()) return null;
  const placed = record.blocks.some(
    (block) =>
      block.type === "slot" &&
      (block.slot === "newTask" || block.slot === "newProject") &&
      ("blocks" in placement || block.id === placement.id),
  );
  return placed ? { key: record.row.key, title } : null;
}
