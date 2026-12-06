import type { SimHandle } from "../../types.ts";
import { readBrief } from "./doc-fixtures.ts";
import { button, tap, type } from "./support.ts";

const replacementGoal = "Patients can reserve or reschedule a clinic visit online.";

export async function resetGoal(sim: SimHandle) {
  const doc = await readBrief(sim);
  if (!doc.body.includes(replacementGoal)) return;
  const goal = doc.outline.find((section) => section.id === "goal");
  if (goal === undefined) throw new Error("The lifecycle brief needs its Goal section");
  await sim.rpc("owner", "kin.docs.editSection", {
    key: doc.key,
    section: goal.id,
    hash: goal.hash,
    text: "Patients book, move and cancel clinic appointments from their phone.",
    clientRequestId: "sim-docs-files-reset-goal-" + doc.latest.version,
  });
}

export const editGoal = [tap(button("Section actions")), tap("role:menuitem:Change this")] as const;
export const saveGoal = [
  ...editGoal,
  type("role:textbox:Changing Goal", replacementGoal),
  tap(button("Save")),
] as const;
export const exportPdf = [tap(button("Doc actions")), tap("role:menuitem:Export PDF")] as const;
export const fileBrief = [tap(button("Change"))] as const;
