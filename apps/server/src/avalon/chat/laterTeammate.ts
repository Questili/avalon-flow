import { AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";

/** A teammate with no access of their own: the strictest reader anyone added later can be. */
export const LATER_TEAMMATE = AvalonPersonId.make(`${STORED_ID.prefix}later-teammate`);
