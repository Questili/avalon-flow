// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// faults.ts: a law that can't fail proves nothing. Each law meets an engine, or a definition, with the one mistake it must catch.
import { check, FULL, LAWS, QUICK, type Fault, type Law } from "./check.ts";
import { load, PLANTS } from "./plants.ts";
const by: [Law, Fault][] = [
  ["paging", "total of the page"],
  ["period", "both ends of a period"],
  ["resend", "resend counts"],
  ["alike", "alike accepted"],
  ["alike", "alike refused"],
  ["hidden", "hidden counted"],
  ["told", "hidden told"],
];
let bad = 0;
const names = ["tasks", "invoices", "clinic", "shop", "admissions"];
for (const [law, fault] of by) {
  const look = (limits: typeof QUICK) =>
    names.filter((n) =>
      check(load(`defs/${n}.json`), { faults: [fault], limits }).found.some((f) => f.law === law),
    );
  let hits = look({ ...QUICK, ms: 5000 }),
    at = "quick";
  if (!hits.length) {
    at = "full";
    hits = look({ ...FULL, states: 100000 });
  }
  if (!hits.length) bad++;
  console.log(
    `${hits.length ? `fails as it must (${at})` : "DID NOT NOTICE"}  ${LAWS[law]}  <-  ${fault}: ${hits.join(", ")}`,
  );
}
for (const [law, n, id] of [
  ["posted", "invoices", "I1"],
  ["finish", "tasks", "T1"],
  ["version", "tasks", "T5"],
  ["holder", "admissions", "A7"],
  ["dead", "shop", "S4"],
] as [Law, string, string][]) {
  const d = load(`defs/${n}.json`),
    p = PLANTS[n].find((x) => x.id === id)!,
    before = p.live ? load(`defs/${n}.json`) : undefined;
  p.edit(d);
  const hit = check(d, { before, limits: { ...QUICK, ms: 5000 } }).found.some((f) => f.law === law);
  if (!hit) bad++;
  console.log(`${hit ? "fails as it must" : "DID NOT NOTICE"}  ${LAWS[law]}  <-  definition ${id}`);
}
process.exitCode = bad ? 1 : 0;
