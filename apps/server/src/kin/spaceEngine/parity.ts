// parity.ts: the in-memory reader against the database's own answers, for an owner and every role, on states the explorer reached.
import type { State, Who } from "./engine.ts";
import type { C } from "./lang.ts";
import { openRehearsal } from "./store/rehearsal.ts";

export type Parity = {
  readonly states: number;
  readonly answers: number;
  readonly differ?: string;
  readonly cut: boolean;
};

export function parity(
  c: C,
  states: ReadonlyArray<State>,
  options: {
    readonly late?: () => boolean;
    /** Rewrites the database's questions, to show that a wrong one is noticed. */
    readonly twist?: (text: string) => string;
  } = {},
): Parity {
  const { late, ...rest } = options;
  const roles = Object.keys(c.roles);
  const people: Who[] = [
    { id: "owner", owner: true, roles: [] },
    ...roles.map((role) => ({ id: "ana", owner: false, roles: [role] })),
    ...(roles.length > 1 ? [{ id: "ana", owner: false, roles }] : []),
  ];
  const tables = openRehearsal(c, rest);
  let answers = 0;
  let done = 0;
  try {
    for (const state of states) {
      if (late?.()) return { states: done, answers, cut: true };
      const compared = tables.differs(state, people);
      answers += compared.answers;
      done++;
      if (compared.differ) return { states: done, answers, cut: false, differ: compared.differ };
    }
    return { states: done, answers, cut: false };
  } finally {
    tables.close();
  }
}
