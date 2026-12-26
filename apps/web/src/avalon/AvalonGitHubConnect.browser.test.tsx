import { EnvironmentId, type AvalonGitHubAgents, AvalonOrgId } from "@t3tools/contracts";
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
  const { AvalonChatError: Refused } = await import("@t3tools/contracts");
  const allowed = Atom.make(true);
  const refused = Atom.make(false);
  const status = () => ({
    orgId: "org-1",
    account: null,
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
  it("starts the sign-in once, shows its code, and opens GitHub's page at the host's address", async () => {
    setup(null);
    await using _screen = await render(screen());
    using opened = vi.spyOn(window, "open").mockReturnValue(null);

    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    await userEvent.dblClick(page.getByRole("button", { name: "Get a code" }));
    await expect.element(page.getByLabelText("Code W X Y Z - 1 2 3 4")).toBeVisible();
    expect(host.starts).toEqual([{ orgId: target.orgId }]);

    await userEvent.click(page.getByRole("button", { name: "Open GitHub" }));
    expect(opened).toHaveBeenCalledWith(
      "https://github.invented/login/device",
      "_blank",
      "noopener,noreferrer",
    );
  });

  it("shows the host's refusal and keeps the token as pasted", async () => {
    setup("Only the owner can connect GitHub here.");
    await using _screen = await render(screen());

    await userEvent.click(page.getByRole("button", { name: "Connect" }));
    await userEvent.click(page.getByRole("button", { name: "Use a token instead" }));
    const token = page.getByLabelText("Personal access token (classic)");
    await userEvent.type(token, "ghp_invented0000");
    await userEvent.click(page.getByRole("button", { name: "Connect with token" }));

    await expect.element(page.getByText("Only the owner can connect GitHub here.")).toBeVisible();
    await expect.element(token).toHaveValue("ghp_invented0000");
    const sent = host.starts[0]?.token;
    expect(Redacted.isRedacted(sent)).toBe(true);
    expect(Redacted.value(sent as Redacted.Redacted<string>)).toBe("ghp_invented0000");
  });
});

describe("the repos Avalon watches", () => {
  it("gives each repo one switch, with protecting its branch in the repo's own dialog", async () => {
    setup(null);
    host.watches = [];
    host.guards = [];
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonGitHubReposPage {...target} account={null} />
      </AppAtomRegistryProvider>,
    );
    await expect.element(page.getByRole("switch", { name: "Watch ambermill/site" })).toBeChecked();
    expect(page.getByRole("button", { name: "Protect" }).query()).toBeNull();
    // Nothing more to change on a repo nobody watches, so its row opens nothing.
    expect(page.getByRole("button", { name: /ambermill\/notes/ }).query()).toBeNull();
    await userEvent.click(page.getByRole("switch", { name: "Watch ambermill/notes" }));
    await vi.waitFor(() => expect(host.watches).toHaveLength(1));

    await userEvent.click(page.getByRole("button", { name: /ambermill\/site/ }));
    const dialog = page.getByRole("dialog", { name: "ambermill/site" });
    await userEvent.click(dialog.getByRole("button", { name: "Protect" }));
    await vi.waitFor(() => expect(host.guards).toHaveLength(1));
    expect(host.guards[0]).toMatchObject({ orgId: "org-1", repos: ["ambermill/site"] });
  });

  it("says what failed on a repo in that repo's dialog only", async () => {
    setup(null);
    host.failing = "ambermill/shop";
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <AvalonGitHubReposPage {...target} account={null} />
      </AppAtomRegistryProvider>,
    );
    await userEvent.click(page.getByRole("button", { name: /ambermill\/shop/ }));
    const shop = page.getByRole("dialog", { name: "ambermill/shop" });
    await userEvent.click(shop.getByRole("button", { name: "Protect" }));
    await userEvent.click(shop.getByRole("switch"));
    await expect.element(shop.getByText(/Protection refused/)).toBeVisible();
    await expect.element(shop.getByText(/Replies refused/)).toBeVisible();
    // The list behind the dialog says neither.
    expect(document.body.textContent.match(/(Protection|Replies) refused/g)).toHaveLength(2);

    await userEvent.click(shop.getByRole("button", { name: "Done" }));
    await expect.element(shop).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: /ambermill\/site/ }));
    const site = page.getByRole("dialog", { name: "ambermill/site" });
    await expect.element(site.getByRole("button", { name: "Protect" })).toBeVisible();
    expect(site.getByText(/refused/).query()).toBeNull();
    await expect.element(page.getByText(/refused/)).not.toBeInTheDocument();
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
