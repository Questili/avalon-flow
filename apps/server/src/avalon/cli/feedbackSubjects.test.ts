import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Command from "effect/cli/Command";

import { makeCli } from "../../binCli.ts";
import { resolveFeedbackSubject } from "../../feedback/FeedbackReport.ts";
import { AVALON_CLI_COMMANDS } from "./feedbackSubjects.ts";

const listedPaths = (command: Command.Command.Any, path: string): ReadonlyArray<string> => [
  path,
  ...command.subcommands.flatMap((group) =>
    group.commands
      .filter((child) => !child.unlisted)
      .flatMap((child) => listedPaths(child, `${path} ${child.name}`)),
  ),
];

it.effect("every listed t3 avalon command is a feedback subject", () =>
  Effect.gen(function* () {
    const avalonPaths = listedPaths(yield* makeCli({ cloudEnabled: true }), "t3").filter(
      (path) => path === "t3 avalon" || path.startsWith("t3 avalon "),
    );
    expect([...AVALON_CLI_COMMANDS].sort()).toEqual([...avalonPaths].sort());
    for (const path of avalonPaths) expect(resolveFeedbackSubject(path, [])).toBe(path);
  }),
);
