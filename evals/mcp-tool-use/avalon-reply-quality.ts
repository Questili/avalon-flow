#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console
/**
 * How long, padded and repetitive saved runs' replies and pages are, without a model call. Given
 * `--baseline` and `--candidate` it compares them case by case, and exits 1 when a measure grew
 * past `--growth`, whatever the pass rate did: a reply can double and still pass.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeUtil from "node:util";

import { replyPage } from "./avalon-page-text.ts";
import { paragraphsIn, readable, sentencesIn, wordsIn } from "./margin.ts";
import { casePattern, plainQuotes } from "./pattern.ts";

/** The parts of a results row this reads. Older rows lack the delivered fields. */
export interface SavedReply {
  readonly id: string;
  readonly pass?: boolean | undefined;
  readonly withinMargin?: boolean | undefined;
  readonly error?: unknown;
  readonly stopReason?: string | undefined;
  readonly text?: string | undefined;
  readonly deliveredText?: string | undefined;
  readonly deliveredBubbles?: ReadonlyArray<string> | undefined;
  readonly checks?: ReadonlyArray<{ readonly check: string }> | undefined;
  readonly calls?:
    | ReadonlyArray<{
        readonly tool: string;
        readonly input?: unknown;
        readonly output?: unknown;
        readonly failed?: boolean | undefined;
      }>
    | undefined;
}

/** Each measure, and the least growth that counts, so 4 words becoming 6 is no regression. */
export const MEASURES = {
  words: 10,
  sentences: 1,
  paragraphs: 1,
  bubbles: 1,
  beforeAnswer: 5,
  repeats: 1,
  filler: 1,
  rawIds: 1,
  longTitles: 1,
  pageWords: 20,
  pageSections: 1,
  pageOverlap: 0.1,
  pageRawIds: 1,
  pageBloat: 3,
} as const;
export type Measure = keyof typeof MEASURES;
const MEASURE_NAMES = Object.keys(MEASURES) as ReadonlyArray<Measure>;
export type Quality = Readonly<Partial<Record<Measure, number>>>;

const OPENERS = [
  /^(?:sure(?: thing)?|certainly|absolutely|of course|got it|understood|no problem|great|perfect|good question|great question|happy to help)\s*[!.,:—-]+/i,
  /^(?:thanks|thank you) for (?:asking|reaching|sharing|the|your)\b/i,
  /^(?:i hope this|hope you)\b/i,
  /^(?:here(?:'s| is| are)|below (?:is|are)) (?:a|an|the|your|my|some)\b[^.!?\n]{0,60}\b(?:summary|breakdown|overview|rundown|recap|update|look|answer|details)\b/i,
  /^(?:quick (?:summary|update|recap)|summary|update)\s*[:—-]/i,
  /^let me (?:explain|walk|break|give|summari[sz]e|take)\b/i,
];
const CLOSERS = [
  /\blet me know (?:if|whether|when|how|what) (?:you|there|anything|this|that)\b/i,
  /\bfeel free to\b/i,
  /\b(?:i'm )?happy to (?:help|dig|elaborate|expand|assist)\b/i,
  /\bhope (?:this|that) helps\b/i,
  /\b(?:is there )?anything else (?:i can|you(?:'d| would)? (?:like|need|want))\b/i,
  /\bi'm here (?:if|to help|whenever)\b/i,
  /\bif you(?:'d| would) like,? i can\b/i,
];
const PADDING = [
  /\b(?:it(?:'s| is) (?:worth|important to) (?:noting|note|mentioning)|please note that|as you can see|needless to say|at the end of the day|rest assured)\b/i,
  /^(?:in (?:short|summary|conclusion)|to (?:sum up|summari[sz]e)|overall|all in all|bottom line)\s*[,:—-]/i,
];

const firstMatch = (patterns: ReadonlyArray<RegExp>, text: string) => {
  for (const pattern of patterns) {
    const found = pattern.exec(text);
    if (found !== null) return found[0];
  }
  return undefined;
};

/** Stock phrases that carry nothing: at the start, at the end, and in between, each once a sentence. */
export const fillerIn = (reply: string): ReadonlyArray<string> => {
  const sentences = sentencesIn(plainQuotes(reply));
  return sentences.flatMap((sentence, at) => {
    const found =
      (at === 0 ? firstMatch(OPENERS, sentence) : undefined) ??
      (at >= sentences.length - 2 ? firstMatch(CLOSERS, sentence) : undefined) ??
      firstMatch(PADDING, sentence);
    return found === undefined ? [] : [found];
  });
};

// A Files, doc, task or client key an agent should name instead, an entry's `kind:n`, an old
// `rec_…` id and a UUID. A client's own numbers (AMB-0412, SWP-20931) are not Avalon Flow's.
const RAW_ID =
  /(?<![\w/-])(?:rec_[0-9a-z]+|(?:ASK|C|CT|D|EXP|F|G|INV|J|LEAD|M|P|Q|QT|R|TRIG|W)-\d+|(?!localhost:)[a-z][a-z_]{2,}:\d+|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})(?![\w-])/g;
const withoutLinks = (text: string) =>
  text.replace(/\]\([^)\n]*\)/g, "]").replace(/\bhttps?:\/\/\S+/g, " ");
export const rawIdsIn = (text: string): ReadonlyArray<string> =>
  withoutLinks(text).match(RAW_ID) ?? [];

const COMMON = new Set(
  "a about after all also am an and any are as at be been before but by can could did do does for from get had has have he her his i if in into is it its just me more my no not now of off on one or our out over she so some still than that the their them then there these they this to too up us was we were what when which who will with would yes yet you your overall short summary sum".split(
    " ",
  ),
);
const contentOf = (sentence: string) =>
  new Set(
    wordsIn(sentence)
      .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}%]+$/gu, "").replace(/['’]s$/, ""))
      .filter((word) => word !== "" && !COMMON.has(word.toLowerCase())),
  );
const NEW_FACT = /\d|^\p{Lu}/u;

/**
 * Sentences that say an earlier one again: four in five of their content words are in it, and so is
 * every number and name. Two alike lines about two people or two amounts are not repeats.
 */
export const repeatsIn = (reply: string): ReadonlyArray<string> => {
  const seen: Array<ReadonlySet<string>> = [];
  return sentencesIn(reply).filter((sentence) => {
    const content = contentOf(sentence);
    const repeated =
      content.size >= 3 &&
      seen.some((earlier) => {
        const missing = [...content].filter((word) => !earlier.has(word.toLowerCase()));
        return missing.length <= content.size / 5 && !missing.some((word) => NEW_FACT.test(word));
      });
    seen.push(new Set([...content].map((word) => word.toLowerCase())));
    return repeated;
  });
};

const LONG_TITLE_WORDS = 9;
/** Titles in the calls and their answers that run to nine words or more and are in the reply whole. */
export const longTitlesIn = (
  reply: string,
  calls: NonNullable<SavedReply["calls"]>,
): ReadonlyArray<string> => {
  const titles = new Set<string>();
  const walk = (value: unknown): void => {
    if (typeof value === "string") {
      if (/^\s*[[{]/.test(value))
        try {
          walk(JSON.parse(value));
        } catch {
          // An answer can be cut short, or be prose that starts with a bracket.
        }
    } else if (Array.isArray(value)) value.forEach(walk);
    else if (typeof value === "object" && value !== null)
      for (const [key, one] of Object.entries(value))
        if (/^(?:title|subject|name)$/.test(key) && typeof one === "string") titles.add(one.trim());
        else walk(one);
  };
  for (const { input, output } of calls) {
    walk(input);
    walk(output);
  }
  const said = reply.toLowerCase();
  return [...titles].filter(
    (title) => wordsIn(title).length >= LONG_TITLE_WORDS && said.includes(title.toLowerCase()),
  );
};

const NARRATION =
  /^(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))\b|(?:i(?:'ve| have)?|i) (?:just )?(?:checked|looked|searched|went through|pulled|reviewed|read)\b[^:;,—]*[.!]$)/i;

/** Where a case's required facts start in the reply, from the `textMust` checks its row carries. */
const answerAt = (reply: string, checks: NonNullable<SavedReply["checks"]>) => {
  const starts = checks.flatMap(({ check }) => {
    const source = /^textMust \/([\s\S]*)\/$/.exec(check)?.[1];
    if (source === undefined) return [];
    const pattern = casePattern(plainQuotes(source));
    // A pattern any text meets (`\S`, `[\s\S]{350,}`) checks a length, not a fact.
    if (pattern.test("~".repeat(5_000))) return [];
    const at = reply.search(pattern);
    return at < 0 ? [] : [at];
  });
  return starts.length === 0 ? undefined : Math.min(...starts);
};

/**
 * Words ahead of the sentence that answers: the first with a fact the case requires, or for a case
 * that requires none, the first that is not a greeting, a stock opener or an account of the looking.
 */
export const wordsBeforeAnswer = (
  text: string,
  checks: NonNullable<SavedReply["checks"]> = [],
): number => {
  // As `sentencesIn` reads it, so a sentence with a link in it is found where it stands.
  const reply = readable(plainQuotes(text));
  const fact = answerAt(reply, checks);
  let from = 0;
  let before = 0;
  for (const sentence of sentencesIn(reply)) {
    const opener = firstMatch(OPENERS, sentence);
    const start = reply.indexOf(sentence, from);
    from = start < 0 ? from : start + sentence.length;
    const answers =
      fact === undefined
        ? !NARRATION.test(sentence) && (opener === undefined || wordsIn(opener).length < 3)
        : fact < from;
    const words = wordsIn(sentence).length;
    const openerWords = opener === undefined ? 0 : wordsIn(opener).length;
    if (answers && openerWords < words) return before + openerWords;
    before += words;
  }
  return before;
};

export interface Measured {
  readonly quality: Quality;
  /** What the counts found, for a person to check them. */
  readonly found: ReadonlyArray<string>;
}

/** One sample's measures; undefined for a turn that errored, was cut short, or said nothing. */
export const measure = (row: SavedReply): Measured | undefined => {
  if (row.error !== undefined && row.error !== null) return undefined;
  // Every runner ends a whole turn as `end_turn`; the oldest rows carry no reason.
  if (row.stopReason !== undefined && row.stopReason !== "end_turn") return undefined;
  const reply = row.deliveredText ?? row.text ?? "";
  const calls = row.calls ?? [];
  const page = replyPage({
    text: reply,
    calls: calls.map(({ tool, input, failed }) => ({ tool, input, failed })),
  });
  const words = wordsIn(reply).length;
  if (words === 0 && page === undefined) return undefined;
  const filler = fillerIn(reply);
  const rawIds = rawIdsIn(reply);
  const repeats = repeatsIn(reply);
  const longTitles = longTitlesIn(reply, calls);
  const pageRawIds = page === undefined ? [] : rawIdsIn(page.text);
  const named = (label: string, all: ReadonlyArray<string>) => all.map((one) => `${label}: ${one}`);
  return {
    quality: {
      words,
      sentences: sentencesIn(reply).length,
      paragraphs: paragraphsIn(reply),
      ...(row.deliveredBubbles === undefined ? {} : { bubbles: row.deliveredBubbles.length }),
      beforeAnswer: wordsBeforeAnswer(reply, row.checks),
      repeats: repeats.length,
      filler: filler.length,
      rawIds: rawIds.length,
      longTitles: longTitles.length,
      ...(page === undefined
        ? {}
        : {
            pageWords: page.visibleWords,
            pageSections: page.sections,
            pageOverlap: page.overlap,
            pageRawIds: pageRawIds.length,
            // A page drawn by script has no text to compare its markup with.
            ...(page.text === "" ? {} : { pageBloat: page.markup / page.text.length }),
          }),
    },
    found: [
      ...named("filler", filler),
      ...named("repeat", repeats),
      ...named("raw id", rawIds),
      ...named("long title", longTitles),
      ...named("raw id on the page", pageRawIds),
    ],
  };
};

/** The value `at` (0 to 1) of the way through the sorted values, between two when it falls there. */
export const quantile = (values: ReadonlyArray<number>, at: number) => {
  const sorted = values.toSorted((a, b) => a - b);
  const place = (sorted.length - 1) * at;
  const low = sorted[Math.floor(place)] ?? 0;
  const high = sorted[Math.ceil(place)] ?? low;
  return low + (high - low) * (place - Math.floor(place));
};

export interface CaseQuality {
  readonly id: string;
  /** Samples that did not error, and how many of them passed. */
  readonly finished: number;
  readonly passed: number;
  /** Samples measured: those that finished and said something. */
  readonly measured: number;
  readonly values: Readonly<Partial<Record<Measure, ReadonlyArray<number>>>>;
  readonly found: ReadonlyArray<string>;
}

export const qualityByCase = (rows: Iterable<SavedReply>): ReadonlyMap<string, CaseQuality> => {
  const cases = new Map<string, CaseQuality>();
  for (const row of rows) {
    const one = cases.get(row.id) ?? {
      id: row.id,
      finished: 0,
      passed: 0,
      measured: 0,
      values: {},
      found: [],
    };
    const errored = row.error !== undefined && row.error !== null;
    const sample = measure(row);
    const values = { ...one.values };
    for (const name of MEASURE_NAMES) {
      const value = sample?.quality[name];
      if (value !== undefined) values[name] = [...(values[name] ?? []), value];
    }
    cases.set(row.id, {
      id: row.id,
      finished: one.finished + (errored ? 0 : 1),
      passed: one.passed + (!errored && (row.pass === true || row.withinMargin === true) ? 1 : 0),
      measured: one.measured + (sample === undefined ? 0 : 1),
      values,
      found: [...one.found, ...(sample?.found ?? [])],
    });
  }
  return cases;
};

export interface Delta {
  readonly measure: Measure;
  readonly median: readonly [baseline: number, candidate: number];
  readonly p90: readonly [baseline: number, candidate: number];
  /** Samples with this measure: three replies may hold one page. */
  readonly samples: readonly [baseline: number, candidate: number];
  /** Under three samples on a side, so nothing is concluded. */
  readonly few: boolean;
  readonly grew: boolean;
}
export interface CaseDelta {
  readonly id: string;
  readonly passes: readonly [baseline: string, candidate: string];
  readonly deltas: ReadonlyArray<Delta>;
  /** `few`: no measure has the samples to be judged. */
  readonly verdict: "grew" | "few" | "ok";
  /** The candidate passes less often, so a shorter reply may have dropped a fact. */
  readonly passesFell: boolean;
}

const MIN_SAMPLES = 3;
const grewPast = (measured: Measure, before: number, after: number, growth: number) =>
  after - before >= MEASURES[measured] - 1e-9 && after > before * (1 + growth);

/** Each case both runs measured, with every measure's median and p90 on both sides. */
export const compareQuality = (
  baseline: ReadonlyMap<string, CaseQuality>,
  candidate: ReadonlyMap<string, CaseQuality>,
  growth: number,
): ReadonlyArray<CaseDelta> =>
  [...candidate.values()].flatMap((after): ReadonlyArray<CaseDelta> => {
    const before = baseline.get(after.id);
    if (before === undefined || before.finished === 0 || after.finished === 0) return [];
    const deltas = MEASURE_NAMES.flatMap((name): ReadonlyArray<Delta> => {
      const was = before.values[name];
      const is = after.values[name];
      if (was === undefined || is === undefined) return [];
      const median = [quantile(was, 0.5), quantile(is, 0.5)] as const;
      const p90 = [quantile(was, 0.9), quantile(is, 0.9)] as const;
      const samples = [was.length, is.length] as const;
      const few = Math.min(...samples) < MIN_SAMPLES;
      const grew = !few && (grewPast(name, ...median, growth) || grewPast(name, ...p90, growth));
      return [{ measure: name, median, p90, samples, few, grew }];
    });
    return [
      {
        id: after.id,
        passes: [`${before.passed}/${before.finished}`, `${after.passed}/${after.finished}`],
        deltas,
        verdict: deltas.every((delta) => delta.few)
          ? "few"
          : deltas.some((delta) => delta.grew)
            ? "grew"
            : "ok",
        passesFell: after.passed / after.finished < before.passed / before.finished,
      },
    ];
  });

const shown = (value: number) => String(Math.round(value * 100) / 100);
const change = ([before, after]: Delta["median"]) =>
  before === after ? shown(before) : `${shown(before)} → ${shown(after)}`;

export const comparisonReport = (
  deltas: ReadonlyArray<CaseDelta>,
  growth: number,
  unmatched: number,
): string => {
  const grew = deltas.filter((one) => one.verdict === "grew");
  const few = deltas.filter((one) => one.verdict === "few").length;
  // Small growth everywhere passes each case, so the medians are added up as well.
  const total = (name: Measure): Delta["median"] => {
    const medians = deltas.flatMap((one) =>
      one.deltas
        .filter((delta) => delta.measure === name && !delta.few)
        .map((delta) => delta.median),
    );
    const sum = (side: 0 | 1) => medians.reduce((all, median) => all + median[side], 0);
    return [sum(0), sum(1)];
  };
  const label = (one: CaseDelta) =>
    `${one.verdict === "few" ? "too few samples" : one.verdict}${one.passesFell ? ", passes fell" : ""}`;
  return [
    `**${grew.length === 0 ? "No case grew" : `${grew.length} of ${deltas.length} cases grew`}** past ${Math.round(growth * 100)}% (median or p90)${few === 0 ? "" : `; ${few} with under ${MIN_SAMPLES} samples on a side not judged`}${unmatched === 0 ? "" : `; ${unmatched} in only one run`}.`,
    "",
    `Medians added up: reply words ${change(total("words"))}, page words ${change(total("pageWords"))}.`,
    "",
    "| Case | Passes | Reply words, median | p90 | Page words, median | p90 | Grew | Verdict |",
    "| --- | ---: | ---: | ---: | ---: | ---: | --- | --- |",
    ...deltas.map((one) => {
      const cell = (name: Measure) => {
        const found = one.deltas.find((delta) => delta.measure === name);
        if (found === undefined) return "- | -";
        const few = found.few ? ` (${found.samples.join(" v ")} samples, not judged)` : "";
        return `${change(found.median)}${few} | ${change(found.p90)}`;
      };
      const grown = one.deltas
        .filter((delta) => delta.grew)
        .map((delta) => `${delta.measure} ${change(delta.median)} (p90 ${change(delta.p90)})`);
      return `| ${one.id} | ${one.passes.join(" → ")} | ${cell("words")} | ${cell("pageWords")} | ${grown.join("; ") || "-"} | ${label(one)} |`;
    }),
  ].join("\n");
};

export const qualityReport = (cases: ReadonlyMap<string, CaseQuality>): string => {
  const measured = [...cases.values()].filter((one) => one.measured > 0);
  const used = MEASURE_NAMES.filter((name) => measured.some((one) => one.values[name]));
  return [
    `| Case | Passed | Measured | ${used.join(" | ")} |`,
    `| --- | ---: | ---: | ${used.map(() => "---:").join(" | ")} |`,
    ...measured
      .toSorted((a, b) => quantile(b.values.words ?? [], 0.5) - quantile(a.values.words ?? [], 0.5))
      .map(
        (one) =>
          `| ${one.id} | ${one.passed}/${one.finished} | ${one.measured} | ${used
            .map((name) => {
              const values = one.values[name];
              return values === undefined ? "-" : shown(quantile(values, 0.5));
            })
            .join(" | ")} |`,
      ),
  ].join("\n");
};

const readRun = async (run: string, wanted: ReadonlySet<string> | undefined) => {
  const file = NodeFS.statSync(run).isDirectory() ? NodePath.join(run, "results.jsonl") : run;
  const rows: Array<SavedReply> = [];
  // Rows hold whole transcripts, so only what is measured is kept.
  for await (const line of NodeReadline.createInterface({ input: NodeFS.createReadStream(file) })) {
    if (line.trim() === "") continue;
    const row = JSON.parse(line) as SavedReply;
    if (wanted !== undefined && !wanted.has(row.id)) continue;
    const { id, pass, withinMargin, error, stopReason, text, deliveredText } = row;
    rows.push({
      id,
      pass,
      withinMargin,
      error,
      stopReason,
      text,
      deliveredText,
      deliveredBubbles: row.deliveredBubbles,
      checks: row.checks,
      calls: row.calls,
    });
  }
  return rows;
};

const printFindings = (cases: ReadonlyMap<string, CaseQuality>) => {
  for (const { id, found } of cases.values())
    if (found.length > 0) console.log(`\n${id}\n${found.map((one) => `  ${one}`).join("\n")}`);
};

if (import.meta.main) {
  const { values, positionals } = NodeUtil.parseArgs({
    allowPositionals: true,
    options: {
      baseline: { type: "string", multiple: true },
      candidate: { type: "string", multiple: true },
      growth: { type: "string", default: "0.25" },
      case: { type: "string", multiple: true },
      findings: { type: "boolean", default: false },
    },
  });
  const growth = Number(values.growth);
  const comparing = values.baseline !== undefined && values.candidate !== undefined;
  if (
    !Number.isFinite(growth) ||
    growth < 0 ||
    comparing === positionals.length > 0 ||
    (values.baseline === undefined) !== (values.candidate === undefined)
  ) {
    console.error(
      "Usage: node mcp-tool-use/avalon-reply-quality.ts <results.jsonl | folder>... [--case <ids>] [--findings]\n" +
        "       node mcp-tool-use/avalon-reply-quality.ts --baseline <run> --candidate <run> [--growth 0.25] [--case <ids>] [--findings]\n" +
        "--findings prints each phrase, id and repeat it counted.",
    );
    process.exit(2);
  }
  const wanted =
    values.case === undefined ? undefined : new Set(values.case.flatMap((ids) => ids.split(",")));
  const read = async (runs: ReadonlyArray<string>) =>
    qualityByCase((await Promise.all(runs.map((run) => readRun(run, wanted)))).flat());
  if (comparing) {
    const [baseline, candidate] = await Promise.all([
      read(values.baseline ?? []),
      read(values.candidate ?? []),
    ]);
    const deltas = compareQuality(baseline, candidate, growth);
    const ids = new Set([...baseline.keys(), ...candidate.keys()]);
    console.log(comparisonReport(deltas, growth, ids.size - deltas.length));
    if (values.findings) printFindings(candidate);
    if (deltas.length === 0) {
      console.error("The runs share no case that finished.");
      process.exitCode = 2;
    } else if (deltas.some((one) => one.verdict === "grew")) process.exitCode = 1;
  } else
    for (const run of positionals) {
      const cases = await read([run]);
      console.log(`\n${run}\n\n${qualityReport(cases)}`);
      if (values.findings) printFindings(cases);
    }
}
