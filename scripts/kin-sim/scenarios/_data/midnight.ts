import { KinRecordDetail, KinWorkListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle, SimScenario } from "../../types.ts";

const title = "Midnight proof: finish the indigo swatches";
const at = "2030-11-02T06:57:00.000Z"; // November 1, 23:57 PDT.
const timeZone = "America/Los_Angeles";
const decode = Schema.decodeUnknownSync(KinRecordDetail);
const decodeWorkList = Schema.decodeUnknownSync(KinWorkListResult);
const row = (due: string) => `css:button[aria-label^="${title}."][aria-label*="${due}"]`;
const list = { open: true, text: title };

async function checkHost(sim: SimHandle, late: boolean) {
  const result = decodeWorkList(await sim.rpc("owner", "kin.work.list", list));
  const match = result.records.find((item) => item.title === title);
  if (!match || match.late !== late)
    throw new Error(`Actual host task late mismatch: expected ${late}, got ${match?.late}`);
  const record = decode(await sim.rpc("owner", "kin.work.get", { key: match.key }));
  if (record.late !== late) throw new Error("Task list and detail disagree about late");
  const overdue = decodeWorkList(await sim.rpc("owner", "kin.work.list", { ...list, late: true }));
  if (overdue.total !== (late ? 1 : 0))
    throw new Error(`Unexpected overdue count for the midnight task: ${overdue.total}`);
}

export default {
  id: "data.task-midnight",
  title: "One real task becomes overdue in the company's local calendar",
  covers: [],
  as: "owner",
  at,
  timeZone,
  locale: "en-US",
  open: { web: "tasks" },
  setup: async (sim) => {
    await sim.rpc("owner", "kin.triggers.setTimeZone", { timeZone });
    const task = decode(
      await sim.rpc("owner", "kin.work.create", {
        title,
        dueAt: "2030-11-02T06:59:59.999Z",
        dueAllDay: true,
        clientRequestId: "sim-time-midnight",
      }),
    );
    const before = decode(await sim.rpc("owner", "kin.work.get", { key: task.key }));
    if (before.late) throw new Error("The fixture is already late before midnight");
    await checkHost(sim, false);
  },
  settle: "idle",
  webProof: {
    before: [
      { do: "check", anchor: { target: row("Due today") } },
      { do: "check", anchor: { target: row("Due yesterday"), hidden: true } },
    ],
    steps: [{ do: "wait", target: "browser:fast-forward", ms: 240_000 }, { do: "reload" }],
    afterSteps: (sim) => checkHost(sim, true),
    witness: [
      { target: row("Due yesterday"), scroll: true },
      { target: "text:1 day late", within: row("Due yesterday") },
    ],
    exactPath: true,
  },
} satisfies SimScenario;
