import {
  formatAvalonMoney,
  type AvalonEngineOwnLine,
  type AvalonEngineOwnLines,
  type AvalonEngineOwnLinesAdded,
  type AvalonEngineOwnLinesAddInput,
} from "@t3tools/contracts";
import { useRef, useState } from "react";

/** A chosen statement. It is held here only while its lines are picked from. */
export interface AvalonOwnFile {
  readonly name: string;
  readonly data: string;
}
export interface AvalonOwnStatementCalls {
  readonly ownLines: (
    data: string,
    how: Pick<AvalonOwnLinesHow, "password" | "dates">,
  ) => Promise<AvalonEngineOwnLines | null>;
  readonly ownLinesAdd: (
    input: Omit<AvalonEngineOwnLinesAddInput, "orgId" | "space">,
  ) => Promise<AvalonEngineOwnLinesAdded | null>;
}
/** What the person said of a file that couldn't be read without it. */
export interface AvalonOwnLinesHow {
  readonly password?: string | undefined;
  readonly dates?: "dmy" | "mdy" | undefined;
}
type Days = Extract<AvalonEngineOwnLines, { readonly _tag: "dates" }>;
type Read = Extract<AvalonEngineOwnLines, { readonly _tag: "lines" }>;

/** How many lines are drawn at once, and how many more a tap shows. */
const SHOWN = 50;
/** Every payment there is the company's, by their standing word, and none stands for this one. */
const startsPicked = (line: AvalonEngineOwnLine) =>
  line.said === "yes" && line.counted === undefined && !line.own && !line.out;

/** The lines in the order they are shown: the picked first, then the newest. It holds while they pick. */
export const avalonOwnLineGroups = (lines: ReadonlyArray<AvalonEngineOwnLine>) => {
  const sorted = [...lines].sort(
    (a, b) =>
      Number(startsPicked(b)) - Number(startsPicked(a)) || b.day.localeCompare(a.day) || a.n - b.n,
  );
  const groupOf = (line: AvalonEngineOwnLine) =>
    line.counted !== undefined
      ? "counted"
      : line.own !== undefined
        ? "own"
        : line.said === "no"
          ? "never"
          : "open";
  const of = (group: ReturnType<typeof groupOf>) =>
    sorted.filter((line) => groupOf(line) === group);
  return { open: of("open"), counted: of("counted"), never: of("never"), own: of("own") };
};

const sentOf = ({ day, shop, minor, also }: AvalonEngineOwnLine) => ({
  day,
  shop,
  minor,
  ...(also === undefined ? {} : { also }),
});

/** Picking what was paid for the company from a person's own statement, step by step. */
export function useAvalonOwnStatement(input: {
  readonly calls: AvalonOwnStatementCalls;
  readonly newId: () => string;
  readonly locale: string | undefined;
}) {
  const { calls } = input;
  const [file, setFile] = useState<AvalonOwnFile | null>(null);
  const [locked, setLocked] = useState<{ readonly wrong: boolean } | null>(null);
  const [days, setDays] = useState<Days | null>(null);
  /** The password that opened it, only until it is read. */
  const how = useRef<AvalonOwnLinesHow>({});
  const [read, setRead] = useState<Read | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [picks, setPicks] = useState<ReadonlySet<number>>(new Set());
  /** Counted by somebody between the look and the tap. */
  const [late, setLate] = useState<ReadonlySet<number>>(new Set());
  /** Every record they had in sight, which the host then doesn't stop at again. */
  const [seen, setSeen] = useState<ReadonlyArray<string>>([]);
  const [shown, setShown] = useState(SHOWN);
  const [touched, setTouched] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef<{ readonly what: string; readonly id: string } | null>(null);

  const open = async (from: AvalonOwnFile, more: AvalonOwnLinesHow) => {
    setProblem(null);
    how.current = { ...how.current, ...more };
    const answer = await calls.ownLines(from.data, how.current);
    if (answer === null) return false;
    setDays(answer._tag === "dates" ? answer : null);
    if (answer._tag === "dates") {
      setLocked(null);
      return true;
    }
    setLocked(answer._tag === "password" ? { wrong: answer.wrong } : null);
    if (answer._tag === "password") return !answer.wrong;
    if (answer._tag === "problem") {
      setFile(null);
      setProblem(answer.say);
      return false;
    }
    how.current = {};
    setRead(answer);
    setSeen(answer.seen);
    setCurrency(answer.currencies === undefined ? answer.currency : null);
    setPicks(new Set(answer.lines.filter(startsPicked).map((line) => line.n)));
    setLate(new Set());
    setShown(SHOWN);
    setTouched(false);
    return true;
  };
  const startOver = () => {
    how.current = {};
    sent.current = null;
    setFile(null);
    setLocked(null);
    setDays(null);
    setRead(null);
    setAdded(null);
    setProblem(null);
  };
  const lines = read?.lines ?? [];
  const picked = lines.filter((line) => picks.has(line.n));
  const groups = avalonOwnLineGroups(lines);
  const money = (minor: number, code: string | null = currency) =>
    formatAvalonMoney(minor, code ?? "XXX", {
      cents: "always",
      ...(input.locale === undefined ? {} : { locale: input.locale }),
    });
  return {
    file,
    locked,
    days,
    read,
    groups,
    open: groups.open.slice(0, shown),
    more: Math.max(0, groups.open.length - shown),
    showMore: () => setShown((was) => was + SHOWN),
    currency,
    setCurrency,
    late,
    isPicked: (line: AvalonEngineOwnLine) => picks.has(line.n),
    pick: (line: AvalonEngineOwnLine, on: boolean) => {
      setTouched(true);
      setPicks((was) => {
        const next = new Set(was);
        if (on) next.add(line.n);
        else next.delete(line.n);
        return next;
      });
    },
    count: picked.length,
    total: money(picked.reduce((sum, line) => sum + line.minor, 0)),
    money,
    ready: picked.length > 0 && currency !== null,
    /** Leaving now loses what was picked. */
    typed: touched && picked.length > 0,
    added,
    problem,
    choose: (from: AvalonOwnFile) => {
      startOver();
      setFile(from);
      return open(from, {});
    },
    fail: (say: string | null) => setProblem(say),
    answer: (more: AvalonOwnLinesHow) =>
      file === null ? Promise.resolve(false) : open(file, more),
    startOver,
    add: async () => {
      if (currency === null || picked.length === 0) return false;
      setProblem(null);
      const wanted = {
        currency,
        lines: picked.map((line) => ({
          ...sentOf(line),
          ...(line.counted === undefined && !late.has(line.n) ? {} : { again: true as const }),
        })),
        rest: lines
          .filter((line) => !picks.has(line.n))
          .map((line) => ({ ...sentOf(line), ...(line.own ? { own: line.own } : {}) })),
        known: seen,
      };
      const what = JSON.stringify(wanted);
      // The same picks after a lost answer are the same tap, so nothing is added twice.
      if (sent.current?.what !== what) sent.current = { what, id: input.newId() };
      const answer = await calls.ownLinesAdd({ requestId: sent.current.id, ...wanted });
      if (answer === null) return false;
      if (answer._tag === "added") {
        startOver();
        setAdded(answer.count);
        return true;
      }
      if (answer._tag === "problem") setProblem(answer.say);
      else {
        const meanwhile = new Set(answer.lines.flatMap((at) => picked[at]?.n ?? []));
        setSeen((was) => [...new Set([...was, ...answer.seen])]);
        setLate((was) => new Set([...was, ...meanwhile]));
        setPicks((was) => new Set([...was].filter((n) => !meanwhile.has(n))));
      }
      return false;
    },
  };
}
export type AvalonOwnStatement = ReturnType<typeof useAvalonOwnStatement>;
