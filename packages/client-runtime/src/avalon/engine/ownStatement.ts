import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineOwnLine,
  AvalonEngineOwnLines,
  AvalonEngineOwnLinesAdded,
  AvalonEngineOwnLinesAddInput,
} from "@t3tools/contracts/avalonEngineFeeds";
import { useRef, useState } from "react";

import { avalonSpaceDay } from "../avalonSpace.ts";

/** A chosen statement. It is held here only while its lines are picked from. */
export interface AvalonOwnFile {
  readonly name: string;
  readonly data: string;
}
export interface AvalonOwnStatementCalls {
  readonly ownLines: (data: string, how: AvalonOwnLinesHow) => Promise<AvalonEngineOwnLines | null>;
  readonly ownLinesAdd: (
    input: Omit<AvalonEngineOwnLinesAddInput, "orgId" | "space">,
  ) => Promise<AvalonEngineOwnLinesAdded | null>;
}
/** What the person said of a file that couldn't be read without it. */
export interface AvalonOwnLinesHow {
  readonly password?: string | undefined;
  readonly dates?: "dmy" | "mdy" | "ymd" | undefined;
  readonly currency?: string | undefined;
  readonly way?: "paid" | "back" | undefined;
}
/** What the file leaves open and only its person can say. */
type Ask = Extract<AvalonEngineOwnLines, { readonly _tag: "dates" | "currency" | "way" }>;
type Read = Extract<AvalonEngineOwnLines, { readonly _tag: "lines" }>;

/** How many lines are drawn at once, and how many more a tap shows. */
const SHOWN = 50;
/** Every payment there is the company's, by their standing word, and none stands for this one. */
const startsPicked = (line: AvalonEngineOwnLine) =>
  line.said === "yes" && line.counted === undefined && !line.own && !line.out && !line.maybe;

/** A day as the rest of a Space writes it: without the year while it is this one. */
export const avalonOwnDay = (day: string, locale: string | undefined) =>
  // oxlint-disable-next-line effecttsgo/global-date -- A pure view helper, outside an Effect runtime.
  avalonSpaceDay(day, { now: Date.now(), ...(locale === undefined ? {} : { locale }) });
/** The record a line may be, as its person tells it from others: its name, its amount and its day. */
export const avalonOwnNear = (
  { like, near }: Pick<AvalonEngineOwnLine, "like" | "near">,
  locale: string | undefined,
) =>
  like === undefined
    ? null
    : [
        like,
        ...(near === undefined
          ? []
          : [
              formatAvalonMoney(near.minor, near.currency, locale === undefined ? {} : { locale }),
              avalonOwnDay(near.day, locale),
            ]),
      ].join(", ");
/** The bank's own words for a line, unless its shop's name already is them. */
export const avalonOwnWords = ({ text, shop }: AvalonEngineOwnLine) =>
  text === "" || text.toLowerCase() === shop.toLowerCase() ? null : text;

/** The lines in the order they are shown: the picked first, then the newest. It holds while they pick. */
const avalonOwnLineGroups = (lines: ReadonlyArray<AvalonEngineOwnLine>) => {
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
  const [ask, setAsk] = useState<Ask | null>(null);
  /** What they said of it so far, its password too, only until it is read. */
  const how = useRef<AvalonOwnLinesHow>({});
  const [read, setRead] = useState<Read | null>(null);
  const [picks, setPicks] = useState<ReadonlySet<number>>(new Set());
  /** Counted by somebody between the look and the tap. */
  const [late, setLate] = useState<ReadonlySet<number>>(new Set());
  /** Every record they had in sight, which the host then doesn't stop at again. */
  const [seen, setSeen] = useState<ReadonlyArray<string>>([]);
  const [shown, setShown] = useState(SHOWN);
  const [touched, setTouched] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sent = useRef<{ readonly what: string; readonly id: string } | null>(null);

  const open = async (from: AvalonOwnFile, more: AvalonOwnLinesHow) => {
    setProblem(null);
    how.current = { ...how.current, ...more };
    const answer = await calls.ownLines(from.data, how.current);
    if (answer === null) return false;
    setLocked(answer._tag === "password" ? { wrong: answer.wrong } : null);
    if (answer._tag === "password") return !answer.wrong;
    const isAsk = answer._tag === "dates" || answer._tag === "currency" || answer._tag === "way";
    setAsk(isAsk ? answer : null);
    if (isAsk) return true;
    if (answer._tag === "problem") {
      setFile(null);
      setProblem(answer.say);
      return false;
    }
    how.current = {};
    setRead(answer);
    setSeen(answer.seen);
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
    setAsk(null);
    setRead(null);
    setProblem(null);
  };
  const lines = read?.lines ?? [];
  const picked = lines.filter((line) => picks.has(line.n));
  const groups = avalonOwnLineGroups(lines);
  const money = (minor: number, code = read?.currency ?? "XXX") =>
    formatAvalonMoney(minor, code, {
      cents: "always",
      ...(input.locale === undefined ? {} : { locale: input.locale }),
    });
  return {
    file,
    locked,
    ask,
    read,
    groups,
    open: groups.open.slice(0, shown),
    more: Math.max(0, groups.open.length - shown),
    showMore: () => setShown((was) => was + SHOWN),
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
    ready: picked.length > 0,
    /** Leaving now loses what was picked. */
    typed: touched && picked.length > 0,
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
    /** How many were added, or null while none are and the page says why. */
    add: async () => {
      if (read === null || picked.length === 0) return null;
      setProblem(null);
      const wanted = {
        currency: read.currency,
        lines: picked.map((line) => ({
          ...sentOf(line),
          ...(line.counted || line.maybe || late.has(line.n) ? { again: true as const } : {}),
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
      if (answer === null) return null;
      if (answer._tag === "added") {
        startOver();
        return answer.count;
      }
      if (answer._tag === "problem") setProblem(answer.say);
      else {
        const meanwhile = new Set(answer.lines.flatMap((at) => picked[at]?.n ?? []));
        setSeen((was) => [...new Set([...was, ...answer.seen])]);
        setLate((was) => new Set([...was, ...meanwhile]));
        setPicks((was) => new Set([...was].filter((n) => !meanwhile.has(n))));
      }
      return null;
    },
  };
}
export type AvalonOwnStatement = ReturnType<typeof useAvalonOwnStatement>;
