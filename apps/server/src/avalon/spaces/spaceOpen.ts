import {
  avalonSpaceListsRead,
  avalonSpaceRegisterId,
  type AvalonOrgId,
  type AvalonSpaceBody,
  type AvalonSpaceList,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { registerOpen, registerPolicy } from "./registerPolicy.ts";
import { teamLists, type AvalonViewer } from "../work/teamView.ts";
import { isSpaceRegister } from "./customRegisterSource.ts";
import { workFields } from "./workSources.ts";

/**
 * The fields a company team list offers this viewer, or null while it isn't one they may read:
 * open to the team now (never built in, the bank or sensitive), live, and read as Work reads it.
 */
export const registerFields = Effect.fn("AvalonSpaces.registerFields")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  list: AvalonSpaceList,
) {
  const id = avalonSpaceRegisterId(list);
  if (!isSpaceRegister(list) || id === null || viewer.keyed || !(yield* teamLists(orgId)).has(id))
    return null;
  return yield* workFields(orgId, viewer, list);
});

/** A copied home keeps the access of its original starter, not today's edited layout. */
export function spaceHomeKind(space: string, starter: AvalonSpaceBody | undefined) {
  if (!space.startsWith("team-")) return space;
  if (!starter) return undefined;
  const details = starter.pages
    .find((page) => page.id === "entry")
    ?.blocks.find((block) => block.id === "details");
  if (details?.type === "record") return details.list === "invoices" ? "money" : details.list;
  return !starter.composed && avalonSpaceListsRead(starter).includes("clients") ? "clients" : space;
}

/** Single openability rule shared by `AvalonSpaces.homeOpenTo`, `checkProcessSpace`, and workflow task origins. */
export const spaceHomeOpenTo = Effect.fn("AvalonSpaces.homeOpenTo")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  space: string,
  starter: AvalonSpaceBody | undefined,
) {
  const kind = spaceHomeKind(space, starter);
  if (kind === undefined) return false;
  if (space.startsWith("team-") && isSpaceRegister(kind))
    return (yield* registerFields(orgId, viewer, kind)) !== null;
  if (kind === "projects") return (yield* workFields(orgId, viewer, "projects")) !== null;
  if (kind !== "clients" && kind !== "money") return true;
  return yield* registerOpen(
    orgId,
    viewer,
    registerPolicy(kind === "money" ? "invoices" : "clients"),
  );
});
