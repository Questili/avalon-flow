/**
 * The Team room's rules, as plain code over a discussion's stored state: who speaks next,
 * widening once, one objection, and how every discussion ends. No model decides any of it.
 * A discussion ends when its agents end it, or when a person stops it (`KinTeam`).
 * `verification/kin/discussion` model-checks the same rules.
 */

/** About 33,000 units per warm owner-seat turn, for 16 of them. */
export const TEAM_UNITS_CAP = 16 * 33_000;
/** The share of the agents' daily budget Team-room turns may spend. */
export const TEAM_DAILY_SHARE = 0.3;

/** Kin no longer schedules a `chair` turn; a stored discussion may still hold one, and it runs once. */
export type TurnKind = "named" | "decider" | "pitch_in" | "chair" | "object" | "closing";
export interface Turn {
  readonly agentId: string;
  readonly kind: TurnKind;
}
export type DiscussionState = "open" | "closing" | "decided" | "parked" | "escalated";

export interface Discussion {
  readonly state: DiscussionState;
  /** Ended for good: nobody is woken again and the owner is told. */
  readonly final: boolean;
  readonly decider: string;
  /** The Chief of staff, who chairs; the decider stands in when there is none. */
  readonly chair: string;
  readonly openedBy: string;
  readonly messages: number;
  readonly units: number;
  readonly widened: boolean;
  readonly objectionUsed: boolean;
  readonly pending: ReadonlyArray<Turn>;
  readonly turn: Turn | null;
  /** Who wrote each message, oldest first. */
  readonly speakers: ReadonlyArray<string>;
  readonly chaired: boolean;
}

export type Ending = "decide" | "park" | "bring";
export interface Said {
  readonly agentId: string;
  readonly intent: "answer" | "evidence" | "objection" | "decision" | "question";
  /** Agents the message names, resolved to ids. */
  readonly to: ReadonlyArray<string>;
  readonly widen: boolean;
  readonly end: Ending | null;
  /** Agents whose stakes the message touches, strongest first. */
  readonly stakes: ReadonlyArray<string>;
}

/** A new discussion: its opener holds the first turn and says the opening message. */
export const opened = (input: {
  readonly openedBy: string;
  readonly decider: string;
  readonly chair: string;
}): Discussion => ({
  state: "open",
  final: false,
  decider: input.decider,
  chair: input.chair,
  openedBy: input.openedBy,
  messages: 0,
  units: 0,
  widened: false,
  objectionUsed: false,
  pending: [],
  turn: { agentId: input.openedBy, kind: "named" },
  speakers: [],
  chaired: false,
});

/**
 * A person's message named the agents: the first-named holds the first turn, in the opener's seat,
 * and every other one named is asked after it. Nobody has said anything yet.
 */
export const askedByPerson = (input: {
  readonly first: string;
  readonly asked: ReadonlyArray<string>;
  readonly decider: string;
  readonly chair: string;
}): Discussion => ({
  ...opened({ openedBy: input.first, decider: input.decider, chair: input.chair }),
  pending: [...new Set(input.asked)]
    .filter((agentId) => agentId !== input.first)
    .map((agentId) => ({ agentId, kind: "named" })),
});

/** Whether another discussion may open: only spending past its budget share stops an agent's. */
export const openRefusal = (
  input: { readonly byOwner: boolean; readonly overShare: boolean },
  limited = true,
) =>
  !input.byOwner && limited && input.overShare
    ? "Team-room talk has used its share of today's budget; only discussions the owner asks for open until tomorrow."
    : null;

/** Why this message can't be said now, in words for the agent, or null when it can. */
export const sayRefusal = (d: Discussion, said: Said): string | null => {
  if (d.final) return "This discussion has ended.";
  if (d.turn?.agentId !== said.agentId)
    return "It isn't your turn in this discussion. Avalon Flow wakes you when it is.";
  const kind = d.turn.kind;
  if (kind === "closing" && said.end === null)
    return "This is the closing turn: decide, park it or bring it to the owner.";
  if (kind === "object" && (said.intent !== "objection" || said.end !== null))
    return "The decision stands unless you object: object once with intent objection and no end, or pass by ending without team_say.";
  if (said.widen && (d.widened || (said.agentId !== d.decider && said.agentId !== d.chair)))
    return d.widened
      ? "The question was widened once already. A new question needs its own discussion."
      : "Only the agent whose call it is, or the Chief of staff, restates the question. Argue for it instead.";
  if (said.end === "decide" && said.agentId !== d.decider && said.agentId !== d.chair)
    return "Only the agent whose call it is, or the Chief of staff, decides. Say what you'd decide instead.";
  if (said.end === "park" && said.agentId !== d.chair && kind !== "closing")
    return "Only the Chief of staff parks a discussion.";
  if (said.end === "bring" && said.agentId !== d.decider && said.agentId !== d.chair)
    return "Only the agent whose call it is, or the Chief of staff, brings a disagreement to the owner. Say what you'd bring instead.";
  return null;
};

const closing = (d: Discussion): Discussion => ({
  ...d,
  state: "closing",
  pending: [],
  turn: { agentId: d.chair, kind: "closing" },
});

const finished = (d: Discussion, state: DiscussionState): Discussion => ({
  ...d,
  state,
  final: true,
  pending: [],
  turn: null,
});

/** Who answers a message that names nobody: the decider, else whoever the decider answered. */
const answerer = (d: Discussion, speaker: string) => {
  if (speaker !== d.decider) return d.decider;
  const other = d.speakers.findLast((agentId) => agentId !== speaker);
  return other ?? (d.chair !== speaker ? d.chair : null);
};

/** The next turns after a message, the first of them now. */
const nextTurns = (d: Discussion, said: Said): Discussion => {
  const named = [...new Set(said.to)].filter((agentId) => agentId !== said.agentId);
  const asked = named.length > 0 ? named : [answerer(d, said.agentId)].filter((id) => id !== null);
  const base: Array<Turn> = asked.map((agentId) => ({
    agentId,
    kind: named.length === 0 && agentId === d.decider ? "decider" : "named",
  }));
  const recent = new Set(d.speakers.slice(-2));
  const pitch = said.stakes.find(
    (agentId) =>
      agentId !== said.agentId &&
      agentId !== d.chair &&
      !base.some((turn) => turn.agentId === agentId) &&
      !recent.has(agentId),
  );
  // The uninvited agent speaks right after the message it reacts to; turns still owed from
  // earlier messages follow. A stale pitch-in or chair check is not carried.
  const turns: Array<Turn> = [];
  for (const turn of [
    ...(pitch === undefined ? [] : [{ agentId: pitch, kind: "pitch_in" as const }]),
    ...base,
    ...d.pending.filter((turn) => turn.kind === "named" || turn.kind === "decider"),
  ])
    if (turn.agentId !== said.agentId && !turns.some((held) => held.agentId === turn.agentId))
      turns.push(turn);
  const [turn, ...pending] = turns;
  const next = { ...d, pending };
  return turn === undefined ? closing(next) : { ...next, turn };
};

/** The discussion after a message `sayRefusal` let through. */
export const afterSay = (d: Discussion, said: Said, limited = true): Discussion => {
  const wasClosing = d.turn?.kind === "closing";
  const base: Discussion = {
    ...d,
    messages: d.messages + 1,
    speakers: [...d.speakers, said.agentId],
    widened: d.widened || said.widen,
  };
  if (said.end === "park") return finished(base, "parked");
  if (said.end === "bring") return finished(base, "escalated");
  if (said.end === "decide") {
    // The one objection: offered to someone the matter touches who isn't the decider.
    const objector =
      wasClosing || d.objectionUsed
        ? undefined
        : [...said.stakes, ...base.speakers.toReversed()].find(
            (agentId) => agentId !== said.agentId && agentId !== d.chair,
          );
    if (objector === undefined) return finished(base, "decided");
    return { ...base, state: "decided", pending: [], turn: { agentId: objector, kind: "object" } };
  }
  if (d.turn?.kind === "object")
    return nextTurns(
      { ...base, state: "open", objectionUsed: true },
      { ...said, to: said.to.length > 0 ? said.to : [d.decider] },
    );
  if (limited && base.units >= TEAM_UNITS_CAP) return closing(base);
  return nextTurns(base, said);
};

/**
 * A turn ended without a message: a pass. The next waiting turn runs; with none, the Chief of
 * staff closes it. A pass on the closing turn parks it, and a pass on the objection leaves the
 * decision standing.
 */
export const afterPass = (d: Discussion, agentId: string): Discussion => {
  if (d.final || d.turn?.agentId !== agentId) return d;
  if (d.turn.kind === "closing") return finished(d, "parked");
  if (d.turn.kind === "object") return finished(d, "decided");
  const [turn, ...pending] = d.pending;
  return turn === undefined ? closing(d) : { ...d, turn, pending };
};

/** Units a turn of this discussion spent: past the cap, only the closing turn is left. */
export const afterUnits = (d: Discussion, units: number, limited = true): Discussion => {
  const next = { ...d, units: d.units + units };
  return limited && !d.final && d.state === "open" && next.units >= TEAM_UNITS_CAP
    ? closing(next)
    : next;
};

/** A person stopped it: it ends where it stands, parked. */
export const afterStop = (d: Discussion): Discussion => (d.final ? d : finished(d, "parked"));
