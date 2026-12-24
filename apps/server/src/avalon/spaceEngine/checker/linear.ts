// linear.ts: whole-number arithmetic over amounts nobody knows yet, and whether some amounts could be so.

/** Amounts are counted in millionths, so every decimal a field can hold is a whole number here. */
export const UNIT = 1_000_000;
/** Days are counted from 2020, which keeps them small. */
export const DATE_ZERO = 18_262;
/** `c` and what each unknown is multiplied by, all in millionths. */
export type Lin = { readonly c: number; readonly t: ReadonlyMap<string, number> };

const MOST = 2 ** 50;
/** Past this many at once nothing is ruled out. */
const MOST_LINES = 300;
/** How many pairs of lines take about as long as one question to a company. */
const PAIRS = 4;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));

export const plus = (a: Lin, b: Lin, by = 1): Lin => {
  const t = new Map(a.t);
  for (const [key, x] of b.t) {
    const sum = (t.get(key) ?? 0) + by * x;
    if (sum) t.set(key, sum);
    else t.delete(key);
  }
  return { c: a.c + by * b.c, t };
};
/** Undefined when it can't be written exactly. */
export const times = (a: Lin, by: number): Lin | undefined => {
  const exact = (x: number) => {
    const y = Math.round(x * by);
    return Math.abs(x * by - y) < 1e-6 && Math.abs(y) < MOST ? y : undefined;
  };
  const c = exact(a.c);
  if (c === undefined) return undefined;
  const t = new Map<string, number>();
  for (const [key, x] of a.t) {
    const y = exact(x);
    if (y === undefined) return undefined;
    if (y) t.set(key, y);
  }
  return { c: c || 0, t };
};

/** The step between the amounts this can come to, or 0 when that isn't a whole number. */
const stepOf = (lin: Lin, places: ReadonlyMap<string, number>) => {
  let step = 0;
  for (const [key, by] of lin.t) {
    const one = by / 10 ** (places.get(key) ?? 0);
    if (!Number.isInteger(one)) return 0;
    step = gcd(step, one);
  }
  return step;
};
/** `lin >= 0`, as tight as the decimals of its amounts allow. */
export const tight = (lin: Lin, places: ReadonlyMap<string, number>): Lin => {
  const step = stepOf(lin, places);
  return step ? { c: lin.c - (((lin.c % step) + step) % step), t: lin.t } : lin;
};
/** `lin < 0`, written as something that is nothing or more. */
export const negative = (lin: Lin, places: ReadonlyMap<string, number>): Lin => {
  const step = stepOf(lin, places);
  const back = times(lin, -1)!;
  if (!step) return back;
  return { c: back.c - (((back.c % step) + step) % step || step), t: back.t };
};

/** Whether all of these can be nothing or more at once. Only a sure no is a no, so running out of `work` says yes. */
export function feasible(known: ReadonlyArray<Lin>, asked: Lin, work?: { left: number }): boolean {
  const near = new Set(asked.t.keys());
  let left = known;
  const lines0 = [asked];
  let isWider: boolean;
  do {
    const [touching, apart]: [Lin[], Lin[]] = [[], []];
    for (const l of left) ([...l.t.keys()].some((key) => near.has(key)) ? touching : apart).push(l);
    for (const l of touching) for (const key of l.t.keys()) near.add(key);
    lines0.push(...touching);
    left = apart;
    isWider = touching.length > 0;
  } while (isWider);
  for (let lines = lines0; lines.length > 0;) {
    const uses = new Map<string, [number, number]>();
    const rest: Lin[] = [];
    for (const l of lines) {
      if (!l.t.size) {
        if (l.c < 0) return false;
        continue;
      }
      rest.push(l);
      for (const [key, by] of l.t) {
        const had = uses.get(key) ?? [0, 0];
        had[by > 0 ? 0 : 1]++;
        uses.set(key, had);
      }
    }
    if (!rest.length) return true;
    if (rest.length > MOST_LINES) return true;
    let drop = "";
    let cost = Infinity;
    for (const [key, [up, down]] of uses)
      if (up * down - up - down < cost) [drop, cost] = [key, up * down - up - down];
    const seen = new Set<string>();
    const next: Lin[] = [];
    const keep = (l: Lin) => {
      const key = `${l.c} ${[...l.t].sort(([a], [b]) => (a < b ? -1 : 1)).join()}`;
      if (!seen.has(key)) next.push(l);
      seen.add(key);
    };
    const [ups, downs] = [[] as Lin[], [] as Lin[]];
    for (const l of rest) {
      const by = l.t.get(drop);
      if (!by) keep(l);
      else (by > 0 ? ups : downs).push(l);
    }
    if (work && (work.left -= (ups.length * downs.length) / PAIRS) < 0) return true;
    for (const up of ups)
      for (const down of downs) {
        const [a, b] = [up.t.get(drop)!, -down.t.get(drop)!];
        const g = gcd(a, b);
        const [upBy, downBy] = [times(up, b / g), times(down, a / g)];
        if (!upBy || !downBy) return true;
        const both = plus(upBy, downBy);
        let by = Math.abs(both.c);
        for (const x of both.t.values()) by = gcd(by, x);
        keep(
          by > 1 ? { c: both.c / by, t: new Map([...both.t].map(([k, x]) => [k, x / by])) } : both,
        );
      }
    lines = next;
  }
  return true;
}
