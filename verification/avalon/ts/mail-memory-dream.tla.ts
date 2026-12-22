// Mail intake, the nightly dream and memory checked with TLA-ts: `npx --package tla-ts@0.0.21 tla mail-memory-dream.tla.ts`.
// Four independent scenarios, chosen at the start so their states add instead of multiplying.
// Paths are under apps/server/src/avalon/.

type Scenario = "mail" | "dream" | "supersede" | "scopes";
type Conn = "gmail" | "m365" | "imap";
type Read = "idle" | "fresh" | "seen" | "unreadable" | "parkedDue";
type Row = "none" | "parked" | "look" | "settled";
type Person = "alice" | "bob";
type Turn = "owner" | "alicePrivate" | "bobPrivate" | "group";
type Item = "team" | "unshared" | "aliceOnly" | "bobOnly" | "replaced";
type Writer = "t1" | "t2";

const CONNS: readonly Conn[] = ["gmail", "m365", "imap"];
const deliveredTo = (c: Conn) => c === "gmail" || alsoIn[c];
const TURNS: readonly Turn[] = ["owner", "alicePrivate", "bobPrivate", "group"];
const ITEMS: readonly Item[] = ["team", "unshared", "aliceOnly", "bobOnly", "replaced"];

// oxlint-disable-next-line no-unassigned-vars -- TLA-ts starts an unassigned `let` at every value.
let scenario!: Scenario;

// ── Mail intake (arrivals/ArrivalFeed.ts, arrivals/ArrivalStore.ts) ──────────────────────────
// One message, with a Message-ID, in a mailbox connected through Gmail and maybe M365 or IMAP too. Each
// provider's feed names it after the cursor until a read commits past it.
let alsoIn = { m365: false, imap: false };
let connected = false;
let named: Record<Conn, boolean> = { gmail: true, m365: true, imap: true };
let read: Record<Conn, Read> = { gmail: "idle", m365: "idle", imap: "idle" };
let rows: Record<Conn, Row> = { gmail: "none", m365: "none", imap: "none" };
let keyed: Record<Conn, boolean> = { gmail: false, m365: false, imap: false };
let wakes = 0;
let renamed = false;
let failedReads = 0;

export const connectMailbox = (m365: boolean, imap: boolean) => {
  if (scenario !== "mail" || connected) return;
  alsoIn = { m365, imap };
  connected = true;
};

// ArrivalFeed.ts:189-218 — the page, the `known` filter and the mail reads all run before the
// transaction. A read can't parse the mail (`unreadable`) at most once in a run.
export const fetch = (c: Conn, unreadable: boolean) => {
  if (scenario !== "mail" || !connected || read[c] !== "idle") return;
  if (rows[c] === "parked") {
    read = { ...read, [c]: "parkedDue" };
    return;
  }
  if (!deliveredTo(c) || !named[c]) return;
  if (unreadable && failedReads >= 1) return;
  if (unreadable) failedReads += 1;
  read = { ...read, [c]: unreadable ? "unreadable" : rows[c] === "none" ? "fresh" : "seen" };
};

// A crash or failed transaction between the reads and the commit: nothing written, cursor stays.
export const crashBeforeCommit = (c: Conn) => {
  if (scenario !== "mail" || read[c] === "idle") return;
  read = { ...read, [c]: "idle" };
};

// ArrivalFeed.ts:219-369 in one transaction: park (ArrivalStore.ts:166-179), or
// `recordedElsewhere` by mail key (:146, ArrivalStore.ts:258-270) then `claim` (:211-252, ON
// CONFLICT DO NOTHING), the look's wake with it, and the cursor (`changesSeen`, :368).
export const commit = (c: Conn) => {
  if (scenario !== "mail" || read[c] === "idle") return;
  const r = read[c];
  read = { ...read, [c]: "idle" };
  if (r === "unreadable") {
    if (rows[c] === "none") rows = { ...rows, [c]: "parked" };
    named = { ...named, [c]: false };
    return;
  }
  if (r !== "seen") {
    const elsewhere = CONNS.some((o) => o !== c && keyed[o]);
    const made = r === "parkedDue" ? rows[c] === "parked" : rows[c] === "none";
    if (made) {
      rows = { ...rows, [c]: elsewhere ? "settled" : "look" };
      keyed = { ...keyed, [c]: !elsewhere };
      if (!elsewhere) wakes += 1;
    }
  }
  if (r !== "parkedDue") named = { ...named, [c]: false };
};

// A vendor names the message again after the cursor moved (re-labelled, moved back).
export const vendorNamesAgain = (c: Conn) => {
  if (scenario !== "mail" || !connected || renamed || named[c] || !deliveredTo(c)) return;
  renamed = true;
  named = { ...named, [c]: true };
};

export const duplicateMailNeverCreatesDuplicateArrival = () =>
  wakes <= 1 &&
  CONNS.filter((c) => rows[c] === "look").length <= 1 &&
  CONNS.filter((c) => keyed[c]).length <= 1 &&
  CONNS.every((c) => deliveredTo(c) || rows[c] === "none");

// ── The nightly dream (dreaming/DreamRunner.ts) ──────────────────────────────────────────────
// DreamRunner.ts:126, as shipped: a night that read its material and landed nothing counts it.
const EMPTY_DREAM_CONSUMES_MATERIAL = true;
type Outcome =
  | "nothingNew"
  | "emptyClean"
  | "emptyLeftOut"
  | "landed"
  | "landedLeftOut"
  | "failed"
  | "cancelled";

let arrived = 0;
let consumedThrough = 0;
let running = false;
let claimFrom = 0;
let claimUntil = 0;
let shortfalls = 0;
let modelRead = 0;
let unreadConsumed = false;

/** @fair */
export const materialArrives = () => {
  if (scenario !== "dream" || arrived >= 2) return;
  arrived += 1;
};

// DreamRunner.ts:200-258 claim: from the last succeeded night's `material_until` up to now.
/** @fair */
export const claimNight = () => {
  if (scenario !== "dream" || running) return;
  running = true;
  claimFrom = consumedThrough;
  claimUntil = arrived;
};

const settleSucceeded = (consume: boolean, modelReadIt: boolean) => {
  if (consume && claimUntil > claimFrom && !modelReadIt) unreadConsumed = true;
  if (consume && modelReadIt) modelRead = claimUntil;
  consumedThrough = consume ? claimUntil : claimFrom;
  running = false;
};

// DreamRunner.ts:600-620 (nothing new, no model runs), :741-749 (the model changed nothing),
// :754-797 (landed: settled in the landing transaction with the claim's `material_until`), and
// :303-317 settle, where an empty success keeps its material only when the constant is off or
// something was left out.
const finishSucceeded = (outcome: Outcome) => {
  if (outcome === "nothingNew") {
    if (claimUntil > claimFrom) return;
    settleSucceeded(EMPTY_DREAM_CONSUMES_MATERIAL, false);
    return;
  }
  if (claimUntil === claimFrom) return;
  if (outcome === "landed" || outcome === "landedLeftOut") {
    settleSucceeded(true, true);
    return;
  }
  settleSucceeded(EMPTY_DREAM_CONSUMES_MATERIAL && outcome === "emptyClean", true);
};

/** @fair */
export const nightSucceeds = (outcome: "nothingNew" | "emptyClean" | "landed") => {
  if (scenario !== "dream" || !running) return;
  finishSucceeded(outcome);
};

// Outcomes a night may hit (left-out items, a failed model, a cancel), twice a run: not fair.
export const nightFallsShort = (
  outcome: "emptyLeftOut" | "landedLeftOut" | "failed" | "cancelled",
) => {
  if (scenario !== "dream" || !running || shortfalls >= 2) return;
  shortfalls += 1;
  if (outcome === "failed" || outcome === "cancelled") {
    running = false;
    return;
  }
  finishSucceeded(outcome);
};

export const emptyDreamNeverConsumesMaterial = () => !unreadConsumed;

const materialPending = () => scenario === "dream" && arrived > consumedThrough;
const materialProcessed = () => consumedThrough >= arrived && modelRead >= arrived;

/** @leadsTo materialProcessed */
export const pendingDreamMaterialEventuallyProcessed = () =>
  materialPending() && !materialProcessed();

// ── Memory: supersession across turns (memory/MemoryWriter.ts) ────────────────────────────────
// One open fact F1. Turn t1 revises it; turn t2 supersedes it with F2. Each stages against what
// it read and flushes at its end, checking every file's version against what it recorded.
type Stage = "idle" | "read" | "staged" | "flushed" | "dropped";
let f1: { status: "open" | "superseded"; version: number } = { status: "open", version: 0 };
let f2Written = false;
let stage: Record<Writer, Stage> = { t1: "idle", t2: "idle" };
let sawVersion: Record<Writer, number> = { t1: 0, t2: 0 };
let sawStatus: Record<Writer, "open" | "superseded"> = { t1: "open", t2: "open" };
let everSuperseded = false;

export const turnReads = (w: Writer) => {
  if (scenario !== "supersede" || stage[w] !== "idle") return;
  stage = { ...stage, [w]: "read" };
  sawVersion = { ...sawVersion, [w]: f1.version };
  sawStatus = { ...sawStatus, [w]: f1.status };
};

// MemoryWriter.ts:763-787 — a supersession needs the old item open (as the turn read it), of the
// same kind and `private_to`, no newer, and a source at least as trusted.
export const turnStages = (w: Writer, privateToChanges: boolean) => {
  if (scenario !== "supersede" || stage[w] !== "read") return;
  if (w === "t2" && (sawStatus.t2 !== "open" || privateToChanges)) {
    stage = { ...stage, [w]: "dropped" };
    return;
  }
  if (w === "t1" && privateToChanges) return;
  stage = { ...stage, [w]: "staged" };
};

// MemoryWriter.ts:1019-1048 at the turn's end: a change whose recorded versions moved is dropped;
// the rest are written with `expectedSha256` (:585-625), all in one transaction.
export const turnFlushes = (w: Writer) => {
  if (scenario !== "supersede" || stage[w] !== "staged") return;
  if (f1.version !== sawVersion[w]) {
    stage = { ...stage, [w]: "dropped" };
    return;
  }
  if (w === "t1") f1 = { status: sawStatus.t1, version: f1.version + 1 };
  else {
    f1 = { status: "superseded", version: f1.version + 1 };
    f2Written = true;
    everSuperseded = true;
  }
  stage = { ...stage, [w]: "flushed" };
};

export const supersededFactNeverResurrects = () =>
  (!everSuperseded || (f1.status === "superseded" && f2Written)) && (!f2Written || everSuperseded);

// ── Memory: who reads what (memory/Memory.ts, memory/sensitivity.ts) ──────────────────────────
let teamMemory = false;
let teamMemoryChosen = false;
let seen: Record<Turn, Record<Item, boolean>> = {
  owner: { team: false, unshared: false, aliceOnly: false, bobOnly: false, replaced: false },
  alicePrivate: { team: false, unshared: false, aliceOnly: false, bobOnly: false, replaced: false },
  bobPrivate: { team: false, unshared: false, aliceOnly: false, bobOnly: false, replaced: false },
  group: { team: false, unshared: false, aliceOnly: false, bobOnly: false, replaced: false },
};

const readerOf = (turn: Turn): Person | null =>
  turn === "alicePrivate" ? "alice" : turn === "bobPrivate" ? "bob" : null;
const privateTo = (item: Item): Person | undefined =>
  item === "aliceOnly" ? "alice" : item === "bobOnly" ? "bob" : undefined;
// `replaced` was team-known before a newer item superseded it.
const teamCanKnow = (item: Item) => item === "team" || item === "replaced";
const superseded = (item: Item) => item === "replaced";

// Memory.ts:946 parseItems drops another person's private items; sensitivity.ts:215-221 reaches.
const visible = (turn: Turn, item: Item) => {
  const owner = privateTo(item);
  if (owner !== undefined && owner !== readerOf(turn)) return false;
  if (turn === "owner") return true;
  return (owner !== undefined || (teamMemory && teamCanKnow(item))) && !superseded(item);
};

// The owner's switch (sensitivity.ts:170-197), chosen once before any turn loads.
export const chooseTeamMemory = (on: boolean) => {
  if (scenario !== "scopes" || teamMemoryChosen) return;
  teamMemory = on;
  teamMemoryChosen = true;
};

export const turnLoadsMemory = (turn: Turn) => {
  if (
    scenario !== "scopes" ||
    !teamMemoryChosen ||
    ITEMS.every((item) => seen[turn][item] === visible(turn, item))
  )
    return;
  seen = {
    ...seen,
    [turn]: {
      team: visible(turn, "team"),
      unshared: visible(turn, "unshared"),
      aliceOnly: visible(turn, "aliceOnly"),
      bobOnly: visible(turn, "bobOnly"),
      replaced: visible(turn, "replaced"),
    },
  };
};

export const memoryScopeIsolationHolds = () =>
  TURNS.every(
    (turn) =>
      !(seen[turn].aliceOnly && readerOf(turn) !== "alice") &&
      !(seen[turn].bobOnly && readerOf(turn) !== "bob") &&
      (turn === "owner" ||
        (!seen[turn].unshared && !seen[turn].replaced && (teamMemory || !seen[turn].team))),
  );
