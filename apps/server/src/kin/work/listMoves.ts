import { KinChatError, KinRecordState } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const ListStateMove = Schema.Struct({
  from: KinRecordState,
  to: KinRecordState,
});
export type ListStateMove = typeof ListStateMove.Type;

export type MoveListDef = {
  readonly name: string;
  readonly states: ReadonlyArray<KinRecordState>;
  readonly defaultState: KinRecordState;
  readonly stateLabels: Readonly<Partial<Record<KinRecordState, string | undefined>>>;
  readonly moves?: ReadonlyArray<ListStateMove> | undefined;
};

const STATE_NAMES: Readonly<Record<KinRecordState, string>> = {
  open: "Open",
  doing: "Doing",
  waiting: "Waiting",
  done: "Done",
  dropped: "Dropped",
};

const isClosedState = (state: KinRecordState) => state === "done" || state === "dropped";

const invalid = (message: string) => new KinChatError({ reason: "invalid_state", message });

const labelOf = (stateLabels: MoveListDef["stateLabels"], state: KinRecordState) =>
  stateLabels[state] ?? STATE_NAMES[state];

const namedState = (stateLabels: MoveListDef["stateLabels"], state: KinRecordState) => {
  const label = labelOf(stateLabels, state);
  return label.toLowerCase() === state ? label : `${label} (${state})`;
};

/** Validates a custom list's optional allowed status moves. */
export const checkMoves = (
  def: Pick<MoveListDef, "states" | "defaultState" | "stateLabels" | "moves">,
): KinChatError | undefined => {
  if (def.moves === undefined) return undefined;
  if (def.moves.length === 0)
    return invalid("Allowed moves can't be empty; leave moves out to allow any status change.");
  const states = [...new Set(def.states)];
  const stateSet = new Set<string>(states);
  if (!stateSet.has(def.defaultState))
    return invalid(`Starting status ${def.defaultState} isn't one of this list's statuses.`);

  const seen = new Set<string>();
  const outgoing = new Map<KinRecordState, Array<KinRecordState>>();
  const incoming = new Map<KinRecordState, Array<KinRecordState>>();
  for (const state of states) {
    outgoing.set(state, []);
    incoming.set(state, []);
  }

  for (const move of def.moves) {
    if (!stateSet.has(move.from))
      return invalid(
        `Move from ${move.from} isn't one of this list's statuses (${states.join(", ")}).`,
      );
    if (!stateSet.has(move.to))
      return invalid(
        `Move to ${move.to} isn't one of this list's statuses (${states.join(", ")}).`,
      );
    if (move.from === move.to)
      return invalid(
        `A status move can't go from ${namedState(def.stateLabels, move.from)} to itself.`,
      );
    const pair = `${move.from}->${move.to}`;
    if (seen.has(pair))
      return invalid(
        `Duplicate status move: ${namedState(def.stateLabels, move.from)} → ${namedState(def.stateLabels, move.to)} is listed more than once.`,
      );
    seen.add(pair);
    outgoing.get(move.from)!.push(move.to);
    incoming.get(move.to)!.push(move.from);
  }

  // Every status must be reachable from defaultState so no status is inaccessible.
  const reachable = new Set<KinRecordState>([def.defaultState]);
  const queue: Array<KinRecordState> = [def.defaultState];
  for (let i = 0; i < queue.length; i++) {
    for (const next of outgoing.get(queue[i]!) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  const unreachable = states.filter((state) => !reachable.has(state));
  if (unreachable.length > 0)
    return invalid(
      `${unreachable.map((state) => namedState(def.stateLabels, state)).join(", ")} can't be reached from ${namedState(def.stateLabels, def.defaultState)}. Add a move into it or remove that status.`,
    );

  // Every non-closed status must reach a closed status when the list has one, else have a move out.
  const closed = states.filter(isClosedState);
  if (closed.length > 0) {
    const canClose = new Set<KinRecordState>(closed);
    const revQueue: Array<KinRecordState> = [...closed];
    for (let i = 0; i < revQueue.length; i++) {
      for (const prev of incoming.get(revQueue[i]!) ?? []) {
        if (!canClose.has(prev)) {
          canClose.add(prev);
          revQueue.push(prev);
        }
      }
    }
    const stuck = states.filter((state) => !isClosedState(state) && !canClose.has(state));
    if (stuck.length > 0)
      return invalid(
        `Entries in ${stuck.map((state) => namedState(def.stateLabels, state)).join(", ")} would be stuck with no way to finish or drop. Add a move out toward a closed status.`,
      );
  } else {
    const stuck = states.filter((state) => (outgoing.get(state)?.length ?? 0) === 0);
    if (stuck.length > 0)
      return invalid(
        `Entries in ${stuck.map((state) => namedState(def.stateLabels, state)).join(", ")} would be stuck with no next status. Add a move out.`,
      );
  }

  return undefined;
};

export const allowedNextStates = (
  def: Pick<MoveListDef, "states" | "moves">,
  from: KinRecordState,
): ReadonlyArray<KinRecordState> =>
  def.moves === undefined
    ? def.states.filter((state) => state !== from)
    : def.moves.filter((move) => move.from === from).map((move) => move.to);

const moveAllowed = (
  def: Pick<MoveListDef, "moves">,
  from: KinRecordState,
  to: KinRecordState,
): boolean =>
  def.moves === undefined ||
  from === to ||
  def.moves.some((move) => move.from === from && move.to === to);

export const checkInitialState = (
  def: Pick<MoveListDef, "name" | "defaultState" | "stateLabels" | "moves">,
  state: KinRecordState,
): KinChatError | undefined =>
  def.moves === undefined || state === def.defaultState
    ? undefined
    : invalid(
        `New ${def.name} entries start as ${namedState(def.stateLabels, def.defaultState)}, not ${namedState(def.stateLabels, state)}.`,
      );

export const checkStateMove = (
  def: Pick<MoveListDef, "states" | "stateLabels" | "moves">,
  key: string,
  from: KinRecordState,
  to: KinRecordState,
): KinChatError | undefined => {
  if (moveAllowed(def, from, to)) return undefined;
  const next = allowedNextStates(def, from);
  const shownFrom = namedState(def.stateLabels, from);
  const shownTo = namedState(def.stateLabels, to);
  return invalid(
    next.length === 0
      ? `${key} can't move from ${shownFrom} to ${shownTo}; ${shownFrom} has no next status.`
      : `${key} can't move from ${shownFrom} to ${shownTo}. From ${shownFrom}, it can move to ${next.map((state) => namedState(def.stateLabels, state)).join(", ")}.`,
  );
};

/** Plain-language lines for the owner's proposal card, using the list's own status labels. */
export const moveLines = (
  def: Pick<MoveListDef, "states" | "defaultState" | "stateLabels" | "moves">,
): ReadonlyArray<string> => {
  if (def.moves === undefined || def.moves.length === 0) return [];
  const states = [...new Set(def.states)];
  const byFrom = new Map<KinRecordState, Array<KinRecordState>>();
  for (const move of def.moves) {
    const targets = byFrom.get(move.from);
    if (targets === undefined) byFrom.set(move.from, [move.to]);
    else targets.push(move.to);
  }
  const start = labelOf(def.stateLabels, def.defaultState);
  return [
    `Only these status moves are allowed (starts as ${start}):`,
    ...states.flatMap((from) => {
      const targets = byFrom.get(from);
      return targets === undefined || targets.length === 0
        ? []
        : [
            `${labelOf(def.stateLabels, from)} → ${targets.map((to) => labelOf(def.stateLabels, to)).join(", ")}`,
          ];
    }),
  ];
};

export const shownMoves = (
  moves: ReadonlyArray<ListStateMove> | undefined,
): ReadonlyArray<string> | undefined =>
  moves === undefined ? undefined : moves.map((move) => `${move.from} -> ${move.to}`);
