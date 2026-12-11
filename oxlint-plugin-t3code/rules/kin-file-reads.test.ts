import { describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const rule = createOxlintRuleHarness("t3code/kin-file-reads", {
  filename: "apps/server/src/kin/work/Example.ts",
});

describe("t3code/kin-file-reads", () => {
  rule.valid(
    "allows a read through Files",
    "const shown = yield* visible(orgId, viewer, ids); const rows = sql`SELECT 1 FROM kin_records`;",
  );

  rule.valid("allows the table named outside a query", `const note = "kin_files";`);

  // The review's HARM 3: an asset route deciding a doc's file by its own rule.
  rule.invalid(
    "reports a raw read of file rows",
    "const rows = sql`SELECT file_id FROM kin_files WHERE org_id = ${orgId}`;",
  );

  rule.invalid(
    "reports a raw read of stored bytes",
    "const copy = files.own.sql`SELECT attachment_id FROM kin_file_copies WHERE sha256 = ${sha}`;",
  );
});
