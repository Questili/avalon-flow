// Wave 7.2 contract for ui/bind, ui/actions and space_shape. One arbitrary
// register and one contention round: either three edits of the same revision,
// or three creates for the same absent key. Each device has its own proposal.
type Device = "web" | "ios" | "android";
type Phase = "cold" | "loading" | "ready" | "held" | "done";
type Access = "allowed" | "roleRevoked" | "booksRevoked";
let phase: Record<Device, Phase> = { web: "cold", ios: "cold", android: "cold" };
let requested: Record<Device, number> = { web: 0, ios: 0, android: 0 };
let baseRevision: Record<Device, number> = { web: 0, ios: 0, android: 0 };
let sealedSchema: Record<Device, number> = { web: 0, ios: 0, android: 0 };
let wire: "empty" | "reference" | "resolved" = "empty";
let operation: "create" | "edit" = "create";
let schema = 0;
let epoch = 0;
let access: Access = "allowed";
let revision = 0;
let winners = 0;
let appliedSchema = -1;
let reviewedSchema = -1;
let accessAtCommit: Access = "allowed";
let deliveredEpoch = -1;
let currentAtDelivery = -1;

export function place(kind: "create" | "edit") {
  if (wire !== "empty") return;
  wire = "reference";
  operation = kind;
  revision = kind === "create" ? 0 : 1;
}

export function hydrate(device: Device) {
  if (wire === "empty" || access !== "allowed" || winners !== 0) return;
  if (phase[device] !== "cold" && phase[device] !== "ready") return;
  requested[device] = epoch;
  baseRevision[device] = revision;
  phase[device] = "loading";
}

export function deliver(device: Device) {
  if (phase[device] !== "loading") return;
  if (requested[device] !== epoch) {
    phase[device] = "cold";
    return;
  }
  phase[device] = "ready";
  deliveredEpoch = requested[device];
  currentAtDelivery = epoch;
}

export function spaceShape() {
  if (schema !== 0 || wire === "empty") return;
  schema += 1;
  epoch += 1;
}

export function revoke(reason: "roleRevoked" | "booksRevoked") {
  if (access !== "allowed" || wire === "empty") return;
  access = reason;
  epoch += 1;
}

export function propose(device: Device) {
  if (phase[device] !== "ready" || requested[device] !== epoch || access !== "allowed") return;
  sealedSchema[device] = schema;
  phase[device] = "held";
}

export function confirm(device: Device) {
  if (phase[device] !== "held" || access !== "allowed") return;
  if (sealedSchema[device] !== schema) return;
  if (operation === "create" ? revision !== 0 : revision !== baseRevision[device]) return;
  accessAtCommit = access;
  appliedSchema = schema;
  reviewedSchema = sealedSchema[device];
  winners += 1;
  revision += 1;
  epoch += 1;
  phase[device] = "done";
}

export const SchemaDriftBlocksStaleProposal = () => appliedSchema === reviewedSchema;
export const RevokedPermissionBlocksConfirm = () => accessAtCommit === "allowed";
export const CrossDeviceRacePreservesSingleWinner = () => winners <= 1;
export const PublicMessageCarriesNoResolvedSpaceData = () => wire !== "resolved";
export const StaleHydrationEpochDiscarded = () => deliveredEpoch === currentAtDelivery;
