import { ORG } from "../../../kin-verify/instance.ts";
import { answer, tap } from "./fixtures.ts";

export const openGitHub = tap("Open: GitHub");
export const openRepos = (n: number) => tap(`Show repos (${n})`);

export function githubWatching(repos: number, problem: string | null = null, open = 0) {
  return answer("kin.github.connect.status", {
    orgId: ORG,
    account: { login: "ambermill-paper", orgs: ["paper-catalogue"], scopes: [], problem: null },
    signIn: null,
    failed: null,
    watch: { repos, checkedAt: null, handledToday: 0, problem, open },
  });
}

export function githubRepos(count: number) {
  return answer("kin.github.repos", {
    repos: Array.from({ length: count }, (_, n) => ({
      repo: `paper-catalogue/archive-edition-${n + 1}`,
      watched: n !== 0,
      fork: n === 0,
      mentions: false,
      agentsAs: "owner",
    })),
  });
}
