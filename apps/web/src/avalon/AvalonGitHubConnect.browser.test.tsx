import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type { AvalonGitHubAgents } from "@t3tools/contracts/avalonConnections";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Redacted from "effect/Redacted";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: GitHub's status for the company, what Start was sent, and a refusal when set.
const host = vi.hoisted(() => ({
  signIn: null as { readonly code: string; readonly url: string } | null,
  starts: [] as Array<Record<string, unknown>>,
  refuse: null as string | null,
  // Whether the viewer may let Avalon set the App's webhook, and the yeses sent.
  canAllow: true,
  allows: [] as Array<Record<string, unknown>>,
  watches: [] as Array<Record<string, unknown>>,
  guards: [] as Array<Record<string, unknown>>,
  // GitHub is connected, and this many watched repos have an open main branch.
  open: null as number | null,
  // The repo GitHub refuses to protect, or to change new-issue replies on.
  failing: null as string | null,
}));

vi.mock(import("./useAvalonOwnerLevel"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAvalonOwnerLevel: () => true,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts/avalonChat");
  const allowed = Atom.make(true);
  const refused = Atom.make(false);
  const status = () => ({
    orgId: "org-1",
    account: host.open === null ? null : { login: "invented", orgs: [], scopes: [], problem: null },
    ...(host.open === null
      ? {}
      : { watch: { repos: 2, open: host.open, checkedAt: null, handledToday: 0, problem: null } }),
    signIn: host.signIn === null ? null : { ...host.signIn, expiresAt: 0 },
    failed: null,
  });
  const read = Atom.make(() => AsyncResult.success(status()));
  const repos = Atom.make(
    AsyncResult.success({
      repos: [
        {
          repo: "ambermill/site",
          watched: true,
          fork: false,
          mentions: false,
          agentsAs: "app",
          guard: { branch: "main", state: "open", byAvalon: false },
        },
        { repo: "ambermill/notes", watched: false, fork: false, mentions: false },
        {
          repo: "ambermill/shop",
          watched: true,
          fork: false,
          mentions: false,
          triage: false,
          guard: { branch: "main", state: "open", byAvalon: false },
        },
      ],
    }),
  );
  const command = (answer: (input: Record<string, unknown>) => unknown) => ({
    label: "test:github",
    permissionAtom: () => allowed,
    run: commandRun(
      async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) =>
        answer(input),
    ),
  });
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      github: () => read,
      githubRepos: () => repos,
      githubReposSet: command((input) => {
        host.watches.push(input);
        if (host.failing !== null && input.repo === host.failing)
          return AsyncResult.failure(
            Cause.fail(new Refused({ reason: "not_allowed", message: "Replies refused." })),
          );
        return AsyncResult.success({ repos: [] });
      }),
      githubGuardSet: command((input) => {
        host.guards.push(input);
        if (host.failing !== null)
          return AsyncResult.success({
            changed: [],
            failed: [{ repo: host.failing, problem: "refused", said: "Protection refused" }],
          });
        return AsyncResult.success({ changed: ["ambermill/site"], failed: [] });
      }),
      githubStart: command((input) => {
        host.starts.push(input);
        if (host.refuse !== null)
          return AsyncResult.failure(
            Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
          );
        host.signIn = { code: "WXYZ-1234", url: "https://github.invented/login/device" };
        return AsyncResult.success(status());
      }),
      githubCancel: command(() => {
        host.signIn = null;
        return AsyncResult.success(status());
      }),
      githubAppHookAllow: {
        ...command((input) => {
          host.allows.push(input);
          if (host.refuse !== null)
            return AsyncResult.failure(
              Cause.fail(new Refused({ reason: "unavailable", message: host.refuse })),
            );
          return AsyncResult.success({ outcome: "set" });
        }),
        permissionAtom: () => (host.canAllow ? allowed : refused),
      },
    } as never,
  };
});

import "~/index.css";
import { render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import {
  AvalonGitHubConnect,
  AvalonGitHubInstantLine,
  AvalonGitHubPage,
  AvalonGitHubReposPage,
} from "./AvalonGitHubConnect";

const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };

function setup(refuse: string | null, canAllow = true) {
  host.signIn = null;
  host.starts = [];
  host.refuse = refuse;
  host.canAllow = canAllow;
  host.allows = [];
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonGitHubConnect {...target} />
  </AppAtomRegistryProvider>
);

describe("connecting GitHub", () => {
  it("opens on a code it asked for once, and one button copies it and opens GitHub", async () => {
    setup(null);
    await using _screen = await render(screen());
    using opened = vi.spyOn(window, "open").mockReturnValue(null);
    using copied = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();

    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    await expect.element(page.getByLabelText("Code W X Y Z - 1 2 3 4")).toBeVisible();
    expect(host.starts).toEqual([{ orgId: target.orgId }]);

    await userEvent.click(page.getByRole("button", { name: "Copy code and open GitHub" }));
    await vi.waitFor(() =>
      expect(opened).toHaveBeenCalledWith(
        "https://github.invented/login/device",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    expect(copied).toHaveBeenCalledWith("WXYZ-1234");
  });

  it("stays on the code when it can't be copied, and still opens GitHub when asked", async () => {
    setup(null);
    await using _screen = await render(screen());
    using opened = vi.spyOn(window, "open").mockReturnValue(null);
    using _copied = vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("no"));
    using _legacy = vi.spyOn(document, "execCommand").mockReturnValue(false);

    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    await userEvent.click(page.getByRole("button", { name: "Copy code and open GitHub" }));
    await expect.element(page.getByText(/Couldn't copy the code/)).toBeVisible();
    await expect.element(page.getByLabelText("Code W X Y Z - 1 2 3 4")).toBeVisible();
    expect(opened).not.toHaveBeenCalled();

    await userEvent.click(page.getByRole("button", { name: "Open GitHub without copying" }));
    expect(opened).toHaveBeenCalledOnce();
  });

  it("shows the host's refusal, offers another code, and keeps the token as pasted", async () => {
    setup("Only the owner can connect GitHub here.");
    await using _screen = await render(screen());

    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    await expect.element(page.getByText("Only the owner can connect GitHub here.")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Get a new code" })).toBeEnabled();

    await userEvent.click(page.getByRole("button", { name: "Other ways" }));
    const token = page.getByLabelText("Personal access token (classic)");
    await userEvent.type(token, "ghp_invented0000");
    await userEvent.click(page.getByRole("button", { name: "Connect with token" }));
    await vi.waitFor(() => expect(host.starts).toHaveLength(2));
    await expect.element(token).toHaveValue("ghp_invented0000");
    const sent = host.starts[1]?.token;
    expect(Redacted.isRedacted(sent)).toBe(true);
    expect(Redacted.value(sent as Redacted.Redacted<string>)).toBe("ghp_invented0000");
  });
});

describe("the repos Avalon watches", () => {
  const list = () => (
    <AppAtomRegistryProvider>
      <AvalonGitHubReposPage {...target} account={null} />
    </AppAtomRegistryProvider>
  );
  const mark = (name: string | RegExp) => page.getByRole("button", { name });
  const protect = async (repo: string) => {
    await userEvent.click(mark(new RegExp(`^${repo}: main unprotected`)));
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Protect", exact: true }),
    );
  };

  it("gives each repo one row of marks, and asks before it protects a branch", async () => {
    setup(null);
    host.watches = [];
    host.guards = [];
    await using _screen = await render(list());
    await expect.element(mark("Watch ambermill/site")).toHaveAttribute("aria-pressed", "true");
    // Nothing more to change on a repo nobody watches.
    expect(mark(/ambermill\/notes/).elements()).toHaveLength(1);
    await userEvent.click(mark("Watch ambermill/notes"));
    await vi.waitFor(() =>
      expect(host.watches).toEqual([{ orgId: "org-1", repo: "ambermill/notes", watched: true }]),
    );

    await userEvent.click(mark(/^ambermill\/site: main unprotected/));
    expect(host.guards).toEqual([]);
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }));
    await protect("ambermill/site");
    await vi.waitFor(() => expect(host.guards).toHaveLength(1));
    expect(host.guards[0]).toMatchObject({ orgId: "org-1", repos: ["ambermill/site"], on: true });
  });

  it("Protect all names each repo it would change, and changes none until confirmed", async () => {
    setup(null);
    host.guards = [];
    host.open = 2;
    try {
      await using _screen = await render(
        <AppAtomRegistryProvider>
          <AvalonGitHubPage {...target} onOpenRepos={() => {}} />
        </AppAtomRegistryProvider>,
      );
      await userEvent.click(mark("Protect all"));
      const ask = page.getByRole("alertdialog");
      await expect.element(ask.getByText("Protect 2 watched repos?")).toBeVisible();
      await expect.element(ask.getByText("ambermill/shop")).toBeVisible();
      expect(host.guards).toEqual([]);
      await userEvent.click(ask.getByRole("button", { name: "Protect all" }));
      await vi.waitFor(() => expect(host.guards).toHaveLength(1));
      expect(host.guards[0]).toMatchObject({
        repos: ["ambermill/site", "ambermill/shop"],
        on: true,
      });
    } finally {
      host.open = null;
    }
  });

  it("says what failed on a repo under that repo only", async () => {
    setup(null);
    host.failing = "ambermill/shop";
    await using _screen = await render(list());
    await protect("ambermill/shop");
    await userEvent.click(mark("Reply to new issues on ambermill/shop"));
    await expect.element(page.getByText(/Protection refused/)).toBeVisible();
    await expect.element(page.getByText(/Replies refused/)).toBeVisible();
    expect(document.body.textContent.match(/(Protection|Replies) refused/g)).toHaveLength(2);
    host.failing = null;
  });
});

const agents: AvalonGitHubAgents = {
  as: "app",
  appName: "Invented Avalon",
  problem: null,
  watched: 4,
  installed: 4,
  without: [],
  ownerUses: [],
};
const settingsUrl = "https://github.com/settings/apps/invented-avalon/permissions";

const offered = () => (
  <AppAtomRegistryProvider>
    <AvalonGitHubInstantLine {...target} agents={{ ...agents, instantOffer: true }} now={0} />
  </AppAtomRegistryProvider>
);

describe("how fast Avalon hears from GitHub", () => {
  it("names the events to tick and opens GitHub's page outside Avalon", async () => {
    await using _screen = await render(
      <AvalonGitHubInstantLine
        {...target}
        agents={{
          ...agents,
          instant: { state: "events", missing: ["Pull request"], settingsUrl, last: null },
        }}
        now={0}
      />,
      { router: false }, // The row has no links inside Avalon.
    );
    await expect.element(page.getByText("Events to tick")).toBeVisible();
    await expect.element(page.getByText(/tick "Pull request" under Subscribe/)).toBeVisible();
    const link = page.getByRole("link", { name: "Open Permissions & events" });
    await expect.element(link).toHaveAttribute("href", settingsUrl);
    await expect.element(link).toHaveAttribute("target", "_blank");
    await expect.element(link).toHaveAttribute("rel", "noreferrer noopener");
  });

  it("draws nothing when the status carries no instant, as for a teammate", async () => {
    await using _screen = await render(
      <AvalonGitHubInstantLine {...target} agents={agents} now={0} />,
      {
        router: false, // The row has no links inside Avalon.
      },
    );
    await expect
      .element(page.getByText("How fast Avalon Flow hears from GitHub"))
      .not.toBeInTheDocument();
  });

  it("lets an owner tell Avalon to set the webhook of an App it didn't make", async () => {
    setup(null);
    await using _screen = await render(offered(), { router: false }); // No links inside Avalon.
    await expect.element(page.getByText(/^GitHub can tell Avalon Flow the moment/)).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Let Avalon Flow set it up" }));
    await vi.waitFor(() => expect(host.allows).toEqual([{ orgId: target.orgId }]));
  });

  it("shows the offer without its button to someone the host doesn't let", async () => {
    setup(null, false);
    await using _screen = await render(offered(), { router: false }); // No links inside Avalon.
    await expect.element(page.getByText(/^GitHub can tell Avalon Flow the moment/)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Let Avalon Flow set it up" }))
      .not.toBeInTheDocument();
  });
});
