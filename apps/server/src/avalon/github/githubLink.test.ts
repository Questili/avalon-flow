import { assert, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { ReviewInput } from "./githubLink.ts";

const decodeReview = Schema.decodeSync(ReviewInput);

// The tool refused a review body over 30,000 characters, more than 50 line comments and a line
// comment over 4,000; GitHub's own documentation sets none of these, so GitHub's answer decides.
it("avalon_github_review takes a long review with many long line comments", () => {
  const decoded = decodeReview({
    repo: "invented-co/app",
    number: 12,
    body: "The dispatch report reads the wrong week. ".repeat(1_000),
    event: "COMMENT",
    comments: Array.from({ length: 60 }, (_, n) => ({
      path: "src/report.ts",
      line: n + 1,
      body: `Line ${n + 1}: ${"this reads the previous week. ".repeat(200)}`,
    })),
    sourceEventId: "event-1",
  });
  assert.isAbove(decoded.body!.length, 30_000);
  assert.lengthOf(decoded.comments!, 60);
  assert.isAbove(decoded.comments![0]!.body.length, 4_000);
});
