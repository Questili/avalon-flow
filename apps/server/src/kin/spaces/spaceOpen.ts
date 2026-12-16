import {
  kinSpaceListsRead,
  kinSpaceRegisterId,
  type KinOrgId,
  type KinSpaceBody,
  type KinSpaceList,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import { sectionOnFor } from "../shell/KinShell.ts";
import { placesOf, teamLists, type KinViewer } from "../work/teamView.ts";
import { isSpaceRegister } from "./customRegisterSource.ts";
import { workFields } from "./workSources.ts";

/**
 * The fields a company team list offers this viewer, or null while it isn't one they may read:
 * open to the team now (never built in, the bank or sensitive), live, and read as Work reads it.
 */
export const registerFields = Effect.fn("KinSpaces.registerFields")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  list: KinSpaceList,
) {
  const id = kinSpaceRegisterId(list);
  if (!isSpaceRegister(list) || id === null || viewer.keyed || !(yield* teamLists(orgId)).has(id))
    return null;
  return yield* workFields(orgId, viewer, list);
});

/** A copied home keeps the access of its original starter, not today's edited layout. */
export function spaceHomeKind(space: string, starter: KinSpaceBody | undefined) {
  if (!space.startsWith("team-")) return space;
  if (!starter) return undefined;
  const details = starter.pages
    .find((page) => page.id === "entry")
    ?.blocks.find((block) => block.id === "details");
  if (details?.type === "record") return details.list === "invoices" ? "money" : details.list;
  return !starter.composed && kinSpaceListsRead(starter).includes("clients") ? "clients" : space;
}

/** Single openability rule shared by `KinSpaces.homeOpenTo`, `checkProcessSpace`, and workflow task origins. */
export const spaceHomeOpenTo = Effect.fn("KinSpaces.homeOpenTo")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  space: string,
  starter: KinSpaceBody | undefined,
) {
  const kind = spaceHomeKind(space, starter);
  if (kind === undefined) return false;
  if (space.startsWith("team-") && isSpaceRegister(kind))
    return (yield* registerFields(orgId, viewer, kind)) !== null;
  if (kind === "projects") return (yield* workFields(orgId, viewer, "projects")) !== null;
  if (kind !== "clients" && kind !== "money") return true;
  if (!(yield* sectionOnFor(orgId, kind))) return false;
  if (viewer._tag === "ownerLevel") return true;
  if (!viewer.people.length) return false;
  for (const reader of viewer.people) {
    // As Money's and Clients' own gates: their own switch, nothing else.
    if (!(yield* placesOf(orgId, reader))[kind]) return false;
  }
  return true;
});
