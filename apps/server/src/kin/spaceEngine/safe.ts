// @ts-nocheck -- ported from the prototype; its owner removes this line before the engine merges.
/* oxlint-disable */
// safe.ts: harmless new versions of running Spaces. Anything found here that the correct definition doesn't also show is a false alarm.
import { check, FULL, QUICK } from "./check.ts";
import { load } from "./plants.ts";
const mode = process.argv[2] === "full" ? { ...FULL, states: 60000 } : QUICK,
  names = (
    process.argv[3] ?? "defs/tasks,defs/invoices,defs/clinic,defs/shop,defs/admissions"
  ).split(",");
for (const n of names) {
  const old = load(n + ".json"),
    base = new Set(check(old, { limits: mode }).found.map((f) => f.law + f.at));
  const changes: [string, (d: any) => void][] = [
    ["no change", () => {}],
    [
      "a new optional field",
      (d) => {
        const k = Object.keys(d.kinds)[0];
        d.kinds[k].fields.remark = { type: "text" };
      },
    ],
    [
      "a new kind",
      (d) => {
        d.kinds.notes_more = { title: "what", fields: { what: { type: "text", need: true } } };
      },
    ],
    [
      "a stricter message",
      (d) => {
        for (const k of Object.values(d.kinds) as any[])
          for (const r of Object.values(k.rules ?? {}) as any[]) r.say += " Please check.";
      },
    ],
  ];
  for (const [say, f] of changes) {
    const d = structuredClone(old);
    f(d);
    const r = check(d, { before: old, limits: mode }),
      fresh = r.found.filter((x) => !base.has(x.law + x.at));
    console.log(
      `${fresh.length ? "FALSE ALARM" : "clean      "} ${n}: ${say}, ${r.ms.total.toFixed(0)} ms, ${r.exercised.version} tried`,
    );
    for (const x of fresh) console.log("     ", x.law, x.at, x.why, "|", x.steps.join(" → "));
  }
}
