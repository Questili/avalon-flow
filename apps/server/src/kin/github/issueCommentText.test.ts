import { expect, it } from "vite-plus/test";
import { issueCommentText } from "./issueCommentText.ts";

it.each([true, false])("issue comment length enforcement = %s", (limited) => {
  const repo = "example/work";
  const people = new Set<string>();
  const text = "Long finding. ".repeat(200);
  const result = issueCommentText(text, "Reviewer", repo, people, limited);
  if (limited) expect(result).toHaveProperty("refusal");
  else expect(result).toHaveProperty("body", expect.stringContaining(text.trim()));
  expect(
    issueCommentText("<b>Untrusted HTML</b>", "Reviewer", repo, people, limited),
  ).toHaveProperty("refusal");
});
