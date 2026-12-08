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

it("refuses unlisted @mentions by name instead of rewriting them, and keeps outsider bans", () => {
  const repo = "example/work";
  const people = new Set(["mallory"]);

  const unlisted = issueCommentText(
    "Thanks @mallory, ask @arjun-gh and @example/ops.",
    "Reviewer",
    repo,
    people,
    true,
  );
  expect(unlisted).toStrictEqual({
    refusal:
      "Avalon Flow does not mention @arjun-gh, @example/ops in a public triage comment; reword without the @mention. Nothing was posted.",
  });

  const obfuscated = issueCommentText(
    String.raw`Thanks \@rhea-tidewater for the report.`,
    "Reviewer",
    repo,
    people,
    true,
  );
  expect(obfuscated).toStrictEqual({
    refusal:
      "Avalon Flow does not mention @rhea-tidewater in a public triage comment; reword without the @mention. Nothing was posted.",
  });

  const allowed = issueCommentText(
    "Thanks @mallory, see `@arjun-gh`.",
    "Reviewer",
    repo,
    people,
    true,
  );
  expect(allowed).toHaveProperty(
    "body",
    expect.stringContaining("Thanks @mallory, see `@arjun-gh`."),
  );
  expect(allowed).not.toHaveProperty("notes");

  expect(
    issueCommentText("[Report](https://example.org/phish)", "Reviewer", repo, people, true),
  ).toStrictEqual({
    refusal: "Avalon Flow posts links only into example/work on GitHub.",
  });
  expect(
    issueCommentText(
      "![Img](https://github.com/example/work/blob/main/a.png)",
      "Reviewer",
      repo,
      people,
      true,
    ),
  ).toStrictEqual({
    refusal: "Avalon Flow does not post images.",
  });
  expect(issueCommentText("Note.\n/close", "Reviewer", repo, people, true)).toStrictEqual({
    refusal: "Avalon Flow does not post lines starting with /.",
  });

  const insider = issueCommentText(
    "See https://example.org and ask @arjun-gh.",
    "Reviewer",
    repo,
    undefined,
    true,
  );
  expect(insider).toHaveProperty(
    "body",
    expect.stringContaining("See https://example.org and ask @arjun-gh."),
  );
});
