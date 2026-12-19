import {
  type KinOrgId,
  type KinRegisterAction,
  type KinSpaceRow,
  type KinSpaceField,
  type KinRegisterVisibility,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { holds } from "../people/handoverRows.ts";
import { sectionOnFor } from "../shell/KinShell.ts";
import { placesOf, type KinViewer } from "../work/teamView.ts";
import { actionApplies, type ListDef } from "../work/registers.ts";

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

/** The same projected row and gate decide the offer on the record and each gateway request. */
export const actionAvailable = Effect.fn("KinSpaces.actionAvailable")(function* (
  orgId: KinOrgId,
  viewer: KinViewer,
  def: ListDef,
  row: KinSpaceRow,
  fields: readonly KinSpaceField[],
  action: KinRegisterAction,
) {
  if (
    !row.can.edit ||
    !actionApplies(action, row.values) ||
    (action.when && !fields.some((f) => f.name === action.when?.field)) ||
    action.inputs?.some(({ field }) => !fields.some((f) => f.name === field && f.writes)) ||
    Object.keys(action.patch).some(
      (name) => name === "owner" || !fields.some((f) => f.name === name && f.writes),
    ) ||
    (action.patch.state !== undefined &&
      (!def.states.some((s) => s === action.patch.state) ||
        (row.can.states && !row.can.states.some((s) => s === action.patch.state))))
  )
    return false;
  return yield* actionGateAllowed(orgId, viewer, def, action);
});
