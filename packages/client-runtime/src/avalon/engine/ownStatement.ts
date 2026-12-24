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
  readonly ownLines: (data: string, password?: string) => Promise<AvalonEngineOwnLines | null>;
  readonly ownLinesAdd: (
    input: Omit<AvalonEngineOwnLinesAddInput, "orgId" | "space">,
  ) => Promise<AvalonEngineOwnLinesAdded | null>;
}
type Read = Extract<AvalonEngineOwnLines, { readonly _tag: "lines" }>;

/** How many lines are drawn at once, and how many more a tap shows. */
const SHOWN = 50;
/** Every payment there is the company's, by their standing word, and none stands for this one. */
const startsPicked = (line: AvalonEngineOwnLine) =>
  line.said === "yes" && line.counted === undefined;

/** The lines in the order they are shown: the picked first, then the newest. It holds while they pick. */
export const avalonOwnLineGroups = (lines: ReadonlyArray<AvalonEngineOwnLine>) => {
  const sorted = [...lines].sort(
    (a, b) =>
      Number(startsPicked(b)) - Number(startsPicked(a)) || b.day.localeCompare(a.day) || a.n - b.n,
  );
  return {
    open: sorted.filter((line) => line.counted === undefined && line.said !== "no"),
    counted: sorted.filter((line) => line.counted !== undefined),
    never: sorted.filter((line) => line.counted === undefined && line.said === "no"),
  };
};

/** Picking what was paid for the company from a person's own statement, step by step. */
export function useAvalonOwnStatement(input: {
  readonly calls: AvalonOwnStatementCalls;
  readonly newId: () => string;
  readonly locale: string | undefined;
}) {
  const { calls } = input;
  const [file, setFile] = useState<AvalonOwnFile | null>(null);
  const [locked, setLocked] = useState<{ readonly wrong: boolean } | null>(null);
  const [read, setRead] = useState<Read | null>(null);
  const [currency, setCurrency] = useState<string | null>(null);
  const [picks, setPicks] = useState<ReadonlySet<number>>(new Set());
  /** Counted by somebody between the look and the tap. */
  const [late, setLate] = useState<ReadonlySet<number>>(new Set());
  const [shown, setShown] = useState(SHOWN);
  const [touched, setTouched] = useState(false);
  const [added, setAdded] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef<{ readonly what: string; readonly id: string } | null>(null);

  const open = async (from: AvalonOwnFile, password?: string) => {
    setProblem(null);
    const answer = await calls.ownLines(from.data, password);
    if (answer === null) return false;
    setLocked(answer._tag === "password" ? { wrong: answer.wrong } : null);
    if (answer._tag === "password") return !answer.wrong;
    if (answer._tag === "problem") {
      setFile(null);
      setProblem(answer.say);
      return false;
    }
    setRead(answer);
    setCurrency(answer.currencies === undefined ? answer.currency : null);
    setPicks(new Set(answer.lines.filter(startsPicked).map((line) => line.n)));
    setLate(new Set());
    setShown(SHOWN);
    setTouched(false);
    return true;
  };
  const startOver = () => {
    setFile(null);
    setLocked(null);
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
      return open(from);
    },
    fail: (say: string | null) => setProblem(say),
    unlock: (password: string) => (file === null ? Promise.resolve(false) : open(file, password)),
    startOver,
    add: async () => {
      if (currency === null || picked.length === 0) return false;
      setProblem(null);
      const wanted = {
        currency,
        lines: picked.map(({ day, shop, minor, also, counted, n }) => ({
          day,
          shop,
          minor,
          ...(also === undefined ? {} : { also }),
          ...(counted === undefined && !late.has(n) ? {} : { again: true as const }),
        })),
        known: lines.flatMap(({ counted }) => (counted === undefined ? [] : [counted])),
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
        setLate((was) => new Set([...was, ...meanwhile]));
        setPicks((was) => new Set([...was].filter((n) => !meanwhile.has(n))));
      }
      return false;
    },
  };
}
export type AvalonOwnStatement = ReturnType<typeof useAvalonOwnStatement>;
