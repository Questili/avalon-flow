// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- run by hand: node starters/makePasses.ts
// Runs the whole check on every company of unchanged ready-made Spaces and writes passes.json. Run it again after a
// ready-made Space or anything a search stands on changed. Takes minutes: AVALON_CHECKS says how many run at once.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeURL from "node:url";

import { checkOnce } from "../checker/full.ts";
import { ofThisSearch, SEARCH_ID, shippedPasses, type Pass } from "../checker/passes.ts";
import { starterQuestions } from "./questions.ts";

const AT_ONCE = Number(process.env.AVALON_CHECKS ?? 4);
const self = NodeURL.fileURLToPath(import.meta.url);
const questions = starterQuestions();
const [only] = process.argv.slice(2);

/** Written after each pass, so one that is stopped goes on from there. */
const write = (some: ReadonlyArray<Pass>) => {
  const passes = some.toSorted((a, b) => (a.key < b.key ? -1 : 1));
  const texts = [...new Set(passes.flatMap((one) => [...one.notices, ...one.unchecked]))].sort();
  const at = (said: ReadonlyArray<string>) => said.map((text) => texts.indexOf(text));
  const lines = passes.map(({ search: _search, ...pass }) =>
    JSON.stringify({ ...pass, notices: at(pass.notices), unchecked: at(pass.unchecked) }),
  );
  NodeFS.writeFileSync(
    new URL("./passes.json", import.meta.url),
    `{"search":${JSON.stringify(SEARCH_ID)},"texts":${JSON.stringify(texts, null, 1)},"passes":[\n${lines.join(",\n")}\n]}\n`,
  );
};

if (only !== undefined) {
  const { report, pass } = checkOnce(questions[Number(only)]!.ask, { known: [] });
  process.stdout.write(JSON.stringify({ report, pass }));
} else {
  const had = ofThisSearch(shippedPasses());
  const passes: Array<Pass> = [];
  const waiting: Array<number> = [];
  for (const [at, { ask }] of questions.entries()) {
    const { key } = checkOnce(ask, { known: [], searches: false });
    const pass = had.find((one) => one.key === key);
    if (pass === undefined) waiting.push(at);
    else passes.push(pass);
  }
  console.log(`${passes.length} still hold, ${waiting.length} to search`);
  const next = async (): Promise<void> => {
    const at = waiting.shift();
    if (at === undefined) return;
    const { promise, resolve } = Promise.withResolvers<string>();
    NodeChildProcess.execFile(
      process.execPath,
      ["--max-old-space-size=3072", self, String(at)],
      { maxBuffer: 64 * 1024 * 1024 },
      (error, out) =>
        resolve(
          error === null ? out : JSON.stringify({ report: { ms: 0, problems: [error.message] } }),
        ),
    );
    const { report, pass } = JSON.parse(await promise);
    const { name } = questions[at]!;
    console.log(`${pass ? "passed" : "FAILED"} ${Math.round(report.ms / 1000)} s  ${name}`);
    if (pass === undefined) {
      process.exitCode = 1;
      console.log(JSON.stringify(report.problems, null, 2));
    } else {
      passes.push(pass);
      write(passes);
    }
    return next();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, next));
}
