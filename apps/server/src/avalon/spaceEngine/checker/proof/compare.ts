// compare.ts: what the slow search finds in a tiny definition, beside what the checker says about it.
import type { Def } from "../../lang.ts";
import type { CheckReport } from "../../types.ts";
import { yaml } from "../../yaml.ts";
import { fullCheck } from "../full.ts";
import type { Case } from "./cases.ts";
import drafted from "./examples.json" with { type: "json" };
import { reference, type Finding } from "./reference.ts";

/**
 * named: a problem at the fault's own place. on the card: only a notice, which an owner may tap past.
 * missed: the checker says "passed" and nothing about it. unfinished: it says it left something out, so it can't be
 * published. unnamed: it failed for some other reason.
 */
export type Verdict = "named" | "on the card" | "missed" | "unfinished" | "unnamed";
export type Compared = {
  readonly found: ReadonlyArray<Finding & { readonly verdict: Verdict }>;
  /** What the checker refuses that the slow search shows to be fine. */
  readonly falseAlarms: CheckReport["problems"];
  readonly report: CheckReport;
  readonly states: number;
};

type Examples = NonNullable<Def["examples"]>;
/** Each Space as its author would hand it in, with every example the checker asks for. */
export function spacesOf(one: Case): Def[] {
  const defs = one.spaces.map((text) => yaml(text) as unknown as Def);
  const last = defs.at(-1)!;
  const more = (drafted as Record<string, unknown>)[one.name] as Examples | undefined;
  last.examples = [
    ...((one.stories ? yaml(one.stories) : []) as unknown as Examples),
    ...(more ?? []),
  ];
  return defs;
}

export function compare(one: Case): Compared {
  const defs = spacesOf(one);
  const before = one.before?.map((text) => yaml(text) as unknown as Def) ?? [];
  const live = before.length ? reference(before, one.bounds).met : [];
  const { found, states } = reference(defs, one.bounds, live);
  const sources = (of: ReadonlyArray<Def>, version: number) =>
    of.map((d) => ({ space: d.space, version, body: JSON.stringify(d) }));
  const now = sources(defs, before.length ? 2 : 1);
  const report = fullCheck({
    sources: now,
    before: sources(before, 1),
    // The slow search knows the laws, not whether people can do their job, so that must stop nothing here.
    was: now,
    depth: "full",
  });
  const plain = (place: string) =>
    defs.reduce((at, d) => at.replace(`${d.space}: `, "").replace(`${d.space}__`, ""), place);
  const isAt = (place: string, f: Finding) => {
    const [a, b] = [`${plain(place)}.`, `${plain(f.at)}.`];
    return a.startsWith(b) || b.startsWith(a);
  };
  const verdict = (f: Finding): Verdict => {
    if (report.problems.some((p) => isAt(p.place, f))) return "named";
    const [, role = "", ...rest] = f.at.split(".");
    const isOnCard =
      f.at.startsWith("roles.") &&
      report.notices.some((n) => n.includes(role) && n.includes(rest.join(".")));
    if (isOnCard) return "on the card";
    if (report.result === "failed") return "unnamed";
    return report.result === "passed" ? "missed" : "unfinished";
  };
  return {
    found: found.map((f) => ({ ...f, verdict: verdict(f) })),
    falseAlarms: report.problems.filter((p) => !found.some((f) => isAt(p.place, f))),
    report,
    states,
  };
}

/** One word for the whole definition, the worst first. */
export function outcome({
  found,
  falseAlarms,
  report,
}: Compared): Verdict | "false alarm" | "right" {
  for (const worst of ["missed", "unnamed", "unfinished"] as const)
    if (found.some((f) => f.verdict === worst)) return worst;
  if (falseAlarms.length) return "false alarm";
  if (!found.length && report.result === "unfinished") return "unfinished";
  return found.some((f) => f.verdict === "on the card") ? "on the card" : "right";
}
