import { AvalonPersonId, STORED_ID } from "@t3tools/contracts";

/** A teammate with no access of their own: the strictest reader anyone added later can be. */
export const LATER_TEAMMATE = AvalonPersonId.make(`${STORED_ID.prefix}later-teammate`);
