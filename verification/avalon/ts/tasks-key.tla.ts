// A coding agent's tasks key (`/avalon/you/mcp`) checked with TLA-ts: `npx --package tla-ts@0.0.21 tla tasks-key.tla.ts`.
// One run covers three independent scenarios, chosen at the start so their states add instead of
// multiplying: what each reach may see and touch, `send_message` dedupe with file uploads and two
// racing calls, and the `get_agent_reply` long poll. Paths are under apps/server/src/avalon/.
import { keySentClientId } from "../../../apps/server/src/avalon/chat/keySent.ts";

type Reach = "tasks" | "everything";
type Scenario = "reach" | "send" | "poll";
type Holder = "me" | "teammate" | "agent";
type Client = "none" | "open" | "hidden";
// mine: the key person's own task. agents: an agent holds it. assigned: given to the person by an
// agent (`assignedByAgent`). hidden: labelled, or under a labelled client (`keyHidden`).
type Task = "mine" | "agents" | "assigned" | "hidden";
type Request = "a" | "b";
type Phase = "idle" | "checked" | "uploaded" | "done" | "failed";
type PollPhase = "idle" | "firstRead" | "subscribing" | "subscribed" | "waiting" | "done";

const SESSION = "key-session";
const TASKS: readonly Task[] = ["mine", "agents", "assigned", "hidden"];

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts starts an unassigned `let` at every value.
let scenario!: Scenario;
let reach: Reach = "tasks";
let reachChosen = false;

// ── Reach ────────────────────────────────────────────────────────────────────────────────────
// Three operations per run: each check is about one call; the others catch one leaking into the next.
let reachOps = 0;
let listedAgent = false;
let created: { holder: Holder; client: Client }[] = [];
let clientSetOn: Record<Task, boolean> = {
  mine: false,
  agents: false,
  assigned: false,
  hidden: false,
};
let linkedOn: Record<Task, boolean> = {
  mine: false,
  agents: false,
  assigned: false,
  hidden: false,
};
let handedBack: Record<Task, boolean> = {
  mine: false,
  agents: false,
  assigned: false,
  hidden: false,
};

export const chooseReach = (key: Reach) => {
  if (scenario !== "reach" || reachChosen) return;
  reach = key;
  reachChosen = true;
};

const reachTurn = () => scenario === "reach" && reachChosen && reachOps < 3;
const reachable = (task: Task) => task !== "hidden";
const agentOnTask = (task: Task) => task === "agents";

// tasksKey/people.ts:37 — a tasks key lists people only; everything lists messageable agents.
export const listPeople = () => {
  if (!reachTurn() || listedAgent) return;
  const agents = reach === "tasks" ? [] : ["agent"];
  listedAgent = agents.length > 0;
  reachOps += 1;
};

// tasksKey/tasks.ts:254-266 checkTaskParticipant, :379-386 checkTaskClient, :398-428 createTask.
export const createTask = (holder: Holder, client: Client) => {
  if (!reachTurn() || created.length >= 1) return;
  if (reach === "tasks" && holder === "agent") return;
  if (client !== "none" && reach === "tasks") return;
  if (client === "hidden") return;
  created = [...created, { holder, client }];
  reachOps += 1;
};

// tasksKey/tasks.ts:436-480 updateTask: withTask (:269-290) first, then checkTaskClient.
export const updateTaskClient = (task: Task, client: "open" | "hidden") => {
  if (!reachTurn() || clientSetOn[task]) return;
  if (!reachable(task)) return;
  if (reach === "tasks" && agentOnTask(task)) return;
  if (reach === "tasks") return;
  if (client === "hidden") return;
  clientSetOn = { ...clientSetOn, [task]: true };
  reachOps += 1;
};

// tasksKey/acts.ts:507-526 addLink: withTask for a tasks key, reachKey for everything.
export const addLink = (task: Task) => {
  if (!reachTurn() || linkedOn[task]) return;
  if (!reachable(task)) return;
  if (reach === "tasks" && agentOnTask(task)) return;
  linkedOn = { ...linkedOn, [task]: true };
  reachOps += 1;
};

// tasksKey/tasks.ts:304-315 handTaskBack: withTask, then refused when `assignedByAgent !== null`.
export const handTaskBack = (task: Task) => {
  if (!reachTurn() || handedBack[task]) return;
  if (!reachable(task)) return;
  if (reach === "tasks" && agentOnTask(task)) return;
  if (reach === "tasks" && task === "assigned") return;
  handedBack = { ...handedBack, [task]: true };
  reachOps += 1;
};

export const tasksKeyNeverSeesAgentsOrUnreachableClients = () =>
  !(reach === "tasks" && listedAgent) &&
  created.every(
    (task) =>
      task.client !== "hidden" &&
      !(reach === "tasks" && (task.client !== "none" || task.holder === "agent")),
  ) &&
  !(reach === "tasks" && TASKS.some((task) => clientSetOn[task])) &&
  TASKS.every((task) => reachable(task) || (!linkedOn[task] && !clientSetOn[task])) &&
  !(reach === "tasks" && (linkedOn.agents || handedBack.agents));

export const agentAssignedTaskCannotHandBack = () => !(reach === "tasks" && handedBack.assigned);

// ── send_message: requestId dedupe and uploads (tasksKey/chat.ts:496-698) ─────────────────────
// Each call: optional requestId, one file. Ids for a call without one are fresh per call (:584-587).
let requestIdOf: Record<Request, "r1" | "none"> = { a: "none", b: "none" };
let phase: Record<Request, Phase> = { a: "idle", b: "idle" };
let clientIdOf: Record<Request, string> = { a: "", b: "" };
let storedBy: Record<Request, string> = { a: "", b: "" };
let files: string[] = [];
let messages: { clientId: string; file: string; from: Request }[] = [];
let returned: Record<Request, string> = { a: "", b: "" };

export const chooseRequestIds = (a: "r1" | "none", b: "r1" | "none") => {
  if (scenario !== "send" || phase.a !== "idle" || phase.b !== "idle") return;
  if (clientIdOf.a !== "") return;
  requestIdOf = { a, b };
  clientIdOf = {
    a: keySentClientId(SESSION, a === "none" ? "uuid-a" : a),
    b: keySentClientId(SESSION, b === "none" ? "uuid-b" : b),
  };
};

// :606-622 — with a requestId, an already committed message answers without uploading.
export const precheck = (r: Request) => {
  if (scenario !== "send" || phase[r] !== "idle" || clientIdOf[r] === "") return;
  const existing = messages.find((m) => m.clientId === clientIdOf[r]);
  if (requestIdOf[r] !== "none" && existing !== undefined) {
    returned = { ...returned, [r]: existing.clientId };
    phase = { ...phase, [r]: "done" };
    return;
  }
  phase = { ...phase, [r]: "checked" };
};

// :624-643 — uploads go outside the send transaction; each gets a fresh id (AvalonAttachmentStore:129).
export const upload = (r: Request) => {
  if (scenario !== "send" || phase[r] !== "checked") return;
  const id = `file-${r}`;
  files = [...files, id];
  storedBy = { ...storedBy, [r]: id };
  phase = { ...phase, [r]: "uploaded" };
};

// :650-697 inside `keyed`'s outer transaction (tasks.ts:67-83). The chat service finds a message
// with this client id or posts one (AvalonChatService.ts:3326-3394); unused uploads go after.
export const sendCommits = (r: Request) => {
  if (scenario !== "send" || phase[r] !== "uploaded") return;
  const mine = storedBy[r];
  const existing = messages.find((m) => m.clientId === clientIdOf[r]);
  const message = existing ?? { clientId: clientIdOf[r], file: mine, from: r };
  if (existing === undefined) messages = [...messages, message];
  if (message.file !== mine) files = files.filter((f) => f !== mine);
  returned = { ...returned, [r]: message.clientId };
  phase = { ...phase, [r]: "done" };
};

// A failure or interruption inside the transaction rolls the message back; `onError` removes only
// this call's own uploads (:645-660).
export const sendFails = (r: Request) => {
  if (scenario !== "send" || phase[r] !== "uploaded") return;
  files = files.filter((f) => f !== storedBy[r]);
  phase = { ...phase, [r]: "failed" };
};

export const retryNeverDeletesCommittedAttachment = () =>
  messages.every((m) => files.includes(m.file));

export const sameRequestIdIdempotent = () =>
  messages.every((m) => messages.filter((n) => n.clientId === m.clientId).length === 1) &&
  !(
    requestIdOf.a !== "none" &&
    requestIdOf.a === requestIdOf.b &&
    phase.a === "done" &&
    phase.b === "done" &&
    returned.a !== returned.b
  );

export const omittedRequestIdNeverDeduplicates = () =>
  (["a", "b"] as const).every(
    (r) =>
      requestIdOf[r] !== "none" ||
      phase[r] !== "done" ||
      messages.some((m) => m.from === r && m.clientId === clientIdOf[r]),
  );

// ── get_agent_reply long poll (tasksKey/chat.ts:360-488) ─────────────────────────────────────
let waitSeconds: 0 | 30 = 0;
let pollPhase: PollPhase = "idle";
let replied = false;
let subscribed = false;
let eventPending = false;
let pollResult: "none" | "replied" | "still_working" = "none";

export const askWait = (wait: 0 | 30) => {
  if (scenario !== "poll" || pollPhase !== "idle") return;
  waitSeconds = wait;
  pollPhase = "firstRead";
};

/** @fair */
export const agentReplies = () => {
  if (scenario !== "poll" || replied) return;
  replied = true;
  if (subscribed) eventPending = true;
};

// :453-457 — the first read answers unless the agent is still working and the call waits.
/** @fair */
export const firstRead = () => {
  if (scenario !== "poll" || pollPhase !== "firstRead") return;
  if (replied || waitSeconds <= 0) {
    pollResult = replied ? "replied" : "still_working";
    pollPhase = "done";
    return;
  }
  pollPhase = "subscribing";
};

// :461-462 — the hub subscription starts after the first read, so a reply can land in between.
/** @fair */
export const subscribe = () => {
  if (scenario !== "poll" || pollPhase !== "subscribing") return;
  subscribed = true;
  pollPhase = "subscribed";
};

// :463-465 — re-check after subscribing, so a reply committed in the gap is never missed.
/** @fair */
export const recheckAfterSubscribe = () => {
  if (scenario !== "poll" || pollPhase !== "subscribed") return;
  if (replied) {
    pollResult = "replied";
    subscribed = false;
    pollPhase = "done";
    return;
  }
  pollPhase = "waiting";
};

// :466-477 — each hub event reads again.
/** @fair */
export const hubEvent = () => {
  if (scenario !== "poll" || pollPhase !== "waiting" || !eventPending) return;
  eventPending = false;
  if (!replied) return;
  pollResult = "replied";
  subscribed = false;
  pollPhase = "done";
};

// :480-487 — the timeout reads once more. Deliberately not fair: a reply must wake the poll.
export const timeout = () => {
  if (scenario !== "poll" || pollPhase !== "waiting") return;
  pollResult = replied ? "replied" : "still_working";
  subscribed = false;
  eventPending = false;
  pollPhase = "done";
};

export const pollAnswersWhatItRead = () =>
  !(pollPhase === "done" && pollResult === "replied" && !replied);

const replyWaitedFor = () =>
  scenario === "poll" && replied && waitSeconds > 0 && pollPhase !== "idle";

const pollSettled = () => pollPhase === "done";

/** @leadsTo pollSettled */
export const replyWakesWaitingPoll = () => replyWaitedFor() && !pollSettled();
