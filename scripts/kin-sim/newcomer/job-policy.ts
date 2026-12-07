import { isAction, type Input } from "./protocol.ts";
import { taskRanges, type TaskEvent } from "./tasks.ts";
import type { Temperament } from "./temperament.ts";

export function budget(rules: Temperament, start: string, now: number, used: number) {
  const time = rules.jobClock ? Math.max(0, Date.parse(start) + rules.jobClock * 1000 - now) : null;
  const actions = rules.jobActions ? Math.max(0, rules.jobActions - used) : null;
  return {
    expired: time === 0 || actions === 0,
    text: `Remaining: ${time === null ? "unlimited" : Math.ceil(time / 1000) + "s"} · ${actions ?? "unlimited"} actions.`,
  };
}

export const sameAction = (a: Input, b: Input) =>
  a.command === b.command &&
  a.args.length === b.args.length &&
  a.args.every((arg, i) => arg === b.args[i]);

export function jobPolicy(rules: Temperament, now: () => number) {
  let beginAt: string | undefined;
  let attempt: string | undefined;
  let used = 0;
  let announced: { seq: number; input: Input } | undefined;
  const delivered = new Set<number>();
  return {
    next(events: readonly TaskEvent[], input: Input) {
      const range = taskRanges(events).at(-1);
      const current = range && !range.end ? range.begin : undefined;
      const key = current
        ? JSON.stringify([current.id, current.attempt ?? 1, current.time])
        : undefined;
      if (key !== attempt) {
        attempt = key;
        beginAt = current?.time;
        used = 0;
      }
      const index = events.findIndex(
        (event, index) => event.kind === "interrupt" && !delivered.has(index),
      );
      const pending = index < 0 ? undefined : events[index];
      if (pending) delivered.add(index);
      const remaining = beginAt ? budget(rules, beginAt, now(), used) : null;
      const refused = Boolean(
        remaining?.expired && input.command !== "give-up" && input.command !== "done",
      );
      if (!refused && isAction(input.command) && beginAt) used++;
      const choice =
        announced && !refused
          ? {
              afterSeq: announced.seq,
              choice:
                input.command === "wait"
                  ? ("wait" as const)
                  : sameAction(announced.input, input)
                    ? ("repeat" as const)
                    : ("something else" as const),
            }
          : undefined;
      if (!refused) announced = undefined;
      return {
        ...(pending?.kind === "interrupt" ? { interruption: pending.text } : {}),
        ...(choice ? { waitChoice: choice } : {}),
        refused,
      };
    },
    announce(seq: number, input: Input) {
      announced = { seq, input };
    },
    remaining() {
      return beginAt
        ? budget(rules, beginAt, now(), used).text
        : "Remaining: unlimited · unlimited actions.";
    },
  };
}
