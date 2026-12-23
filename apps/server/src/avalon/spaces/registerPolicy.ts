import {
  type AvalonOrgId,
  type AvalonRegisterAction,
  type AvalonSpaceRow,
  type AvalonSpaceField,
  type AvalonRegisterVisibility,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { alreadyIssued } from "../gendocs/numbering.ts";
import { byKey } from "../work/recordRows.ts";
import { holds } from "../people/handoverRows.ts";
import { sectionOnFor } from "../shell/AvalonShell.ts";
import { hasLiveTeamSession, placesOf, type AvalonViewer } from "../work/teamView.ts";
import { actionApplies, numberingOf, type ListDef } from "../work/registers.ts";

const defaults: AvalonRegisterVisibility = {
  place: "none",
  contactFields: [],
  requiresBooks: false,
  neverTeam: false,
};

export const registerPolicy = (id: string, def?: ListDef): AvalonRegisterVisibility => {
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

export const registerOpen = Effect.fn("AvalonSpaces.registerOpen")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  policy: AvalonRegisterVisibility,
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

export const canWriteRegister = Effect.fn("AvalonSpaces.canWriteRegister")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def?: ListDef,
) {
  if (viewer.keyed) return false;
  if (viewer._tag === "ownerLevel") return true;
  const [person] = viewer.people;
  if (!person || viewer.people.length !== 1 || !(yield* hasLiveTeamSession(orgId, person)))
    return false;
  return (
    !(def?.payments || def?.visibility?.requiresBooks) || (yield* holds(orgId, person, "books"))
  );
});

export const actionGateAllowed = Effect.fn("AvalonSpaces.actionGateAllowed")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  action: AvalonRegisterAction,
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
export const actionAvailable = Effect.fn("AvalonSpaces.actionAvailable")(function* (
  orgId: AvalonOrgId,
  viewer: AvalonViewer,
  def: ListDef,
  row: AvalonSpaceRow,
  fields: readonly AvalonSpaceField[],
  action: AvalonRegisterAction,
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
  if (!(yield* actionGateAllowed(orgId, viewer, def, action))) return false;
  if (!action.issueNumber) return true;
  // Configured billing series still require the same owner-level tap as Money.issue.
  const rule = numberingOf(def);
  if (rule && (viewer._tag !== "ownerLevel" || rule.prefix !== action.issueNumber.prefix))
    return false;
  const number = def.fields.find((field) => field.key === "number");
  if (number && (number.retired || number.type !== "text" || row.values.number !== null))
    return false;
  const record = yield* byKey(orgId, row.key);
  return !!record && !(yield* alreadyIssued(orgId, record));
});
