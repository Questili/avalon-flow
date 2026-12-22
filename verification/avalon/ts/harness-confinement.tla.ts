// Opening an agent's provider session checked with TLA-ts: `npx --package tla-ts@0.0.21 tla harness-confinement.tla.ts`.
// The registry's fence check and the provider's session plan are separate steps, so a thread that
// ends between them is explored. Paths are under apps/server/src/avalon/lead/.

// opencode1: OpenCode 1.x on its own private server. opencode1Shared: 1.x pointed at a shared
// server URL. opencode2: OpenCode 2.x, which has no MCP tools and so is never shaped. kiro stands
// for the ACP harnesses with a keep list of their own (kiro, fx).
type Driver =
  | "claudeAgent"
  | "codex"
  | "antigravity"
  | "kiro"
  | "opencode1"
  | "opencode1Shared"
  | "opencode2";
// sessionPolicy.ts:11 CompanyWork, with a live agent thread split by `SHARED_THREAD_PREFIX`.
type Work = "none" | "agent" | "agentShared" | "task" | "dream" | "ended";
type Seat = "unshaped" | "owner" | "confined" | "delegated" | "dream";
type Phase = "setup" | "ready" | "checked" | "open" | "refused";
type EnvKey =
  | "PATH"
  | "HOME"
  | "GITHUB_TOKEN"
  | "OPENAI_API_KEY"
  | "ANTHROPIC_API_KEY"
  | "AWS_SECRET_ACCESS_KEY"
  | "KIRO_API_KEY";
type Server = "t3" | "userServer";

const HOST_ENV: readonly EnvKey[] = [
  "PATH",
  "HOME",
  "GITHUB_TOKEN",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "AWS_SECRET_ACCESS_KEY",
  "KIRO_API_KEY",
];
// Not provider sign-in: no company seat may carry these. `ANTHROPIC_*` and `AWS_*` reach Claude by
// design, as its model's sign-in (claudeConfinement.ts:392-400, :418).
const SECRETS: readonly EnvKey[] = ["GITHUB_TOKEN", "OPENAI_API_KEY"];

// providers/infrastructure.ts:24-31.
const FENCE_HOOKED: readonly Driver[] = [
  "claudeAgent",
  "antigravity",
  "kiro",
  "opencode1",
  "opencode1Shared",
  "opencode2",
];
const isOpenCode = (d: Driver) => d === "opencode1" || d === "opencode1Shared" || d === "opencode2";

let phase: Phase = "setup";
let driver: Driver = "claudeAgent";
let fenceOn = false;
let askFirstOffered = false;
let work: Work = "none";
let ended = false;
let registryWork: Work = "none";
let seat: Seat = "unshaped";
let fenced = false;
let mode: "none" | "askFirst" | "auto" = "none";
let servers: Server[] = [];
let env: EnvKey[] = [];
let modeChanges = 0;

// Only Claude runs dreams (dreaming/DreamSession.ts:57, `isDreamDriver`).
export const setUp = (
  d: Driver,
  fence: boolean,
  offersAskFirst: boolean,
  w: Exclude<Work, "ended">,
) => {
  if (phase !== "setup") return;
  if (w === "dream" && d !== "claudeAgent") return;
  if (offersAskFirst && d !== "antigravity") return;
  driver = d;
  fenceOn = fence;
  askFirstOffered = offersAskFirst;
  work = w;
  phase = "ready";
};

// Avalon ends an agent thread, or stops vouching for work under it (turn/session.ts:266-315).
export const threadEnds = () => {
  if (work !== "agent" && work !== "agentShared" && work !== "task") return;
  if ((phase !== "ready" && phase !== "checked") || ended) return;
  ended = true;
  work = "ended";
};

const refuse = () => {
  phase = "refused";
};

// infrastructure.ts:59-125 fencedAdapterRegistry.openSession: with AVALON_AGENT_FENCE=on, a driver
// with no fence hook is refused before it spawns; Codex only for an owner's or delegated seat.
const registryAllows = (w: Work) => {
  if (!isOpenCode(driver) && FENCE_HOOKED.includes(driver)) return true;
  if (!isOpenCode(driver) && !fenceOn) return true;
  if (isOpenCode(driver) && w !== "none") return driver !== "opencode2";
  const blocked = driver === "codex" ? w === "task" || w === "agent" : w !== "none";
  return !blocked;
};

// The registry reads what the thread is (`policy.work`) once, before the provider's own plan reads
// it again.
export const registryCheck = () => {
  if (phase !== "ready") return;
  registryWork = work;
  if (!registryAllows(work)) return refuse();
  phase = "checked";
};

const seatFor = (w: Work): Seat =>
  w === "dream"
    ? "dream"
    : w === "task"
      ? "delegated"
      : w === "agent"
        ? "owner"
        : w === "agentShared"
          ? "confined"
          : "unshaped";

// providers/provider.ts:31-34, verbatim.
const seatVariable = (key: string) =>
  /^(?:PATH|HOME|USER|LOGNAME|SHELL|LANG|LANGUAGE|TZ|TERM|TMPDIR|LC_.*|SystemRoot|ComSpec|PATHEXT)$/i.test(
    key,
  );
// claudeConfinement.ts:360-414 sessionEnvironment, for the names modelled here.
const keptForClaude = (key: EnvKey) =>
  key === "PATH" || key === "HOME" || /^(?:ANTHROPIC_|AWS_)/.test(key);

const seatEnvironment = (s: Seat): EnvKey[] => {
  if (s === "unshaped") return [...HOST_ENV];
  if (driver === "claudeAgent") return HOST_ENV.filter(keptForClaude);
  // codex.ts shellEnvironment's include_only: the same keep list less Claude's sign-in
  // (`claudeModelVariable`); a confined seat has no execution environment at all.
  if (driver === "codex")
    return s === "confined"
      ? []
      : HOST_ENV.filter((key) => keptForClaude(key) && !/^(?:ANTHROPIC_|AWS_)/.test(key));
  // acp.ts `harnessVariable`: a harness's own sign-in beside the seat variables.
  if (driver === "kiro") return HOST_ENV.filter((key) => seatVariable(key) || /^KIRO_/.test(key));
  // acp.ts (Antigravity) and opencode.ts: seat variables only.
  return HOST_ENV.filter((key) => seatVariable(key));
};

// `AvalonSessions.plan` (turn/session.ts:445-454) fails an ended thread; then each provider applies
// the seat: Claude claude.ts:210-320, Codex codex.ts:84-226 (`onlyT3Server`), ACP acp.ts:44-55 and
// :533-566 (`companyServers`, ask-first), OpenCode opencode.ts:100-171 (no user servers, private
// server only).
export const shapeAndLaunch = () => {
  if (phase !== "checked") return;
  if (work === "ended") return refuse();
  const s = seatFor(work);
  if (s !== "unshaped" && driver === "opencode1Shared") return refuse();
  if (s !== "unshaped" && driver === "antigravity" && !askFirstOffered) return refuse();
  seat = s;
  servers = s === "unshaped" ? ["t3", "userServer"] : ["t3"];
  env = seatEnvironment(s);
  fenced = fenceOn && (s === "owner" || s === "delegated") && FENCE_HOOKED.includes(driver);
  mode = driver !== "antigravity" ? "none" : s === "unshaped" ? "auto" : "askFirst";
  phase = "open";
};

// acp.ts:121-130 — on a company seat every mode change, by mode or by option, asks first.
export const userChangesMode = (to: "askFirst" | "auto") => {
  if (phase !== "open" || driver !== "antigravity" || modeChanges >= 2) return;
  modeChanges += 1;
  mode = seat === "unshaped" ? to : "askFirst";
};

const company = () => seat !== "unshaped";

export const endedThreadNeverOpens = () =>
  !(phase === "open" && (work === "ended" || registryWork === "ended"));

export const unshapedOpenCode2xRefusedForCompanyWork = () =>
  !(
    phase === "open" &&
    (driver === "opencode2" || driver === "opencode1Shared") &&
    work !== "none"
  );

export const antigravityWithoutAskFirstRefused = () =>
  !(
    phase === "open" &&
    driver === "antigravity" &&
    company() &&
    (!askFirstOffered || mode !== "askFirst")
  );

export const fencedUnfencedDriverRefused = () =>
  !(phase === "open" && fenceOn && (seat === "owner" || seat === "delegated") && !fenced);

export const userMcpServersNeverMountedInCompanySeat = () =>
  !(phase === "open" && company() && servers.includes("userServer"));

export const secretEnvVarsNeverInheritedBySeat = () =>
  !(phase === "open" && company() && SECRETS.some((key) => env.includes(key)));

// One provider's sign-in never reaches another provider's seat.
const signInOf = (key: EnvKey): Driver | undefined =>
  /^(?:ANTHROPIC_|AWS_)/.test(key) ? "claudeAgent" : /^KIRO_/.test(key) ? "kiro" : undefined;
export const providerSignInStaysWithItsProvider = () =>
  !(
    phase === "open" &&
    company() &&
    env.some((key) => signInOf(key) !== undefined && signInOf(key) !== driver)
  );
