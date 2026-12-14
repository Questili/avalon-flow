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

/** Single openability rule shared by `KinSpaces.homeOpenTo`, `checkProcessSpace`, and workflow task origins. */
export const spaceHomeOpenTo = Effect.fn("KinSpaces.homeOpenTo")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  space: string,
  starter: KinSpaceBody | undefined,
) {
  let kind = space;
  if (space.startsWith("team-")) {
    if (!starter) return false;
    const details = starter.pages
      .find((page) => page.id === "entry")
      ?.blocks.find((block) => block.id === "details");
    if (details?.type === "record" && isSpaceRegister(details.list))
      return (yield* registerFields(orgId, viewer, details.list)) !== null;
    if (details?.type === "record") kind = details.list === "invoices" ? "money" : details.list;
    else if (!starter.composed && kinSpaceListsRead(starter).includes("clients")) kind = "clients";
  }
  if (kind === "projects") return (yield* workFields(orgId, viewer, "projects")) !== null;
  if (kind !== "clients" && kind !== "money") return true;
  if (!(yield* sectionOnFor(orgId, kind))) return false;
  if (viewer._tag === "ownerLevel") return true;
  if (!viewer.people.length) return false;
  for (const reader of viewer.people) {
    // As Money's and Clients' own gates: a project they lead opens the home, its rows stay scoped.
    if (!(yield* placesOf(orgId, reader)).reaches[kind]) return false;
  }
  return true;
});
