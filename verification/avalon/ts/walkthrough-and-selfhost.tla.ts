// Sources: chats/AvalonHomeScreen.tsx, features/voice-input/voiceDestination.ts, avalonOutboxDelivery.ts.
// Entry routes before sign-in and after access ends. Welcome is optional,
// not the route that grants authority. Pairing and recovery can deep-link.
type Access = "new" | "signed_out" | "access_ended" | "signed_in";
type Route = "welcome" | "join" | "pair" | "recovery";
let access: Access = "new";
let screen: Route = "welcome";

export function Session(next: Access) {
  access = next;
  screen = "welcome";
}
const reachable = (target: Route) =>
  access !== "signed_in" && (screen === "welcome" || target === "welcome" || screen === target);
export function Navigate(target: Route) {
  if (reachable(target)) screen = target;
}

export const WelcomeNeverBlocksPairOrRecovery = () =>
  access === "signed_in" ||
  (screen === "welcome"
    ? reachable("join") && reachable("pair") && reachable("recovery")
    : reachable("welcome"));

// An OS keyboard fallback never invokes the operate-only transcription RPC.
type Scope = "operate" | "chat-only";
let scope: Scope = "chat-only";
let fallback = false;
let inserted = false;
let submitted = false;
let pressedSend = false;
let calledHost = false;

export function ConfigureVoice(session: Scope, keyboard: boolean) {
  scope = session;
  fallback = keyboard;
  inserted = false;
  submitted = false;
  pressedSend = false;
  calledHost = false;
}
const mic = () => access === "signed_in" && (scope === "operate" || fallback);
export function Dictate() {
  if (!mic() || submitted) return;
  calledHost = scope === "operate";
  inserted = true;
}
export function Submit() {
  if (inserted && access === "signed_in") {
    pressedSend = true;
    inserted = false;
    submitted = true;
  }
}
export const DictationInsertsOnlyAndScoped = () =>
  submitted === pressedSend &&
  !(submitted && inserted) &&
  (!calledHost || inserted || submitted) &&
  (scope === "operate" || (!calledHost && (!mic() || fallback)));

// A single clientMessageId survives disconnects, including losing an ACK.
// Reconcile an already persisted send before considering a fresh write.
type Delivery = "draft" | "queued" | "sent" | "recoverable";
let delivery: Delivery = "draft";
let online = false;
let sight = true;
let attached = false;
let writes = 0;
let deniedAtCommit = false;

export function QueueOffline() {
  if (online || !sight || delivery !== "draft" || access !== "signed_in") return;
  attached = true;
  delivery = "queued";
}
export function Connection(connected: boolean) {
  online = connected;
}
export function ChangeSight(allowed: boolean) {
  sight = allowed;
}
export function Deliver(ack: boolean) {
  if (!online || delivery !== "queued" || access !== "signed_in") return;
  if (writes === 0) {
    deniedAtCommit = attached && !sight;
    if (attached && !sight) {
      delivery = "recoverable";
      return;
    }
    writes += 1;
  }
  if (ack) delivery = "sent";
}
export function RemoveRefAndRetry() {
  if (delivery !== "recoverable") return;
  deniedAtCommit = false;
  attached = false;
  delivery = "queued";
}

export const OfflineContextSendSafe = () =>
  deniedAtCommit === (delivery === "recoverable") &&
  writes <= 1 &&
  (delivery !== "sent" || writes === 1) &&
  (delivery !== "recoverable" || (attached && writes === 0));

// Host readiness matches ops/avalon/host/health.sh (both normal and --bootstrap).
// Pairing and AI sign-in persist independently of a viewer signing out or a sandbox/backup lapse.
type Sandbox = "absent" | "verified" | "failed";
type Backups = "unset" | "ok" | "failed";
type Readiness =
  | "unhealthy"
  | "ready_to_pair"
  | "owner_setup_required"
  | "backups_pending"
  | "operational";
let paired = false;
let signedIn = false;
let sandbox: Sandbox = "absent";
let backups: Backups = "unset";
export function PairOwner() {
  if (paired) return;
  paired = true;
}
export function CompleteSignIn() {
  if (!paired || signedIn) return;
  signedIn = true;
}
export function ProbeSandbox(next: Sandbox) {
  sandbox = next;
}
export function ProbeBackups(next: Backups) {
  backups = next;
}
const hostFailed = () => sandbox === "failed" || backups === "failed";
const readinessFor = (bootstrap: boolean): Readiness => {
  if (hostFailed()) return "unhealthy";
  if (!paired) return "ready_to_pair";
  if (!signedIn) return "owner_setup_required";
  if (backups === "unset") return bootstrap ? "backups_pending" : "unhealthy";
  return "operational";
};
const exitZeroFor = (bootstrap: boolean) =>
  !hostFailed() && (bootstrap || (signedIn && backups === "ok"));
export const HostReadinessMatchesHealthScript = () => {
  const normal = readinessFor(false);
  const bootstrap = readinessFor(true);
  return (
    (!hostFailed() ||
      (normal === "unhealthy" &&
        bootstrap === "unhealthy" &&
        !exitZeroFor(false) &&
        !exitZeroFor(true))) &&
    (hostFailed() ||
      !paired ||
      !signedIn ||
      backups !== "unset" ||
      (normal === "unhealthy" &&
        !exitZeroFor(false) &&
        bootstrap === "backups_pending" &&
        exitZeroFor(true))) &&
    (normal === "operational") === (!hostFailed() && paired && signedIn && backups === "ok") &&
    (bootstrap === "operational") === (normal === "operational") &&
    (normal === "ready_to_pair") === (!hostFailed() && !paired) &&
    (normal === "owner_setup_required") === (!hostFailed() && paired && !signedIn) &&
    (!exitZeroFor(false) || (!hostFailed() && signedIn && backups === "ok")) &&
    exitZeroFor(true) === !hostFailed()
  );
};
