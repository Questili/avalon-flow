import * as Effect from "effect/Effect";
import type { KinOrgId, KinRegisterAction, KinRegisterVisibility } from "@t3tools/contracts";
import { holds } from "../people/handoverRows.ts";
import { sectionOnFor } from "../shell/KinShell.ts";
import { placesOf, type KinViewer } from "../work/teamView.ts";
import type { ListDef } from "../work/registers.ts";

const defaults: KinRegisterVisibility = {
  place: "none",
  contactFields: [],
  requiresBooks: false,
  neverTeam: false,
};

export const registerPolicy = (id: string, def?: ListDef): KinRegisterVisibility => {
  switch (id) {
    case "clients":
    case "contacts":
    case "projects":
    case "deals":
      return { ...defaults, place: "clients", contactFields: ["email", "phone"] };
    case "docs":
      return { ...defaults, place: "docs" };
    case "bank_transactions":
      return { ...defaults, place: "money", neverTeam: true, requiresBooks: true };
    case "invoices":
    case "expenses":
    case "receipts":
    case "quotes":
      return { ...defaults, place: "money" };
    default:
      return def?.visibility ?? defaults;
  }
};

export const registerOpen = Effect.fn("KinSpaces.registerOpen")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  policy: KinRegisterVisibility,
) {
  const { place, requiresBooks, neverTeam } = policy;
  if (neverTeam || (place !== "none" && !(yield* sectionOnFor(orgId, place)))) return false;
  if (viewer._tag === "ownerLevel") return true;
  if (!viewer.people.length) return false;
  for (const person of viewer.people) {
    if (place !== "none" && !(yield* placesOf(orgId, person))[place]) return false;
    if (requiresBooks && !(yield* holds(orgId, person, "books"))) return false;
  }
  return true;
});

export const actionGateAllowed = Effect.fn("KinSpaces.actionGateAllowed")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  def: ListDef,
  action: KinRegisterAction,
) {
  if (viewer.keyed || (action.gate === "owner_level" && viewer._tag !== "ownerLevel")) return false;
  return yield* registerOpen(orgId, viewer, {
    ...defaults,
    place: action.gate === "clients" || action.gate === "money" ? action.gate : "none",
    requiresBooks:
      action.gate === "books" || def.payments === true || def.visibility?.requiresBooks === true,
  });
});
