import type {
  AvalonGitHubAgents,
  AvalonGitHubRepo,
  AvalonGitHubStatus,
} from "@t3tools/contracts/avalonConnections";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonGitHubFindRepos,
  avalonGitHubRepoMarks,
  avalonGitHubSteps,
} from "./avalonGitHubView.ts";

const steps = (agents?: Partial<AvalonGitHubAgents>, account: object | null = null) =>
  avalonGitHubSteps({
    orgId: "org-1",
    account,
    signIn: null,
    failed: null,
    ...(agents === undefined
      ? {}
      : {
          agents: {
            problem: null,
            watched: 5,
            installed: 5,
            without: [],
            ownerUses: [],
            ...agents,
          },
        }),
  } as unknown as AvalonGitHubStatus).map((step) => `${step.key} ${step.state} ${step.word}`);

describe("GitHub's set-up checklist", () => {
  it("counts only what is in place, and stops at the first thing missing", () => {
    expect(steps()).toEqual(["account off Not connected"]);
    const rhea = { login: "rhea", orgs: [], problem: null };
    expect(steps({ as: "owner" }, rhea)).toEqual(["account done rhea", "app off None yet"]);
    expect(
      steps(
        {
          as: "app",
          appName: "Ambermill",
          installed: 3,
          instant: { state: "events", missing: ["Issues"], settingsUrl: null, last: null },
        },
        { ...rhea, problem: "GitHub stopped accepting it." },
      ),
    ).toEqual([
      "account failed Reconnect",
      "app done Ambermill",
      "installed attention 3 of 5 repos",
      "instant attention Events to tick",
    ]);
  });

  it("never calls instant events fine while GitHub's last message failed", () => {
    const instant = (ok: boolean) =>
      steps({
        as: "app",
        instant: {
          state: "on",
          missing: [],
          settingsUrl: null,
          last: { at: "2026-12-06T09:00:00Z", ok },
        },
      }).at(-1);
    expect(instant(true)).toBe("instant done At once");
    expect(instant(false)).toBe("instant attention Last one failed");
  });
});

describe("a repo's row", () => {
  const repo = (name: string, over: Partial<AvalonGitHubRepo> = {}): AvalonGitHubRepo => ({
    repo: name as AvalonGitHubRepo["repo"],
    watched: true,
    fork: false,
    mentions: false,
    ...over,
  });

  it("marks nothing on an unwatched repo, and no tap on protection that isn't Avalon's", () => {
    expect(avalonGitHubRepoMarks(repo("a/b", { watched: false, triage: true }))).toEqual({
      guard: null,
      reply: null,
    });
    const own = { state: "protected", branch: "main", byAvalon: false } as const;
    expect(avalonGitHubRepoMarks(repo("a/b", { guard: own, triage: false }))).toEqual({
      guard: { state: "protected", line: "Your rules protect main", action: null },
      reply: { on: false },
    });
  });

  it("finds by any part of the name, watched repos first", () => {
    const all = [repo("acme/notes", { watched: false }), repo("acme/site"), repo("zed/Site-old")];
    expect(avalonGitHubFindRepos(all, "").map((one) => one.repo)).toEqual([
      "acme/site",
      "zed/Site-old",
      "acme/notes",
    ]);
    expect(avalonGitHubFindRepos(all, " SITE ")).toHaveLength(2);
  });
});
