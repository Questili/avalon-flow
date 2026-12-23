// apps/server/src/avalon. One private Work record, two reachable agents, no manual
// answerer override. A delegated run's native card is NOT the Work record itself.
// packages/contracts/src/avalonChat.ts:234-235,1026-1027 depends on Effect Schema.
// This slice uses only working and completed; no waiting or decision states.
const ownerLevel = (person: Person) => person === "owner" || person === "co_owner";

type Person = "creator" | "assignee" | "owner" | "co_owner" | "outsider";
let viewer: Person = "outsider";
let chat = false;
let readBy = "none";
let holder = "finance";
let lead = "none";
let mention = "none";
let routed = "pending";
let holderAtMessage = "none";
let audience = "none";
let projectShared = false;
let linkShared = false;
let context = "pending";
let projectIncluded = false;
let linkIncluded = false;

// work/ownerWork.ts:148-161; work/taskDiscuss.ts:67-116,382-424,535-556.
// Creator and assignee are on the task; assignee stays alsoOn after delegating.
// No team-wide scope, public parent or additional grants.
export function discuss(person: Person) {
  if (chat || card !== "none") return;
  viewer = person;
  chat = true;
  // work/taskDiscuss.ts:258-287. Both leads join; only the holder becomes default.
  lead = holder;
}

export function openHistory() {
  if (!chat || readBy !== "none") return;
  const onTask = viewer === "creator" || viewer === "assignee";
  readBy = ownerLevel(viewer) || onTask ? viewer : "denied";
}

// work/ownerWork.ts:1561-1579; work/AvalonRecords.ts:4074-4079; work/taskDiscuss.ts:syncTaskChatAfterRecordChange.
// Reassignment updates automatic holding-agent routing when no manual override is set.
export function reassign() {
  if (!chat || holder !== "finance") return;
  holder = "chief";
  lead = "chief";
}

// chat/AvalonGroups.ts:1006-1023 protects the holder. lead/queueForMessage.ts:351-380
// orders by configured lead, not the record. floor/AvalonFloor.ts:91-120.
export function message(to: "unnamed" | "person" | "chief" | "finance") {
  if (readBy === "none" || readBy === "denied" || routed !== "pending") return;
  holderAtMessage = holder;
  mention = to;
  routed = to === "person" ? "none" : to === "unnamed" ? lead : to;
}

// lead/context/taskContext.ts:25-65: intersection over readers, independently
// applied to task, project and linked record. A missing audience fails closed.
export function buildContext(
  readers: "owners" | "mixed" | "missing" | "lostAccess",
  project: boolean,
  link: boolean,
) {
  if (routed === "pending" || routed === "none" || context !== "pending") return;
  audience = readers;
  projectShared = project;
  linkShared = link;
  const recordVisible = readers !== "lostAccess";
  if (audience === "missing" || !recordVisible) {
    context = "absent";
    return;
  }
  context = "task";
  projectIncluded = audience === "owners" || projectShared;
  linkIncluded = audience === "owners" || linkShared;
}

// chat/rpcHandlers.ts:169-175,482-483; chat/AvalonChatService.ts:5268-5330.
// Two requests can both observe the same live run before either dispatches.
let card = "none";
// Independent of Work discussion: a server-issued widget in a chat both
// owners can read. Factor the disjoint state spaces rather than cross them.
export function loadCard(kind: "local" | "foreign" | "closed" | "wrongWidget" | "inaccessible") {
  if (chat || card !== "none") return;
  card = kind;
}
let status = "working";
let cancelBy = "none";
let steerBy = "none";
let interruptRequested = false;
let cancelled = false;
let steered = false;
let workedAfterCancel = false;

export function authorize(actor: Person, command: "cancel" | "steer") {
  if (!ownerLevel(actor) || card !== "local" || status !== "working") return;
  if (command === "cancel" && cancelBy === "none") cancelBy = actor;
  if (command === "steer" && steerBy === "none") steerBy = actor;
}

export function requestInterrupt() {
  if (cancelBy === "none" || status !== "working") return;
  interruptRequested = true;
}

// interrupt_requested is not termination. Only completed cancellation retires
// this run; a pending steer_active is bound to that run ID and cannot restart it.
export function endRun() {
  if (card === "none" || status !== "working") return;
  status = interruptRequested ? "cancelled" : "completed";
  cancelled = interruptRequested;
}

export function dispatchSteer() {
  if (steerBy === "none" || steered || status !== "working") return;
  steered = true;
  workedAfterCancel = cancelled;
}

export function outsiderNeverReadsTaskChat() {
  return readBy !== "outsider" && (readBy !== "denied" || viewer === "outsider");
}

export function contextRespectsEveryReader() {
  return (
    context !== "task" ||
    (audience !== "missing" &&
      audience !== "lostAccess" &&
      (audience === "owners" ||
        ((!projectIncluded || projectShared) && (!linkIncluded || linkShared))))
  );
}

export function holdingAgentRoutesTaskMessages() {
  return (
    routed === "pending" ||
    (mention === "unnamed"
      ? routed === holderAtMessage
      : mention === "person"
        ? routed === "none"
        : routed === mention)
  );
}

export function cancelledTaskStopsFurtherWork() {
  return !workedAfterCancel && (!cancelled || status === "cancelled");
}

export function onlyAuthorizedActorCanCancelOrSteer() {
  return (
    (!interruptRequested ||
      (card === "local" && (cancelBy === "owner" || cancelBy === "co_owner"))) &&
    (!steered || (card === "local" && (steerBy === "owner" || steerBy === "co_owner")))
  );
}
