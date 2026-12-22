import {
  AvalonChatError,
  AvalonOrgId,
  type AvalonGitHubAgents,
  type AvalonGitHubAppAccount,
  type AvalonGitHubInstant,
  type AvalonGitHubRepoSetInput,
  type AvalonGitHubStatus,
} from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";

import {
  createAvalonGitHubGuardActions,
  createAvalonGitHubLookActions,
  createAvalonGitHubRepoActions,
  AVALON_GITHUB_GUARD_COPY,
  avalonGitHubAccountRepos,
  avalonGitHubGuardAction,
  avalonGitHubGuardLine,
  avalonGitHubAccountRows,
  avalonGitHubAccountsHint,
  avalonGitHubAgentsView,
  avalonGitHubAppCreatePath,
  avalonGitHubInstantRow,
  avalonGitHubRow,
  avalonGitHubSheet,
  avalonGitHubTriageAction,
  avalonGitHubTriageLine,
} from "./avalonGitHub.ts";

const base: AvalonGitHubStatus = {
  orgId: AvalonOrgId.make("org"),
  account: null,
  signIn: null,
  failed: null,
};
const account = { login: "invented-owner", orgs: [], scopes: ["repo"], problem: null };

describe("avalonGitHubRow", () => {
  it("says what the owner can do in each state", () => {
    expect(avalonGitHubRow(base).action).toBe("connect");
    expect(avalonGitHubRow({ ...base, failed: "The code expired." }).detail).toBe(
      "The code expired.",
    );
    expect(
      avalonGitHubRow({
        ...base,
        signIn: { code: "AB12-CD34", url: "https://github.com/login/device", expiresAt: 1 },
      }).action,
    ).toBe("waiting");
    expect(avalonGitHubRow({ ...base, account }).detail).toBe("Connected as invented-owner.");
    expect(
      avalonGitHubRow({ ...base, account: { ...account, orgs: ["a", "b", "c", "d"] } }).detail,
    ).toBe("Connected as invented-owner. Reaches a, b and 2 more.");
    const lost = avalonGitHubRow({
      ...base,
      account: { ...account, problem: "GitHub no longer accepts this login." },
    });
    expect([lost.action, lost.tone, lost.detail]).toEqual([
      "reconnect",
      "error",
      "GitHub no longer accepts this login.",
    ]);
  });

  it("keeps a login that needs reconnecting on the sheet's first step", () => {
    expect(avalonGitHubSheet({ ...base, account: { ...account, problem: "lost" } }).step).toBe(
      "start",
    );
    expect(avalonGitHubSheet({ ...base, account }).step).toBe("done");
  });
});

describe("avalonGitHubAgentsView", () => {
  const app = {
    as: "app" as const,
    appName: "Invented Avalon",
    botLogin: "invented-avalon[bot]",
    installUrl: "https://github.com/apps/invented-avalon/installations/new",
    problem: null,
    watched: 5,
    installed: 3,
    without: ["acme/site", "acme/tools"],
    ownerUses: [],
  };
  const now = Date.UTC(2026, 10, 17, 12);

  it("says truthfully who agents work as, and where the App is missing", () => {
    const partly = avalonGitHubAgentsView(app, "invented-owner", now);
    expect(partly.headline).toBe(
      "Agents work on GitHub as Invented Avalon on 3 of 5 watched repos.",
    );
    expect(partly.detail).toMatch(
      /^On acme\/site and acme\/tools, their work goes out as you \(invented-owner\)\./,
    );
    expect(partly.installUrl).toBe(app.installUrl);
    expect(avalonGitHubAgentsView({ ...app, installed: 5, without: [] }, null, now).headline).toBe(
      "Agents work on GitHub as Invented Avalon on all 5 watched repos.",
    );
    const nowhere = avalonGitHubAgentsView(
      { ...app, installed: 0, without: ["a/b"] },
      "invented-owner",
      now,
    );
    expect(nowhere.headline).toBe(
      "Invented Avalon isn't installed on any watched repo yet, so agents work there as you (invented-owner).",
    );
    expect(nowhere.detail).not.toMatch(/show the App as the author\./);
    // The live shape: the App reaches only the memory repo, which Avalon doesn't watch.
    expect(
      avalonGitHubAgentsView({ ...app, installed: 0, elsewhere: 1 }, "invented-owner", now)
        .headline,
    ).toBe(
      "Invented Avalon works only on 1 repo Avalon Flow doesn't watch, so on watched repos agents work as you (invented-owner).",
    );
    expect(nowhere.detail).toMatch(
      /^Their commits, pull requests and reviews there carry your name/,
    );
    const none = avalonGitHubAgentsView(
      { as: "owner", problem: null, watched: 5, installed: 0, without: [], ownerUses: [] },
      "invented-owner",
      now,
    );
    expect([none.headline, none.installUrl]).toEqual([
      "Agents work on GitHub as you (invented-owner).",
      null,
    ]);
  });

  it("offers Disconnect for an App made in Avalon or adopted from the host, and Create only when there is none", () => {
    const made = avalonGitHubAgentsView(
      {
        ...app,
        setUp: {
          source: "avalon",
          name: "Invented Avalon",
          at: now,
          by: "Owner",
          settingsUrl: "https://github.com/settings/apps/invented-avalon",
        },
      },
      null,
      now,
    );
    expect([made.canCreate, made.disconnect?.settingsUrl]).toEqual([
      false,
      "https://github.com/settings/apps/invented-avalon",
    ]);
    expect(made.setUpLine).toMatch(/^Invented Avalon, set up in Avalon Flow by Owner on /);
    const adopted = avalonGitHubAgentsView(
      {
        ...app,
        setUp: {
          source: "avalon",
          name: "Invented Avalon",
          at: null,
          by: null,
          settingsUrl: "https://github.com/settings/apps/invented-avalon",
        },
      },
      null,
      now,
    );
    expect([adopted.canCreate, adopted.disconnect, adopted.setUpLine]).toEqual([
      false,
      { name: "Invented Avalon", settingsUrl: "https://github.com/settings/apps/invented-avalon" },
      "Invented Avalon, set up earlier.",
    ]);
    const none = avalonGitHubAgentsView(
      {
        as: "owner",
        problem: null,
        watched: 1,
        installed: 0,
        without: [],
        ownerUses: [],
        canCreate: true,
      },
      null,
      now,
    );
    expect([none.canCreate, none.disconnect]).toEqual([true, null]);
    expect(
      avalonGitHubAppCreatePath(
        { path: "/api/avalon/github-app/new?state=s", name: "Avalon for X" },
        " A&B ",
      ),
    ).toBe("/api/avalon/github-app/new?state=s&name=A%26B");
  });

  it("lists what agents did as the owner, newest first", () => {
    const view = avalonGitHubAgentsView(
      {
        ...app,
        ownerUses: [
          { at: now - 2 * 3_600_000, agent: "Tech lead", repo: "acme/site", command: "git push" },
          { at: now - 86_400_000, agent: null, repo: null, command: "gh repo list" },
        ],
      },
      null,
      now,
    );
    expect(view.uses.map((use) => [use.line, use.command])).toEqual([
      ["Tech lead on acme/site, 2 h ago", "git push"],
      ["An agent, 1 d ago", "gh repo list"],
    ]);
  });
});

describe("avalonGitHubAccountRows", () => {
  const row: AvalonGitHubAppAccount = {
    account: "invented-owner",
    organisation: false,
    watched: 48,
    covered: 0,
    installation: "selected",
    settingsUrl: "https://github.com/settings/installations/8",
    installUrl: null,
    canManage: true,
    installable: true,
  };
  const org: AvalonGitHubAppAccount = {
    ...row,
    account: "invented-co",
    organisation: true,
    watched: 12,
    installation: "none",
    settingsUrl: null,
    installUrl:
      "https://github.com/apps/invented-avalon/installations/new/permissions?target_id=7001",
  };
  const agents = {
    as: "app" as const,
    appName: "Invented Avalon",
    installUrl: "https://github.com/apps/invented-avalon/installations/new",
    problem: null,
    watched: 60,
    installed: 0,
    without: [],
    ownerUses: [],
    appOwner: "Invented-Owner",
    appSettingsUrl: "https://github.com/settings/apps/invented-avalon",
  };
  const shown = (accounts: ReadonlyArray<AvalonGitHubAppAccount>) =>
    avalonGitHubAccountRows({ ...agents, accounts }).map((entry) => [
      entry.label,
      entry.detail,
      entry.action === null ? null : `${entry.action.label} -> ${entry.action.url}`,
    ]);

  it("gives the user's selected-but-empty account and the uninstalled organisation one link each", () => {
    const rows = avalonGitHubAccountRows({ ...agents, accounts: [row, org] });
    expect(shown([row, org])).toEqual([
      [
        "Only selected repositories (0 of 48 watched)",
        "Agents work as you on its 48 watched repos.",
        "Switch to all repositories -> https://github.com/settings/installations/8",
      ],
      [
        "Not installed",
        "Agents work as you on its 12 watched repos.",
        `Install on all repositories -> ${org.installUrl}`,
      ],
    ]);
    expect(avalonGitHubAccountsHint(rows)).toBe(
      "On GitHub, choose All repositories, then confirm. New repos are covered too.",
    );
    expect(rows.map((entry) => entry.pickable)).toEqual([true, false]);
    expect(
      avalonGitHubAccountRows({ ...agents, accounts: [{ ...row, canManage: false }] })[0]?.pickable,
    ).toBe(false);
    // With rows, GitHub's generic install page is not offered as well.
    expect(
      avalonGitHubAgentsView({ ...agents, accounts: [row, org] }, null, 0).installUrl,
    ).toBeNull();
  });

  it("says the truth for all, some, suspended, not an owner, a private App, and unknown accounts", () => {
    const all = avalonGitHubAccountRows({
      ...agents,
      accounts: [{ ...row, installation: "all", covered: 48 }],
    });
    expect([all[0]?.label, all[0]?.detail, all[0]?.action]).toEqual([
      "All repositories",
      "Covers its 48 watched repos, and new ones.",
      null,
    ]);
    expect(avalonGitHubAccountsHint(all)).toBeNull();
    expect(shown([{ ...row, elsewhere: 1 }])[0]?.slice(0, 2)).toEqual([
      "Only selected repositories (0 of 48 watched)",
      "Works on 1 repo Avalon Flow doesn't watch. Agents work as you on its 48 watched repos.",
    ]);
    expect(shown([{ ...row, covered: 40 }])[0]?.[0]).toBe(
      "Only selected repositories (40 of 48 watched)",
    );
    expect(shown([{ ...row, covered: 48 }])[0]?.[1]).toBe(
      "Covers every watched repo here, but not repos made later.",
    );
    expect(
      shown([{ ...org, installation: "suspended", settingsUrl: "https://github.com/x" }]),
    ).toEqual([
      [
        "Suspended",
        "Invented Avalon is suspended here, so agents work as you on its 12 watched repos until it is unsuspended on GitHub.",
        "Open on GitHub -> https://github.com/x",
      ],
    ]);
    expect(shown([{ ...org, canManage: false }])).toEqual([
      [
        "Not installed",
        "Only an owner of invented-co can install Invented Avalon. GitHub sends them your request; this row changes once one of them installs it.",
        `Ask an owner of invented-co -> ${org.installUrl}`,
      ],
    ]);
    expect(
      shown([{ ...row, organisation: true, account: "invented-co", canManage: false }]),
    ).toEqual([
      [
        "Only selected repositories (0 of 48 watched)",
        "Agents work as you on its 48 watched repos. Only an owner of invented-co can change this on GitHub.",
        null,
      ],
    ]);
    expect(shown([{ ...org, canManage: null }])[0]?.[1]).toBe(
      "Agents work as you on its 12 watched repos. If you don't own invented-co, GitHub sends your request to its owners instead.",
    );
    expect(shown([{ ...org, installable: false }])).toEqual([
      [
        "Not installed",
        "Invented Avalon is private to Invented-Owner, so GitHub can't install it on invented-co and agents work as you here. On GitHub, open the App's settings → Advanced, then choose Make public. Then come back and choose Check again.",
        "Open Advanced on GitHub -> https://github.com/settings/apps/invented-avalon/advanced",
      ],
    ]);
    // Only the private App's row offers Check again beside its link.
    expect(
      avalonGitHubAccountRows({
        ...agents,
        accounts: [row, org, { ...org, installable: false }],
      }).map((entry) => entry.checkAgain === true),
    ).toEqual([false, false, true]);
    const { accounts: _accounts, ...unknown } = { ...agents, accounts: undefined };
    expect(avalonGitHubAccountRows(unknown)).toEqual([]);
    expect(avalonGitHubAgentsView(unknown, null, 0).installUrl).toBe(agents.installUrl);
  });
});

describe("createAvalonGitHubLookActions", () => {
  it("says nothing once Avalon asked GitHub again, and says so in words when it waited", async () => {
    const look = (looked: boolean) =>
      createAvalonGitHubLookActions({
        orgId: AvalonOrgId.make("org"),
        look: async () => AsyncResult.success({ looked }),
        refresh: () => {},
      }).look();
    expect(await look(true)).toBeNull();
    expect(await look(false)).toBe(
      "Avalon Flow looked a moment ago. Try again in a couple of minutes.",
    );
  });
});

describe("avalonGitHubInstantRow", () => {
  const agents: AvalonGitHubAgents = {
    as: "app",
    appName: "Invented Avalon",
    problem: null,
    watched: 4,
    installed: 4,
    without: [],
    ownerUses: [],
  };
  const now = Date.parse("2026-03-02T10:00:00Z");
  const settingsUrl = "https://github.com/settings/apps/invented-avalon/permissions";
  const instant = (
    state: AvalonGitHubInstant["state"],
    more: Partial<AvalonGitHubInstant> = {},
  ) => ({
    ...agents,
    instant: { state, missing: [], settingsUrl, last: null, ...more },
  });

  it.each([
    ["absent", agents, null],
    [
      "on, never heard",
      instant("on"),
      [
        "ok",
        "At once",
        "GitHub tells Avalon Flow the moment something happens on your repos.",
        null,
      ],
    ],
    [
      "on, last heard",
      instant("on", { last: { at: "2026-03-02T09:57:00Z", ok: true } }),
      [
        "ok",
        "At once",
        "GitHub tells Avalon Flow the moment something happens on your repos. Last heard 3 min ago.",
        null,
      ],
    ],
    [
      "on, last failed",
      instant("on", { last: { at: "2026-03-02T09:57:00Z", ok: false } }),
      [
        "attention",
        "At once",
        "GitHub tells Avalon Flow the moment something happens on your repos. GitHub's last message, 3 min ago, didn't get through.",
        null,
      ],
    ],
    [
      "events",
      instant("events", { missing: ["Pull request", "Issue comment", "Check suite"] }),
      [
        "attention",
        "Events to tick",
        `On GitHub, tick "Pull request", "Issue comment" and "Check suite" under Subscribe to events on the App's Permissions & events page. Also make sure Active is ticked under Webhook on the App's General page: GitHub doesn't let Avalon Flow check that. Until then Avalon Flow checks GitHub every minute, so nothing is missed.`,
        `Open Permissions & events -> ${settingsUrl}`,
      ],
    ],
    [
      "events, no settings page",
      instant("events", { missing: ["Issues"], settingsUrl: null }),
      [
        "attention",
        "Events to tick",
        `On GitHub, tick "Issues" under Subscribe to events on the App's Permissions & events page. Also make sure Active is ticked under Webhook on the App's General page: GitHub doesn't let Avalon Flow check that. Until then Avalon Flow checks GitHub every minute, so nothing is missed.`,
        null,
      ],
    ],
    [
      "address",
      instant("address"),
      [
        "muted",
        "Every minute",
        "This Avalon Flow has no public address, so GitHub can't reach it. Avalon Flow checks GitHub every minute instead.",
        null,
      ],
    ],
    [
      "error",
      instant("error"),
      [
        "attention",
        "Every minute",
        "Avalon Flow couldn't set up GitHub to tell it at once. Avalon Flow keeps checking GitHub every minute instead.",
        null,
      ],
    ],
    [
      "error, the App's events going to another address",
      instant("error", { elsewhere: true }),
      [
        "attention",
        "Every minute",
        "This App already sends its events to another address, so Avalon Flow left it as it is. Avalon Flow keeps checking GitHub every minute.",
        null,
      ],
    ],
    [
      "offered, for an App Avalon didn't make",
      { ...agents, instantOffer: true },
      [
        "muted",
        "Every minute",
        "Avalon Flow didn't make this GitHub App, so it hasn't touched the App's webhook. Avalon Flow can set the webhook so GitHub tells it the moment something happens. If the App already sends its events somewhere else, Avalon Flow leaves it as it is.",
        null,
      ],
    ],
  ] as const)("%s", (_name, input, expected) => {
    const row = avalonGitHubInstantRow(input, now);
    expect(row?.offer === true).toBe(input.instantOffer === true);
    expect(
      row === null
        ? null
        : [
            row.tone,
            row.label,
            row.detail,
            row.action === null ? null : `${row.action.label} -> ${row.action.url}`,
          ],
    ).toEqual(expected);
    if (row !== null) expect(row.title).toBe("How fast Avalon Flow hears from GitHub");
  });
});

describe("avalonGitHubAccountRepos", () => {
  it("lists one account's watched repos, found by name", () => {
    const repo = (name: string, watched = true) => ({
      repo: name,
      watched,
      fork: false,
      mentions: false,
    });
    const repos = [
      repo("invented-owner/blog"),
      repo("invented-owner/notes"),
      repo("invented-owner/old", false),
      repo("invented-co/site"),
      repo("invented-owner-two/x"),
    ];
    expect(
      avalonGitHubAccountRepos(repos, "Invented-Owner", "").map((entry) => entry.repo),
    ).toEqual(["invented-owner/blog", "invented-owner/notes"]);
    expect(
      avalonGitHubAccountRepos(repos, "invented-owner", " NOT").map((entry) => entry.repo),
    ).toEqual(["invented-owner/notes"]);
  });
});

describe("protecting a repo's main branch from Avalon's App", () => {
  it("says each watched row's state, unknown with its reason, and offers only Avalon's own protection to remove", () => {
    const rows = [
      [{ state: "open", branch: "main", byAvalon: false }, "app"],
      [{ state: "open", branch: "main", byAvalon: false }, "owner"],
      [{ state: "open", branch: "main", byAvalon: false }, undefined],
      // A required review alone: the App merges once someone approves, so Protect stays.
      [{ state: "open", branch: "main", byAvalon: false, needsReview: true }, "app"],
      [{ state: "open", branch: "trunk", byAvalon: false, needsReview: true }, "owner"],
      // Avalon's ruleset, edited on GitHub to let the App through: Protect makes it again.
      [{ state: "open", branch: "main", byAvalon: true, needsReview: true }, "app"],
      [{ state: "protected", branch: "main", byAvalon: true }, "app"],
      [{ state: "protected", branch: "trunk", byAvalon: false }, "owner"],
      [{ state: "unknown", branch: "main", byAvalon: false, problem: "plan" }, "owner"],
      [{ state: "unknown", branch: "main", byAvalon: false, problem: "no_admin" }, "owner"],
      [{ state: "unknown", branch: "main", byAvalon: false, problem: "no_access" }, "owner"],
      [{ state: "unknown", branch: "main", byAvalon: false, problem: "unreachable" }, "app"],
      [{ state: "unknown", branch: "trunk", byAvalon: false, problem: "no_branch" }, "app"],
      [{ state: "unknown", branch: "main", byAvalon: false, problem: "refused" }, "owner"],
      [{ state: "unknown", branch: "main", byAvalon: false }, "owner"],
      [undefined, "owner"],
    ] as const;
    expect(
      rows.map(([guard, agentsAs]) => [
        avalonGitHubGuardLine({ watched: true, agentsAs, guard }),
        avalonGitHubGuardAction(guard),
      ]),
    ).toEqual([
      ["main unprotected: Avalon Flow's App can change it", "protect"],
      ["main unprotected; the App isn't on this repo", "protect"],
      ["main unprotected; the App isn't on this repo", "protect"],
      ["main needs a review, but Avalon Flow's App can merge once approved", "protect"],
      ["trunk needs a review; the App isn't on this repo", "protect"],
      ["main needs a review, but Avalon Flow's App can merge once approved", "protect"],
      ["Avalon Flow protects main", "remove"],
      ["Your rules protect trunk", null],
      ["GitHub's plan offers no protection for main here", null],
      ["main protection unknown: it takes admin on this repo", null],
      ["main protection unknown: GitHub hides its rules from your login", null],
      ["main protection unknown: Avalon Flow couldn't reach GitHub", null],
      ["No trunk branch yet: the repo is empty", null],
      ["main protection unknown: GitHub didn't say", null],
      ["main protection unknown: GitHub didn't say", null],
      ["Main branch not checked yet", null],
    ]);
    // Avalon never reads a repo it doesn't watch, so its row says nothing of it.
    expect(
      avalonGitHubGuardLine({
        watched: false,
        agentsAs: "owner",
        guard: { state: "open", branch: "main", byAvalon: false },
      }),
    ).toBeNull();
    // One count for open and review-only branches, true whether or not the App is on the repo.
    expect(AVALON_GITHUB_GUARD_COPY.open(1)).toBe(
      "1 watched repo has a main branch that isn't closed to Avalon Flow's App.",
    );
    expect(AVALON_GITHUB_GUARD_COPY.open(3)).toBe(
      "3 watched repos have main branches that aren't closed to Avalon Flow's App.",
    );
  });

  it("Protect all says how many worked and names each one that didn't, and why", async () => {
    const protect = createAvalonGitHubGuardActions({
      orgId: AvalonOrgId.make("org"),
      set: async () =>
        AsyncResult.success({
          changed: 2,
          failed: [
            { repo: "invented-owner/private", problem: "plan" as const, said: null },
            { repo: "invented-co/shared", problem: "no_admin" as const, said: null },
          ],
        }),
      refresh: () => {},
    });
    expect(
      await protect(["a/1", "a/2", "invented-owner/private", "invented-co/shared"], true, true),
    ).toEqual({
      summary: "Protected 2 of 4. Not protected:",
      problems: [
        "invented-owner/private: GitHub offers no protection on this repo with its plan. Make it public or upgrade on GitHub.",
        "invented-co/shared: GitHub takes this only from an admin of the repo, and your login isn't one.",
      ],
    });
  });
});

describe("replying to new issues per repo", () => {
  it("shows the control only for watched repos with triage and permission, and notes when off", () => {
    const cases = [
      [{ watched: true, triage: true }, true],
      [{ watched: true, triage: false }, true],
      [{ watched: true, triage: undefined }, true],
      [{ watched: true, triage: true }, false],
      [{ watched: true, triage: false }, false],
      [{ watched: false, triage: true }, true],
      [{ watched: false, triage: false }, true],
    ] as const;
    expect(
      cases.map(([repo, canChange]) => [
        avalonGitHubTriageAction(repo, canChange),
        avalonGitHubTriageLine(repo),
      ]),
    ).toEqual([
      ["stop", null],
      ["start", "New issues get no reply"],
      [null, null],
      [null, null],
      [null, "New issues get no reply"],
      [null, null],
      [null, null],
    ]);
  });

  it("sends { repo, triage }, refreshes, and surfaces refusal text", async () => {
    const sent: Array<AvalonGitHubRepoSetInput> = [];
    let refreshed = 0;
    const repo = {
      repo: "ambermill/app",
      watched: true,
      fork: false,
      mentions: false,
      triage: true,
    };
    const actions = createAvalonGitHubRepoActions({
      orgId: AvalonOrgId.make("org"),
      set: async (input) => {
        sent.push(input);
        return AsyncResult.success({ repos: [] });
      },
      refresh: () => {
        refreshed += 1;
      },
    });
    expect(await actions.triage(repo, false)).toEqual({ ok: true });
    expect(await actions.triage({ ...repo, triage: false }, true)).toEqual({ ok: true });
    expect(sent).toEqual([
      { orgId: AvalonOrgId.make("org"), repo: "ambermill/app", triage: false },
      { orgId: AvalonOrgId.make("org"), repo: "ambermill/app", triage: true },
    ]);
    expect(refreshed).toBe(2);

    const refused = createAvalonGitHubRepoActions({
      orgId: AvalonOrgId.make("org"),
      set: async () =>
        AsyncResult.failure(
          Cause.fail(
            new AvalonChatError({
              reason: "not_allowed",
              message: "Only the owner can change this.",
            }),
          ),
        ),
      refresh: () => {},
    });
    expect(await refused.triage(repo, false)).toEqual({
      ok: false,
      problem: "Only the owner can change this.",
    });
  });
});
