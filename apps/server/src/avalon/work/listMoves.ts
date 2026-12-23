import { AVALON_RECORD_STATE_WORDS, AvalonChatError, AvalonRecordState } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

export const ListStateMove = Schema.Struct({
  from: AvalonRecordState,
  to: AvalonRecordState,
});
export type ListStateMove = typeof ListStateMove.Type;

export type MoveListDef = {
  readonly name: string;
  readonly states: ReadonlyArray<AvalonRecordState>;
  readonly defaultState: AvalonRecordState;
  readonly stateLabels: Readonly<Partial<Record<AvalonRecordState, string | undefined>>>;
  readonly moves?: ReadonlyArray<ListStateMove> | undefined;
};

const isClosedState = (state: AvalonRecordState) => state === "done" || state === "dropped";

const invalid = (message: string) => new AvalonChatError({ reason: "invalid_state", message });

const labelOf = (stateLabels: MoveListDef["stateLabels"], state: AvalonRecordState) =>
  stateLabels[state] ?? AVALON_RECORD_STATE_WORDS[state];

const namedState = (stateLabels: MoveListDef["stateLabels"], state: AvalonRecordState) => {
  const label = labelOf(stateLabels, state);
  return label.toLowerCase() === state ? label : `${label} (${state})`;
};

/** Validates a custom list's optional allowed status moves. */
export const checkMoves = (
  def: Pick<MoveListDef, "states" | "defaultState" | "stateLabels" | "moves">,
): AvalonChatError | undefined => {
  if (def.moves === undefined) return undefined;
  if (def.moves.length === 0)
    return invalid("Allowed moves can't be empty; leave moves out to allow any status change.");
  const states = [...new Set(def.states)];
  const stateSet = new Set<string>(states);
  if (!stateSet.has(def.defaultState))
    return invalid(`Starting status ${def.defaultState} isn't one of this list's statuses.`);

  const seen = new Set<string>();
  const outgoing = new Map<AvalonRecordState, Array<AvalonRecordState>>();
  const incoming = new Map<AvalonRecordState, Array<AvalonRecordState>>();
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

  const bfs = (
    starts: ReadonlyArray<AvalonRecordState>,
    edges: ReadonlyMap<AvalonRecordState, ReadonlyArray<AvalonRecordState>>,
  ): ReadonlySet<AvalonRecordState> => {
    const visited = new Set<AvalonRecordState>(starts);
    const queue: Array<AvalonRecordState> = [...starts];
    for (let i = 0; i < queue.length; i++) {
      for (const next of edges.get(queue[i]!) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    return visited;
  };

  // Every status must be reachable from defaultState so no status is inaccessible.
  const reachable = bfs([def.defaultState], outgoing);
  const unreachable = states.filter((state) => !reachable.has(state));
  if (unreachable.length > 0)
    return invalid(
      `${unreachable.map((state) => namedState(def.stateLabels, state)).join(", ")} can't be reached from ${namedState(def.stateLabels, def.defaultState)}. Add a move into it or remove that status.`,
    );

  // Every non-closed status must reach a closed status when the list has one, else have a move out.
  const closed = states.filter(isClosedState);
  if (closed.length > 0) {
    const canClose = bfs(closed, incoming);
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
  from: AvalonRecordState,
): ReadonlyArray<AvalonRecordState> =>
  def.moves === undefined
    ? def.states.filter((state) => state !== from)
    : def.moves.filter((move) => move.from === from).map((move) => move.to);

export const checkInitialState = (
  def: Pick<MoveListDef, "name" | "defaultState" | "stateLabels" | "moves">,
  state: AvalonRecordState,
): AvalonChatError | undefined =>
  def.moves === undefined || state === def.defaultState
    ? undefined
    : invalid(
        `New ${def.name} entries start as ${namedState(def.stateLabels, def.defaultState)}, not ${namedState(def.stateLabels, state)}.`,
      );

export const checkStateMove = (
  def: Pick<MoveListDef, "states" | "stateLabels" | "moves">,
  key: string,
  from: AvalonRecordState,
  to: AvalonRecordState,
): AvalonChatError | undefined => {
  if (
    def.moves === undefined ||
    from === to ||
    def.moves.some((move) => move.from === from && move.to === to)
  )
    return undefined;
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
  const start = labelOf(def.stateLabels, def.defaultState);
  return [
    `Only these status moves are allowed (starts as ${start}):`,
    ...states.flatMap((from) => {
      const targets = allowedNextStates(def, from);
      return targets.length === 0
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
