// GitHub wakes checked with TLA-ts: `npx tla@0.0.21 github-routing.tla.ts`. Three independent scenarios,
// chosen at the start so their states add: where a GitHub-started turn's words go, the loop caps on
// a thread, and which GitHub reads mark a turn as outside-read. Paths are under apps/server/src/kin/.

type Scenario = "routing" | "caps" | "taint";
type NotifyMode = "github_only" | "check_in" | "chat";
type Agent = "lead" | "reviewer" | "removed";
type Called = "none" | "slash" | Agent;
type Level = "skip" | "quiet" | "check_in" | "now";
type Place = "none" | "ownerDirect" | "notifyChat" | "askedChat" | "heldForCheckIn";
type Thread = "companyInside" | "companyOutsider" | "foreign";
type Audience = "owner_only" | "shared";
type Repo = "company" | "thirdParty";

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts starts an unassigned `let` at every value.
let scenario!: Scenario;

// ── Routing (github/GitHubWatch.ts, github/githubTriggers.ts, reply/KinReplyBridge.ts) ────────
// The agent is a model: the server enforces `github_only` only through the turn's instructions
// (github/eventPrompt.ts:273-277). This constant says the agent follows them; set it false to see
// what the server alone allows.
const AGENT_FOLLOWS_PROMPT = true;
const LIVE: readonly Agent[] = ["lead", "reviewer"];

let configured = false;
let mode: NotifyMode = "github_only";
let configuredAgent: Agent | "none" = "none";
let notifyChatLive = false;
let agentInNotifyChat = false;
let ownerCheckIn = false;
let askedBy = false;
let woken: Agent | "none" = "none";
let calledWith: Called = "none";
let place: Place = "none";
let sentLevel: Level = "skip";

// github/githubWatchStore.ts:145-196 — a repo's stored preference (`notify_mode`, `agent_id`).
export const configureRepo = (
  m: NotifyMode,
  agent: Agent | "none",
  notifyChat: boolean,
  member: boolean,
  checkIn: boolean,
) => {
  if (scenario !== "routing" || configured) return;
  configured = true;
  mode = m;
  configuredAgent = agent;
  notifyChatLive = m === "chat" && notifyChat;
  agentInNotifyChat = member;
  ownerCheckIn = checkIn;
};

// GitHubWatch.ts:2057-2065 repoAgentId; githubTriggers.ts:182-206 calledAgent; GitHubWatch.ts:2153-2155.
export const triggerWakes = (called: Called, asked: boolean) => {
  if (scenario !== "routing" || !configured || woken !== "none") return;
  const repoAgent: Agent =
    configuredAgent !== "none" && LIVE.includes(configuredAgent) ? configuredAgent : "lead";
  const named: Agent | undefined =
    called === "none" || called === "slash"
      ? repoAgent
      : LIVE.includes(called)
        ? called
        : undefined;
  if (named === undefined) return;
  woken = LIVE.includes(named) ? named : "lead";
  calledWith = called;
  askedBy = asked;
};

const promptAllows = (level: Level) =>
  askedBy ||
  (mode === "github_only"
    ? level === "skip" || level === "now"
    : mode === "chat"
      ? level === "skip" || level === "quiet"
      : level === "skip" || level === "check_in" || level === "now");

// KinReplyBridge.ts:1586-1606 githubNotifyChat, :1612-1630 routineGitHub, :1812-1858 the level.
export const agentSends = (level: Level) => {
  if (scenario !== "routing" || woken === "none" || place !== "none" || sentLevel !== "skip")
    return;
  if (AGENT_FOLLOWS_PROMPT && !promptAllows(level)) return;
  sentLevel = level;
  if (level === "skip") {
    place = "none";
    return;
  }
  const routed = mode === "chat" && notifyChatLive && agentInNotifyChat && !askedBy;
  const lane: Place = routed ? "notifyChat" : askedBy ? "askedChat" : "ownerDirect";
  const held =
    level === "check_in" || (level === "quiet" && lane === "ownerDirect" && ownerCheckIn);
  place = held && lane === "ownerDirect" ? "heldForCheckIn" : lane;
};

export const githubOnlyNeverPostsToOwnerDirectChat = () =>
  !(mode === "github_only" && !askedBy && place === "ownerDirect" && sentLevel !== "now") &&
  !(mode === "github_only" && place === "notifyChat");

export const wokenAgentIsLiveAndHonorsRepoChoice = () =>
  woken === "none" ||
  (LIVE.includes(woken) &&
    !(
      (calledWith === "none" || calledWith === "slash") &&
      configuredAgent === "reviewer" &&
      woken !== "reviewer"
    ));

// ── Loop caps on one thread (GitHubWatch.ts:1011-1025, :1174-1250) ─────────────────────────────
const TRIAGE_REPLIES = 3; // githubTriggers.ts:15
const PER_THREAD_HOURLY = 5; // GitHubWatch.ts:111

let thread: Thread = "companyInside";
let workLimits = false;
let threadChosen = false;
let comments = 0;
let claimed: boolean[] = [false, false, false, false, false, false];
let replyWakes = 0;
let hourWakes = 0;
let kinSpokeAfter = 0;

export const chooseThread = (t: Thread, limits: boolean) => {
  if (scenario !== "caps" || threadChosen) return;
  thread = t;
  workLimits = limits;
  threadChosen = true;
};

// A reply on the issue after Kin's first comment (`triage_reply`); its key names the comment.
export const someoneReplies = () => {
  if (scenario !== "caps" || !threadChosen || comments >= 6) return;
  comments += 1;
};

// `inside` (githubTriggers.ts:355) is false once anyone who can't write joins; `loopGuarded`.
const inside = () => thread !== "companyOutsider";
const companyRepo = () => thread !== "foreign";
const guarded = () => !inside() || workLimits || !companyRepo();

// claimTrigger in one transaction: a key already handled is "seen"; a reply needs Kin to have spoken
// since; `repliesLeft` and the hourly count decide; a wake is recorded with the key. Two looks (the
// poll and a webhook's `look`) may claim the same comment; the second finds it handled. A "spent"
// reply records nothing (:1243); a capped one records its key without a wake (:1245-1258).
const claim = (comment: number) => claimed.map((done, i) => done || i === comment - 1);
export const claimReply = (comment: 1 | 2 | 3 | 4 | 5 | 6) => {
  if (scenario !== "caps" || comment > comments) return;
  if (claimed[comment - 1]) return;
  if (kinSpokeAfter >= comment) return;
  if (guarded() && TRIAGE_REPLIES - replyWakes <= 0) return;
  claimed = claim(comment);
  if (guarded() && hourWakes >= PER_THREAD_HOURLY) return;
  replyWakes += 1;
  hourWakes += 1;
};

// The woken agent's comment on the issue: replies after it may wake it again.
export const kinComments = () => {
  if (scenario !== "caps" || kinSpokeAfter >= comments) return;
  kinSpokeAfter = comments;
};

export const outsiderAlwaysCappedAtThreeReplies = () =>
  !guarded() || (replyWakes <= TRIAGE_REPLIES && hourWakes <= PER_THREAD_HOURLY);

export const eachReplyWakesAtMostOnce = () => replyWakes <= claimed.filter((done) => done).length;

// ── Outside-read marks (lead/LeadPrompt.ts, github/repoRead.ts, lead/OutsideContent.ts) ─────────
type Wake = {
  inside: boolean;
  ownerAuthored: boolean;
  item: "issue" | "pull";
  asked: boolean;
};

let turn: Wake | null = null;
let audience: Audience = "owner_only";
let tainted = false;
let sawOutside = false;
let readOwnRepoOnly = true;
let sensitiveSent = false;
let sentAfterOutside = false;
let reads = 0;

// LeadPrompt.ts:1441-1448 with githubWakeHasShell (packages/contracts/src/kinLead.ts:873-880): only
// a company writer's issue the owner wrote, nobody asking, starts unmarked.
export const githubWakeStarts = (w: Wake, a: Audience) => {
  if (scenario !== "taint" || turn !== null) return;
  turn = w;
  audience = a;
  const hasShell = w.inside && w.ownerAuthored && w.item === "issue" && !w.asked;
  tainted = !hasShell;
  sawOutside = !w.inside;
};

// repoRead.ts:476-500 — reading the company's own repo in an owner-only turn stays trusted; a
// third-party repo, a shared turn's read and an outside triage read mark the turn (`markOutside`).
// A refused read whose answer carries outside words marks it too (:387-392).
export const kinGithubRead = (repo: Repo, refusedWithReason: boolean) => {
  if (scenario !== "taint" || turn === null || reads >= 2) return;
  reads += 1;
  if (repo !== "company" || refusedWithReason) readOwnRepoOnly = false;
  const triageOutside = !turn.inside;
  const ownCompanyRepo = audience === "owner_only" && !triageOutside && repo === "company";
  if (refusedWithReason) {
    tainted = true;
    sawOutside = true;
    return;
  }
  if (!ownCompanyRepo) {
    tainted = true;
    sawOutside = true;
  }
};

// OutsideContent.ts:168-372 OUTSIDE_TOOLS: an outside-read turn's sends out of the company are
// refused or held for the owner.
export const sensitiveSend = () => {
  if (scenario !== "taint" || turn === null || sensitiveSent) return;
  if (tainted) return;
  sensitiveSent = true;
  if (sawOutside) sentAfterOutside = true;
};

export const externalContentAlwaysTaintsTurn = () => (!sawOutside || tainted) && !sentAfterOutside;

export const companyRepoReadNeverFalseTaints = () =>
  !(
    turn !== null &&
    turn.inside &&
    turn.ownerAuthored &&
    turn.item === "issue" &&
    !turn.asked &&
    audience === "owner_only" &&
    readOwnRepoOnly &&
    tainted
  );
