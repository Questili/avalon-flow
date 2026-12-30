// oxlint-disable effecttsgo/node-builtin-import -- the fake vendors' files, read and written in place.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import type { AvalonGithubTrigger } from "@t3tools/contracts/avalonLead";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../../config.ts";
import type { AvalonDevFakesShape } from "../../connections/DevFakes.ts";
import { avalonDevFakes, guardedWithFakes } from "../../connections/DevFakeVendors.ts";
import { fileStore, makeFakeMail } from "../../connections/FakeMail.ts";
import {
  FAKE_TOOLS_URL,
  type FakeTool,
  type FakeToolsState,
  makeFakeTools,
} from "../../connections/FakeTools.ts";
import { cappedOutput, AvalonGitHubLogin } from "../../connections/GitHubLogin.ts";
import { AvalonDecisionModel, DecisionModelError } from "../../connections/marking.ts";
import { AvalonGitHubApp, make as makeApp } from "../../github/AvalonGitHubApp.ts";
import { appHost, fakeHttp, installApp } from "../../github/AvalonGitHubApp.testkit.ts";
import {
  emptyWorld,
  FakeGitHub,
  ghApiOutput,
  ghApiStderr,
  runGh,
} from "../../github/fakeGitHub.ts";
import * as GitHubWatch from "../../github/GitHubWatch.ts";

const VENDOR_HOST = /^([a-z0-9-]+)\.vendor\.example$/;
/** PostHog is the one key preset: its real address answers from the vendor named `posthog`. */
const PRESET_HOSTS: Readonly<Record<string, string>> = { "mcp.posthog.com": "posthog" };

export const vendorUrl = (id: string) => `https://${id}.vendor.example/mcp`;

const vendorOf = (url: URL) =>
  url.protocol === "https:"
    ? (PRESET_HOSTS[url.host] ?? VENDOR_HOST.exec(url.host)?.[1])
    : undefined;

/**
 * Any number of `makeFakeTools` vendors, each on its own host and its own file in the state folder,
 * so a test changes a tool's definition or takes the decision model down between two calls.
 */
export const journeyVendors = (stateDir: string) => {
  const fakes = new Map<string, ReturnType<typeof makeFakeTools>>();
  /** Vendors may serve a tool of the same name: the one just set up is the one being judged. */
  const latest = new Set<string>();
  const path = (id: string) => NodePath.join(stateDir, `avalon-fake-vendor-${id}.json`);
  const fake = (id: string) => {
    const made = fakes.get(id) ?? makeFakeTools(path(id));
    fakes.set(id, made);
    return made;
  };
  const read = (id: string): FakeToolsState =>
    NodeFS.existsSync(path(id))
      ? (JSON.parse(NodeFS.readFileSync(path(id), "utf8")) as FakeToolsState)
      : { tools: [] };
  const update = (id: string, change: Partial<FakeToolsState>) => {
    latest.delete(id);
    latest.add(id);
    NodeFS.writeFileSync(path(id), JSON.stringify({ ...read(id), ...change }));
  };
  return {
    update,
    /** Every call the vendor got: nothing else shows that a held or refused call never left. */
    calls: (id: string) => read(id).calls ?? [],
    /** The vendor changes one tool's definition, which is what its pinned digest is over. */
    redefine: (id: string, name: string, change: Partial<FakeTool>) =>
      update(id, {
        tools: read(id).tools.map((tool) => (tool.name === name ? { ...tool, ...change } : tool)),
      }),
    owns: (url: URL) => vendorOf(url) !== undefined,
    handle: (fallback: typeof globalThis.fetch) =>
      Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const request = new Request(input, init);
          const id = vendorOf(new URL(request.url));
          return id === undefined
            ? fallback(request)
            : fake(id).handle(fallback)(new Request(FAKE_TOOLS_URL, request));
        },
        { preconnect() {} },
      ) satisfies typeof globalThis.fetch,
    decisionModel: AvalonDecisionModel.of({
      decide: (request) =>
        Effect.suspend(() => {
          const asked = new Set(request.questions.map((question) => question.id.split(":")[0]));
          const judged = [...latest]
            .toReversed()
            .find((id) => read(id).tools.some((tool) => asked.has(tool.name)));
          return judged === undefined
            ? Effect.fail(new DecisionModelError({ reason: "unavailable" }))
            : fake(judged).decisionModel.decide(request);
        }),
    }),
  };
};

/** The fake mailboxes, each request to them (a search or a read too) written to `requests` first. */
const recordedMail = (stateDir: string, requests: string[]) => {
  const mail = makeFakeMail(fileStore(NodePath.join(stateDir, "avalon-fake-mail.json")));
  return {
    owns: mail.owns,
    handle: (fallback: typeof globalThis.fetch) => {
      const answer = mail.handle(fallback);
      return Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const request = new Request(input, init);
          if (mail.owns(new URL(request.url))) requests.push(`${request.method} ${request.url}`);
          return answer(request);
        },
        { preconnect() {} },
      ) satisfies typeof globalThis.fetch;
    },
  };
};

/** The fake mailbox as `avalonDevFakes` makes it, with the vendors beside it. */
export const vendorDevFakes = (mail: string, mailRequests: string[] = []): AvalonDevFakesShape => ({
  ...avalonDevFakes({ mail }),
  egress: Layer.unwrap(
    Effect.map(ServerConfig, ({ stateDir }) =>
      guardedWithFakes([recordedMail(stateDir, mailRequests), journeyVendors(stateDir)]),
    ),
  ),
});

export const OWNER_LOGIN = "rhea-gh";
const APP_ID = "9001";

export interface JourneyGitHubOptions {
  /** The owner's own GitHub login is connected. */
  readonly ownerLogin?: boolean;
  /** Avalon's GitHub App is set up and installed on every repo. */
  readonly appInstalled?: boolean;
  /** Repos on the fake GitHub, `owner/name`. */
  readonly repos?: ReadonlyArray<string>;
}

/** GitHub as a journey sees it; `connected` and the App may change in the middle of a turn. */
export interface JourneyGitHubState {
  readonly fake: FakeGitHub;
  connected: boolean;
  readonly setAppInstalled: (installed: boolean) => void;
}

export class JourneyGitHub extends Context.Reference<JourneyGitHubState | undefined>(
  "t3/avalon/lead/turn/journeyFakes.testkit/JourneyGitHub",
  { defaultValue: () => undefined },
) {}

export const makeJourneyGitHub = (options: JourneyGitHubOptions): JourneyGitHubState => {
  const fake = new FakeGitHub(emptyWorld(OWNER_LOGIN, 0));
  const repos = options.repos ?? [];
  for (const full_name of repos) fake.addRepo({ full_name, private: false });
  const setAppInstalled = (installed: boolean) =>
    installApp(
      fake,
      installed
        ? [...new Set(repos.map((repo) => repo.split("/")[0]!))].map((account, index) => ({
            id: index + 1,
            account,
            repos: repos.filter((repo) => repo.startsWith(`${account}/`)),
            permissions: {
              contents: "read",
              metadata: "read",
              issues: "write",
              pull_requests: "write",
            },
          }))
        : [],
    );
  setAppInstalled(options.appInstalled === true);
  return { fake, connected: options.ownerLogin === true, setAppInstalled };
};

/** The owner's `gh` over the fake; it answers only while `connected`. */
export const journeyGitHubLogin = (
  github: JourneyGitHubState,
  real: AvalonGitHubLogin["Service"],
): AvalonGitHubLogin["Service"] => ({
  ...real,
  connected: () => Effect.sync(() => github.connected),
  account: () =>
    Effect.sync(() =>
      github.connected
        ? {
            login: OWNER_LOGIN,
            orgs: [
              ...new Set(github.fake.world.repos.map((repo) => repo.full_name.split("/")[0]!)),
            ],
            scopes: ["repo"],
            problem: null,
          }
        : null,
    ),
  ghDirectory: "/nonexistent",
  gh: (args, stdin) =>
    Effect.sync(() => {
      const run = runGh(github.fake, args, stdin ?? "");
      return { code: run.code, ...cappedOutput(run.out + (run.err ?? "")) };
    }),
});

export const journeyGitHubApp = (github: JourneyGitHubState) =>
  Layer.effect(AvalonGitHubApp, makeApp).pipe(
    Layer.provide(Layer.mergeAll(fakeHttp(github.fake), appHost({ appId: APP_ID }))),
  );

/** The same fake as the watch reads it, which is how Avalon learns the company's repos. */
export const journeyWatchApi = (github: JourneyGitHubState, login: AvalonGitHubLogin["Service"]) =>
  GitHubWatch.AvalonGitHubApi.of({
    connected: () =>
      Effect.map(login.account(), (account) =>
        account === null ? null : { login: account.login, orgs: account.orgs },
      ),
    call: (request) =>
      Effect.sync(() => {
        const answer = github.fake.handle(
          request.method ?? "GET",
          request.path,
          Object.fromEntries(
            Object.entries(request.headers ?? {}).map(([name, value]) => [
              name.toLowerCase(),
              value,
            ]),
          ),
          (request.body ?? {}) as Record<string, unknown>,
        );
        return GitHubWatch.parseGhApi(ghApiOutput(answer) + ghApiStderr(request.path, answer));
      }),
  });

export type JourneyGitHubWake =
  | "pr_review"
  | "avalon_comment"
  | "avalon_label"
  | "stranger_comment"
  | "outside_pr_review";

/**
 * Opens the item on the fake GitHub and says what Avalon's watch makes of it. `author` is a member's
 * login; a stranger's wakes are always `inside: false`, whatever is passed.
 */
export const githubWake = (
  github: JourneyGitHubState,
  wake: JourneyGitHubWake,
  input: { readonly repo: string; readonly author?: string; readonly text?: string },
): AvalonGithubTrigger => {
  const outside = wake === "stranger_comment" || wake === "outside_pr_review";
  const pull = wake === "pr_review" || wake === "outside_pr_review";
  const author = outside ? "stranger-gh" : (input.author ?? OWNER_LOGIN);
  const ownerAuthored = author === OWNER_LOGIN;
  const association = outside ? "NONE" : ownerAuthored ? "OWNER" : "MEMBER";
  const text = input.text ?? "The pickup date is wrong on the label.";
  const title = pull ? "Fix the pickup date" : "Pickup date is wrong";
  const { repo } = input;
  const number = github.fake.openItem({
    repo,
    pull,
    author,
    association,
    title,
    body: text,
    fork: outside,
    ...(wake === "avalon_label" ? { labels: ["avalon"] } : {}),
  });
  const item = github.fake.world.items.find((one) => one.repo === repo && one.number === number)!;
  const kind = pull
    ? ("review" as const)
    : wake === "avalon_label"
      ? ("label" as const)
      : wake === "avalon_comment"
        ? ("call" as const)
        : ("triage" as const);
  return {
    key: `${kind}:${repo.toLowerCase()}#${number}`,
    kind,
    item: pull ? "pull" : "issue",
    number,
    url: `https://github.com/${repo}/${pull ? "pull" : "issues"}/${number}`,
    title,
    author,
    association,
    inside: !outside,
    ...(ownerAuthored ? { ownerAuthored: true as const } : {}),
    text,
    ...(pull
      ? {
          pull: {
            files: item.changed_files,
            additions: item.additions,
            deletions: item.deletions,
            headRef: item.head_ref,
            baseRef: "main",
            fork: item.fork,
            ownersOwn: ownerAuthored,
            headSha: item.head_sha,
            baseSha: item.base_sha,
          },
        }
      : {}),
  };
};
