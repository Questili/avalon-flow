import type { KinGitHubAgents, KinGitHubRepo } from "@t3tools/contracts";
import { ORG } from "../../../kin-verify/instance.ts";
import { answer, tap } from "./fixtures.ts";

export const openGitHub = tap("Open: GitHub");
export const openRepos = (n: number) => tap(`Show repos (${n})`);

export function githubWatching(
  repos: number,
  problem: string | null = null,
  open = 0,
  agents?: KinGitHubAgents,
) {
  return answer("kin.github.connect.status", {
    orgId: ORG,
    account: { login: "ambermill-paper", orgs: ["paper-catalogue"], scopes: [], problem: null },
    signIn: null,
    failed: null,
    watch: { repos, checkedAt: null, handledToday: 0, problem, open },
    ...(agents === undefined ? {} : { agents }),
  });
}

export function githubRepos(count: number, attributes?: (index: number) => Partial<KinGitHubRepo>) {
  return answer("kin.github.repos", {
    repos: Array.from({ length: count }, (_, n) => ({
      repo: `paper-catalogue/archive-edition-${n + 1}`,
      watched: n !== 0,
      fork: n === 0,
      mentions: false,
      agentsAs: "owner",
      ...attributes?.(n),
    })),
  });
}

export const gitHubApp = {
  as: "app",
  appName: "Ambermill Paper Desk",
  problem: null,
  watched: 12,
  installed: 1,
  without: ["paper-catalogue/archive-edition-2"],
  ownerUses: [],
  accounts: [
    {
      account: "paper-catalogue",
      organisation: true,
      watched: 12,
      covered: 1,
      installation: "selected",
      settingsUrl: "https://code.paper.example/install/desk",
      installUrl: null,
      canManage: true,
      installable: true,
    },
  ],
  setUp: {
    source: "kin",
    name: "Ambermill Paper Desk",
    at: null,
    by: null,
    settingsUrl: "https://code.paper.example/apps/desk",
  },
} satisfies KinGitHubAgents;

export const githubAccount = githubWatching(12, null, 0, gitHubApp);
export const chooseAppRepos = tap("Choose repos (12)");
export const appRepos = githubRepos(12, (index) => ({
  watched: true,
  agentsAs: index === 0 ? "app" : "owner",
}));
export const githubMayCreateApp = githubWatching(0, null, 0, {
  as: "owner",
  canCreate: true,
  problem: null,
  watched: 0,
  installed: 0,
  without: [],
  ownerUses: [],
});
export const createApp = tap("Create Avalon Flow's GitHub App");

export const githubOffer = githubWatching(12, null, 0, { ...gitHubApp, instantOffer: true });
export const githubCheckAgain = githubWatching(12, null, 0, {
  ...gitHubApp,
  accounts: gitHubApp.accounts.map((row) => ({
    ...row,
    installation: "none",
    installable: false,
    covered: 0,
  })),
  installed: 0,
});
export const githubBeforeSignIn = {
  ...answer("kin.github.connect.status", {
    orgId: ORG,
    account: null,
    signIn: null,
    failed: null,
  }),
  id: "fixture.settings.github-before-sign-in",
  times: 1,
};
export const protectiveRepos = githubRepos(2, () => ({
  watched: true,
  fork: false,
  agentsAs: "app",
  guard: { state: "open", branch: "main", byKin: false },
}));
