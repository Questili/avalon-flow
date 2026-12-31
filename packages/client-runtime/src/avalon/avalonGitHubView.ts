import type {
  AvalonGitHubRepo,
  AvalonGitHubRepoChoices,
  AvalonGitHubStatus,
} from "@t3tools/contracts/avalonConnections";
import { mSource, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import {
  AVALON_GITHUB_GUARD_COPY,
  avalonGitHubGuardAction,
  avalonGitHubGuardLine,
} from "./avalonGitHub.ts";

/** Settings → Connections → GitHub, drawn: the set-up checklist, what starts an agent, and repo rows. */
export const AVALON_GITHUB_VIEW_COPY = {
  checklist: msg("Set-up"),
  connectNotice: msg(
    "By default, Avalon Flow watches repos you can push to in your account and organizations. Agents can automatically post pull request reviews and issue replies under your GitHub name. Change this in Repos Avalon Flow watches.",
  ),
  /** Spelled out, so a screen reader reads each character. */
  codeLabel: (code: string, resolve: M = mSource) =>
    resolve(msg`Code ${{ code: code.split("").join(" ") }}`),
  copyAndOpen: msg("Copy code and open GitHub"),
  codeSteps: msg(
    "Paste it on GitHub and choose Authorize, for your organizations too. This updates by itself.",
  ),
  newCode: msg("Get a new code"),
  otherWays: msg("Other ways"),
  openOnly: msg("Open GitHub without copying"),
  copyFailed: msg("Couldn't copy the code. Copy or note it yourself, then open GitHub."),
  startsWhen: msg("An agent starts by itself on"),
  moreAbout: msg("What this means"),
  watch: (repo: string, resolve: M = mSource) => resolve(msg`Watch ${{ repo }}`),
  reply: (repo: string, resolve: M = mSource) => resolve(msg`Reply to new issues on ${{ repo }}`),
  protectTitle: (repo: string, resolve: M = mSource) => resolve(msg`Protect ${{ repo }}?`),
  removeTitle: (repo: string, resolve: M = mSource) =>
    resolve(msg`Remove Avalon Flow's protection from ${{ repo }}?`),
  removeDetail: msg(
    "Avalon Flow's App could change its main branch again. Protection you set up yourself stays.",
  ),
  legend: {
    watch: msg("Watched"),
    guard: msg("Main branch protected"),
    reply: msg("Replies to new issues"),
  },
  change: (repo: string, resolve: M = mSource) =>
    resolve(msg`Choose who handles ${{ repo }} and where its news goes`),
  handledBy: msg("Handled by"),
  newsGoes: msg("News goes to"),
  changeHandler: (repo: string, name: string, resolve: M = mSource) =>
    resolve(msg`${{ repo }}: handled by ${{ name }}. Change`),
  changeNews: (repo: string, news: string, resolve: M = mSource) =>
    resolve(msg`${{ repo }}: ${{ news }}. Change`),
} as const;

/** What starts an agent on a watched repo, each with an icon the client draws. */
export const AVALON_GITHUB_TRIGGERS = [
  { key: "pull_request", label: msg("A teammate's pull request") },
  { key: "call", label: msg("/avalon or an agent's name") },
  { key: "label", label: msg("The avalon label") },
  { key: "issue", label: msg("A new issue, with one reply") },
] as const;
export type AvalonGitHubTrigger = (typeof AVALON_GITHUB_TRIGGERS)[number]["key"];

export type AvalonGitHubStepState = "done" | "attention" | "failed" | "off";

export interface AvalonGitHubStep {
  readonly key: "account" | "app" | "installed" | "instant";
  readonly label: string;
  readonly state: AvalonGitHubStepState;
  /** A word or two on where it stands. */
  readonly word: string;
}

/** The four things that make GitHub work fully, in order. A server that says nothing of one omits it. */
export function avalonGitHubSteps(
  status: AvalonGitHubStatus,
  resolve: M = mSource,
): ReadonlyArray<AvalonGitHubStep> {
  const { account, agents } = status;
  const steps: Array<AvalonGitHubStep> = [
    {
      key: "account",
      label: resolve(msg("Account")),
      ...(account === null
        ? { state: "off", word: resolve(msg("Not connected")) }
        : account.problem !== null
          ? { state: "failed", word: resolve(msg("Reconnect")) }
          : { state: "done", word: account.login }),
    },
  ];
  if (agents === undefined) return steps;
  const app = agents.as === "app";
  steps.push({
    key: "app",
    label: resolve(msg({ context: "Avalon Flow's GitHub App" })`App`),
    ...(app
      ? { state: "done", word: agents.appName ?? resolve(msg("Working")) }
      : agents.problem !== null
        ? { state: "failed", word: resolve(msg("Not working")) }
        : { state: "off", word: resolve(msg("None yet")) }),
  });
  if (!app) return steps;
  steps.push({
    key: "installed",
    label: resolve(msg("Installed")),
    ...(agents.watched === 0
      ? { state: "off", word: resolve(msg("No repos yet")) }
      : {
          state: agents.installed >= agents.watched ? "done" : "attention",
          word: resolve(
            msg`${{ installed: agents.installed }} of ${{ watched: agents.watched }} repos`,
          ),
        }),
  });
  const instant = agents.instant;
  if (instant === undefined && agents.instantOffer !== true) return steps;
  const everyMinute = resolve(msg("Every minute"));
  steps.push({
    key: "instant",
    label: resolve(msg("Instant events")),
    ...(instant === undefined || instant.state === "address"
      ? { state: "off", word: everyMinute }
      : instant.state === "events"
        ? { state: "attention", word: resolve(msg("Events to tick")) }
        : instant.state === "error" || instant.last?.ok === false
          ? {
              state: "attention",
              word: instant.state === "error" ? everyMinute : resolve(msg("Last one failed")),
            }
          : { state: "done", word: resolve(msg("At once")) }),
  });
  return steps;
}

export interface AvalonGitHubRepoMarks {
  /** Its main branch, on a watched repo: the whole line, and what a tap may change. */
  readonly guard: {
    readonly state: "protected" | "open" | "unknown";
    readonly line: string;
    readonly action: "protect" | "remove" | null;
  } | null;
  /** Whether new issues get a reply; null where the server says nothing of it. */
  readonly reply: { readonly on: boolean } | null;
}

/** What one repo's row marks beside its watch: nothing on a repo nobody watches. */
export function avalonGitHubRepoMarks(repo: AvalonGitHubRepo): AvalonGitHubRepoMarks {
  const line = avalonGitHubGuardLine(repo);
  return {
    guard:
      line === null
        ? null
        : {
            state: repo.guard?.state ?? "unknown",
            line,
            action: avalonGitHubGuardAction(repo.guard),
          },
    reply: repo.watched && repo.triage !== undefined ? { on: repo.triage } : null,
  };
}

export interface AvalonGitHubRepoRoute {
  /** Its agent's name, then where the news goes, in words. */
  readonly name: string;
  readonly newsLine: string;
  readonly agents: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly agent: string;
  readonly news: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  readonly to: string;
}

/** Who handles a watched repo and where its news goes; null where the host doesn't say. */
export function avalonGitHubRepoRoute(
  repo: AvalonGitHubRepo,
  choices: AvalonGitHubRepoChoices | undefined,
  resolve: M = mSource,
): AvalonGitHubRepoRoute | null {
  const agent = choices?.agents.find((one) => one.agentId === repo.agentId);
  if (!repo.watched || choices === undefined || agent === undefined) return null;
  const chat = repo.notifyMode === "chat" ? (repo.notifyChatId ?? null) : null;
  const title = choices.chats.find((one) => one.chatId === chat)?.title;
  return {
    name: agent.name,
    newsLine:
      repo.notifyMode === "check_in"
        ? resolve(msg("News comes with check-ins"))
        : chat === null
          ? resolve(msg("News stays on GitHub"))
          : title === undefined
            ? resolve(msg("News goes to a chat you're not in"))
            : resolve(msg`News goes to ${{ chat: title }}`),
    agents: choices.agents.map((one) => ({ id: one.agentId, label: one.name })),
    agent: agent.agentId,
    news: [
      { id: "github_only", label: resolve(msg("GitHub only")) },
      { id: "check_in", label: resolve(msg("Its check-ins")) },
      ...choices.chats
        .filter((one) => one.agentIds.includes(agent.agentId))
        .map((one) => ({ id: one.chatId, label: one.title })),
    ],
    to: chat ?? (repo.notifyMode === "check_in" ? "check_in" : "github_only"),
  };
}

/** What is asked before a repo's protection changes, or null where a tap changes nothing. */
export function avalonGitHubGuardAsk(
  repo: string,
  action: "protect" | "remove" | null,
  resolve: M = mSource,
) {
  if (action === null) return null;
  return action === "protect"
    ? {
        title: AVALON_GITHUB_VIEW_COPY.protectTitle(repo, resolve),
        detail: AVALON_GITHUB_GUARD_COPY.truth,
        action: AVALON_GITHUB_GUARD_COPY.protect,
        destructive: false,
      }
    : {
        title: AVALON_GITHUB_VIEW_COPY.removeTitle(repo, resolve),
        detail: resolve(AVALON_GITHUB_VIEW_COPY.removeDetail),
        action: resolve(msg("Remove")),
        destructive: true,
      };
}

/** What Protect all asks, before it closes this many main branches. */
export const avalonGitHubProtectAllAsk = (count: number, resolve: M = mSource) => ({
  title: resolve(
    msg`${plural(
      { count },
      {
        one: part`Protect ${{ count }} watched repo?`,
        other: part`Protect ${{ count }} watched repos?`,
      },
    )}`,
  ),
  detail: AVALON_GITHUB_GUARD_COPY.truth,
  action: AVALON_GITHUB_GUARD_COPY.protectAll,
});

/** The repos matching what was typed, watched ones first, each group in the order it came. */
export function avalonGitHubFindRepos(
  repos: ReadonlyArray<AvalonGitHubRepo>,
  query: string,
): ReadonlyArray<AvalonGitHubRepo> {
  const wanted = query.trim().toLowerCase();
  return repos
    .filter((repo) => wanted === "" || repo.repo.toLowerCase().includes(wanted))
    .sort((a, b) => Number(b.watched) - Number(a.watched));
}

/** More repos than this get a search field. */
export const AVALON_GITHUB_SEARCH_FROM = 6;
