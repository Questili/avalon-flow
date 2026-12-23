import { heldIn } from "../roles.ts";
import type { Who } from "../types.ts";
import type { Door } from "./doors.ts";

/** Owners, and the roles its Space names. Whether they can see all it shows is asked of the record. */
export const mayMakeLink = (who: Who, door: Door) =>
  who.owner || door.by.some((role) => who.roles.includes(heldIn(door.space, role)));
