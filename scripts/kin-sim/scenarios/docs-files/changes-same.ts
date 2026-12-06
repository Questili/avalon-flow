import { docPhone, docWeb, readBrief, reviseBrief } from "./doc-fixtures.ts";
import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.changes-same",
  title: "Two versions with identical text",
  covers: [
    "web.doc-page.loading-patch-null",
    "web.doc-page.notice-notice",
    "phone.doc-changes.same",
  ],
  open: {
    web: docWeb + "&changes=2&from=2",
    phone: docPhone + " → compare version 2 with version 2",
  },
  setup: async (sim) => {
    await reviseBrief(sim);
    const { latest, key } = await readBrief(sim);
    if (latest.version === 2)
      await sim.rpc("owner", "kin.docs.restore", { key, version: 1, latest: 2 });
  },
  settle: { text: "Nothing changed" },
});
