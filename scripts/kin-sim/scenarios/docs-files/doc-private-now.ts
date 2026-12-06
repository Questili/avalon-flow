import { KinDocsListResult } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { pauseDocsRows } from "./doc-fixtures.ts";
import { rule, scenario } from "./support.ts";

const decodeList = Schema.decodeUnknownSync(KinDocsListResult);

export default scenario({
  id: "docs-files.doc-private-now",
  title: "A teammate opens a doc recently kept to owners",
  as: "teammate",
  covers: ["web.doc-page.notice-kin-docs-privatenow", "phone.doc.private-now"],
  open: { web: "docs?doc=D-10", phone: "Saved link to Lumen Grove booking app: brief" },
  setup: async (sim) => {
    const list = decodeList(await sim.rpc("teammate", "kin.docs.list", { acceptSlimLatest: true }));
    const docs = list.docs.filter((row) => row.key !== "D-10");
    await sim.setRules([
      pauseDocsRows,
      rule("kin.docs.list", {
        kind: "replace",
        value: { ...list, docs, total: docs.length, nextCursor: null },
      }),
      rule(
        "kin.docs.get",
        {
          kind: "fail",
          error: {
            _tag: "KinChatError",
            reason: "not_found",
            privateNow: { by: "Rhea" },
            message: "D-10 is private now: Rhea kept it to owners only.",
          },
        },
        { key: "D-10" },
      ),
    ]);
  },
  settle: { text: "This doc is private now" },
});
