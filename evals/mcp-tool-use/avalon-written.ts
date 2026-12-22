#!/usr/bin/env node
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console
/**
 * Written tokens per successful task, from saved runs and without a model call: `pnpm avalon:written
 * <results.jsonl>...`. A failed or errored sample is a retry the person would have paid for, so
 * its tokens count against the samples that passed. Agent tokens only; the shell simulator's are
 * the eval's own cost.
 */
import * as NodeFS from "node:fs";
import * as NodeReadline from "node:readline";
import * as NodeUtil from "node:util";

export interface SavedSample {
  readonly id: string;
  readonly pass?: boolean | undefined;
  readonly withinMargin?: boolean | undefined;
  readonly error?: unknown;
  readonly usage?:
    | {
        readonly input: number;
        readonly output: number;
        readonly cacheWrite: number;
        readonly cacheRead: number;
      }
    | undefined;
}

export interface WrittenLine {
  readonly group: string;
  readonly samples: number;
  readonly passed: number;
  /** Cache writes plus uncached input: tokens sent at full or write price. */
  readonly written: number;
  readonly read: number;
  readonly writtenPerPass: number | null;
  readonly readShare: number | null;
}

/** `avalon-owed-…` → `avalon-owed`: the case files' areas, as their ids start. */
export const groupOf = (id: string) => id.split("-").slice(0, 2).join("-");

export function writtenReport(
  samples: Iterable<SavedSample>,
  by: (id: string) => string = groupOf,
): ReadonlyArray<WrittenLine> {
  const sums = new Map<
    string,
    { samples: number; passed: number; written: number; read: number }
  >();
  const add = (group: string, sample: SavedSample) => {
    const sum = sums.get(group) ?? { samples: 0, passed: 0, written: 0, read: 0 };
    const usage = sample.usage;
    sum.samples++;
    if (sample.error === undefined && (sample.pass === true || sample.withinMargin === true))
      sum.passed++;
    if (usage !== undefined) {
      sum.written += usage.cacheWrite + usage.input;
      sum.read += usage.cacheRead;
    }
    sums.set(group, sum);
  };
  for (const sample of samples) {
    add("all", sample);
    add(by(sample.id), sample);
  }
  return [...sums].map(([group, sum]) => ({
    group,
    ...sum,
    writtenPerPass: sum.passed === 0 ? null : Math.round(sum.written / sum.passed),
    readShare:
      sum.read + sum.written === 0
        ? null
        : Math.round((1000 * sum.read) / (sum.read + sum.written)) / 10,
  }));
}

const readSamples = async (file: string) => {
  const samples: Array<SavedSample> = [];
  const lines = NodeReadline.createInterface({ input: NodeFS.createReadStream(file) });
  for await (const line of lines) {
    if (line.trim() === "") continue;
    const { id, pass, withinMargin, error, usage } = JSON.parse(line) as SavedSample;
    samples.push({ id, pass, withinMargin, error, usage });
  }
  return samples;
};

if (import.meta.main) {
  const { positionals } = NodeUtil.parseArgs({ allowPositionals: true });
  if (positionals.length === 0) {
    console.error("Usage: pnpm avalon:written <results.jsonl>...");
    process.exit(2);
  }
  for (const file of positionals) {
    const report = writtenReport(await readSamples(file)).toSorted((a, b) =>
      a.group === "all" ? -1 : b.group === "all" ? 1 : b.written - a.written,
    );
    console.log(`\n${file}\n`);
    console.log("| Group | Samples | Passed | Written | Read | Written per pass | Read share |");
    console.log("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const line of report)
      console.log(
        `| ${line.group} | ${line.samples} | ${line.passed} | ${line.written} | ${line.read} | ${line.writtenPerPass ?? "no pass"} | ${line.readShare === null ? "-" : `${line.readShare}%`} |`,
      );
  }
}
