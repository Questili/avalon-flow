// What no link may do, whoever wrote it. Two things are held to it: the definition, for every company
// there can be, and the engine, in the situations the checker reaches.
import {
  checksOf,
  decide,
  kindOfId,
  view,
  type Check,
  type Cmd,
  type State,
  type Who,
} from "../engine.ts";
import { allReads, directReads, isLink } from "../sight.ts";
import { takenBy, whoSet, type C, type CKind, type Node, type Read, type Rule } from "../lang.ts";
import { doorKey, throughDoor, type Door } from "./doors.ts";
import { outsideId } from "./ids.ts";

export type Slip = { readonly at: string; readonly why: string };

/** The one asking through a door of this company, in a world where theirs is the first of its kind. */
export const holderOf = (door: Door): Who => ({
  id: outsideId(door.adds ? undefined : `${door.kind}:1`),
  owner: false,
  roles: [doorKey(door.space, door.name)],
});

/** What an act of theirs leaves different on the record, as the names a rule may read. */
const changedBy = (k: CKind, move: string) => {
  const names = [
    ...takenBy(k, move),
    ...(k.d.moves?.[move]?.clears ?? []),
    ...(k.sets[move] ?? []).map((one) => one.name),
  ];
  return new Set([...names, ...whoSet(k, names), "stage", "stage_since", "changed_at"]);
};

/** What a formula goes by that a link doesn't say, as `kind.name`. */
function unsaid(c: C, node: Node, kind: string, isSaid: (read: Read) => boolean): string[] {
  return directReads(c, node, kind).flatMap((read) => {
    if (read.name === "today" || isSaid(read)) return [];
    const value = read.kind === "" ? undefined : c.kinds[read.kind]!.values[read.name];
    // A value that isn't shown is as known as what it is worked out from, where that is on the record itself.
    if (value && read.steps.length === 0) return unsaid(c, value.node, read.kind, isSaid);
    return [`${read.kind}.${read.name}`];
  });
}

/**
 * Being refused is an answer too. Every rule that can stop what a link offers has to go by what the
 * link says, or be one whose author chose to `tell`.
 */
export function refusalSlips(c: C, door: Door): { slips: Slip[]; notes: string[] } {
  const k = c.kinds[door.kind]!;
  const slips: Slip[] = [];
  const silent = new Set<string>();
  const { all, when } = checksOf(c);
  const acts = door.adds ? ["add"] : door.does;
  const parts = new Map(
    door.lists.flatMap((one) =>
      c.kinds[one.kind]!.part ? [[one.kind, new Set(one.show)] as const] : [],
    ),
  );
  for (const act of acts) {
    const taken = new Set(door.adds ? door.show : takenBy(k, act));
    const shown = new Set(door.show);
    const isSaid = (read: Read) => {
      const [step, ...more] = read.steps;
      if (step === undefined)
        return (
          read.kind === k.name &&
          (shown.has(read.name) ||
            taken.has(read.name) ||
            read.name === "stage" ||
            read.name === "#" ||
            // On a new record of theirs, what they weren't asked is what every one starts with.
            (door.adds && startsAlike(c, k, read.name)))
        );
      if (more.length || !("down" in step) || read.kind !== step.down) return false;
      const part = parts.get(step.down);
      return part !== undefined && (isLink(read) || read.name === "stage" || part.has(read.name));
    };
    const changed = door.adds ? undefined : changedBy(k, act);
    const watching = [...when].flatMap(([key, some]) => {
      const [kind, name] = key.split(".") as [string, string];
      return kind === k.name && (changed === undefined || changed.has(name))
        ? some.map((one) => one.check)
        : [];
    });
    const asked = new Set<Check | Rule>([
      ...(k.only[act] ?? []),
      ...(door.adds ? all.filter((one) => one.kind === k.name) : []),
      ...watching,
    ]);
    const word = door.adds ? "sending it" : `"${act}"`;
    for (const check of asked) {
      const name = `${check.kind}.${check.name}`;
      if (check.tell) continue;
      const compares = "compares" in check && check.compares;
      const goesBy = compares
        ? [`other ${check.kind.replaceAll("_", " ")}`]
        : check.kind === k.name && check.node
          ? [...new Set(unsaid(c, check.node, k.name, isSaid))]
          : [`${check.kind.replaceAll("_", " ")} the link doesn't show`];
      if (goesBy.length)
        slips.push({
          at: `${door.at}.${door.adds ? "asks" : "do"}`,
          why: `When ${name} stops ${word}, someone outside learns something from ${goesBy.join(", ")}. If they may know, put \`tell: true\` on ${name}, and write its \`say\` for them. If not, ${compares ? `leave ${name} out, or keep it to a later step` : `show what it goes by, or don't offer this`}.`,
        });
      else silent.add(name);
    }
    const to = door.adds ? k.stages[0] : k.d.moves![act]!.to;
    for (const f of Object.values(k.fields)) {
      if (door.adds || taken.has(f.name) || shown.has(f.name)) continue;
      const isNeeded = to === "previous" ? !!f.d.need_at?.length : f.d.need_at?.includes(to ?? "");
      if (isNeeded && !k.sets[act]?.some((one) => one.name === f.name))
        slips.push({
          at: `${door.at}.do`,
          why: `${word} is refused while ${k.name}.${f.name} is empty, which the link doesn't show. Show it, or have the move ask for it or set it.`,
        });
    }
  }
  return {
    slips,
    notes: silent.size
      ? [
          `Someone outside who is stopped by ${[...silent].join(", ")} reads only that it can't be done. Put \`tell: true\` on what they should read the reason of.`,
        ]
      : [],
  };
}
const startsAlike = (c: C, k: CKind, name: string) => {
  const start = k.fields[name]?.start;
  if (start === undefined) return k.fields[name] !== undefined;
  return allReads(c, start, k.name).every((read) => read.kind === "" || read.steps.length === 0);
};

/** A command as somebody holding the link could send it: with what it asks for and nothing else. */
export const asSent = (c: C, door: Door, cmd: Cmd): Cmd => {
  if (cmd.do !== "add" && cmd.do !== "move") return cmd;
  const kind = cmd.do === "add" ? cmd.kind : kindOfId(cmd.id);
  const asked = new Set(cmd.do === "add" ? door.show : takenBy(c.kinds[kind]!, cmd.by));
  const kept = Object.entries(cmd.with ?? {}).filter(([name]) => asked.has(name));
  return { ...cmd, with: Object.fromEntries(kept) };
};

/** Anything a link gives, lets through or changes in this situation that its definition doesn't say. */
export function* oversteps(
  c: C,
  door: Door,
  s: State,
  who: Who,
  cmds: ReadonlyArray<Cmd>,
): Generator<{ readonly why: string; readonly by?: Cmd }> {
  const key = doorKey(door.space, door.name);
  const as = throughDoor(c, key);
  const said = new Map<string, ReadonlySet<string>>([
    ...door.lists.map((one) => [one.kind, new Set(one.show)] as const),
    ...(door.adds ? [] : [[door.kind, new Set(door.show)] as const]),
  ]);
  const mine = `${door.kind}:1`;
  const seen = view(as, s, who);
  for (const [kind, rows] of Object.entries(seen.records))
    for (const row of rows) {
      const names = said.get(kind);
      const list = door.lists.find((one) => one.kind === kind);
      const link = list && s.by[kind]!.find((r) => r.id === row.id)?.f[list.link];
      if (names === undefined || (row.id !== mine && link !== mine)) {
        yield { why: `It gives ${String(row.id)}, which isn't what the link is for.` };
        continue;
      }
      if (as.kinds[kind]!.part) continue;
      const extra = Object.keys(row).find(
        (name) => name !== "id" && row[name] !== undefined && !names.has(name),
      );
      if (extra !== undefined) yield { why: `It gives ${kind}.${extra}, which it doesn't say.` };
    }
  for (const cmd of cmds) {
    const answer = decide(as, s, who, [cmd]);
    if (!("ok" in answer)) continue;
    const offered = door.adds
      ? cmd.do === "add" && cmd.kind === door.kind
      : cmd.do === "move" && cmd.id === mine && door.does.includes(cmd.by);
    if (!offered) {
      yield { why: "It lets someone outside do what it doesn't offer.", by: cmd };
      continue;
    }
    const asked = new Set(
      door.adds ? door.show : takenBy(as.kinds[door.kind]!, (cmd as { by: string }).by),
    );
    const sent = Object.keys((cmd as { with?: object }).with ?? {});
    const more = sent.find((name) => !asked.has(name));
    if (more !== undefined) yield { why: `It takes ${more}, which it doesn't ask for.`, by: cmd };
  }
}
