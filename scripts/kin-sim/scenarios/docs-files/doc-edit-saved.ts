import { docPhone, docWeb, readBrief } from "./doc-fixtures.ts";
import { saveGoal } from "./doc-interactions.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-edit-saved",
  title: "Saving a section creates a version and confirms the edit",
  covers: ["web.doc-page.toast-success-kin-docs-saved", "phone.doc.saved"],
  open: { web: docWeb, phone: docPhone + " → Goal → Change this → change text → Save" },
  setup: async (sim) => {
    const doc = await readBrief(sim);
    if (!doc.body.includes("Patients can reserve or reschedule a clinic visit online.")) return;
    const goal = doc.outline.find((section) => section.id === "goal");
    if (goal === undefined) throw new Error("The lifecycle brief needs its Goal section");
    await sim.rpc("owner", "kin.docs.editSection", {
      key: doc.key,
      section: goal.id,
      hash: goal.hash,
      text: "Patients book, move and cancel clinic appointments from their phone.",
      clientRequestId: "sim-docs-files-reset-goal-" + doc.latest.version,
    });
  },
  steps: saveGoal,
  settle: { text: "partial=Saved as version" },
});
