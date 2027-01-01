import { AvalonOrgId } from "@t3tools/contracts/avalonChat";
import { AvalonConnectionId, type AvalonConnection } from "@t3tools/contracts/avalonConnections";
import * as Redacted from "effect/Redacted";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: its connections, what Add was sent, and a refusal it answers with when set.
const host = vi.hoisted(() => ({
  connections: [] as Array<unknown>,
  adds: [] as Array<Record<string, unknown>>,
  refuse: null as string | null,
  rules: [] as Array<{ readonly connectionId: string }>,
  // A server address inside the owner's own network: asked about until Add sends its Allow.
  inside: null as string | null,
  services: null as Array<unknown> | null,
  // The reader is the owner or a co-owner; otherwise a teammate handed `connections`.
  ownerLevel: true,
  // Whether they hold the company's connections at all.
  manages: true,
  // One connection's own page: its tools, and who each was opened to.
  tools: null as Array<unknown> | null,
  audiences: [] as Array<unknown>,
  removedRules: [] as Array<unknown>,
}));

vi.mock(import("./avalonPlacesAtom"), async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const level = Atom.make(() => host.ownerLevel);
  return { ...(await importOriginal()), avalonOwnerLevelHereAtom: (() => level) as never };
});

vi.mock(import("./useAvalonHost"), async (importOriginal) => ({
  ...(await importOriginal()),
  avalonHostKeptTarget: () => ({ environmentId: "env-1", orgId: "org-1" }) as never,
  avalonHostConnected: () => true,
}));
// Settings → Connections also holds these; each is its own screen with its own test.
vi.mock(
  import("./AvalonGitHubConnect"),
  () =>
    ({
      AvalonGitHubConnect: () => null,
      AvalonGitHubPage: () => null,
      AvalonGitHubReposPage: () => null,
    }) as never,
);
vi.mock(import("./AvalonVisualHosts"), () => ({ AvalonVisualHosts: () => null }) as never);
vi.mock(
  import("./AvalonOwnConnections"),
  () =>
    ({
      AvalonOwnConnections: () => <p>Personal own connections</p>,
      AvalonOwnConnectionPage: () => null,
      AvalonTeammatesConnections: () => null,
    }) as never,
);
vi.mock(
  import("./AvalonMyMailbox"),
  () =>
    ({
      AvalonMyMailbox: () => <p>Personal own mail</p>,
      AvalonOwnMailboxPage: () => null,
      AvalonPeopleMailboxes: () => null,
    }) as never,
);
// A mailbox's Rules block has its own test; here it only says which mailbox it is under.
vi.mock(import("./settings/AvalonMailRules"), async (importOriginal) => ({
  ...(await importOriginal()),
  AvalonMailRulesBlock: ((props: { readonly connectionId?: string }) => (
    <p>{`Rules under ${props.connectionId ?? "every mailbox"}`}</p>
  )) as never,
}));
vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts/avalonChat");
  const services = [
    {
      service: "sentry",
      label: "Sentry",
      available: true,
      setup: null,
      connect: "key",
      fields: [],
      needsSetup: false,
    },
  ];
  const list = Atom.make(() =>
    AsyncResult.success({
      orgId: "org-1",
      connections: host.connections,
      services: host.services ?? services,
      signInAddress: "",
    }),
  );
  const quiet = Atom.make(AsyncResult.initial());
  const detail = Atom.make(() =>
    host.tools === null
      ? AsyncResult.initial()
      : AsyncResult.success({ connection: host.connections[0], tools: host.tools }),
  );
  const rules = Atom.make(() => AsyncResult.success({ rules: host.rules }));
  const manages = Atom.make(() => host.manages);
  const granted = Atom.make("granted" as const);
  const ownerOnly = Atom.make(() => (host.ownerLevel ? "granted" : "refused"));
  const holdsMailbox = Atom.make(() => host.ownerLevel);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      mailRules: () => rules,
      mailRulesList: { ...real.avalonClient.mailRulesList, permissionStateAtom: () => granted },
      mailRuleResume: {
        ...real.avalonClient.mailRuleResume,
        permissionAtom: () => holdsMailbox,
      },
      mailRuleRemove: {
        label: "test:mailRuleRemove",
        permissionAtom: () => holdsMailbox,
        run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.removedRules.push(input);
          host.rules = [];
          return AsyncResult.success(null);
        }),
      },
      billSendersList: {
        ...real.avalonClient.billSendersList,
        permissionStateAtom: () => ownerOnly,
      },
      billSenders: () => quiet,
      connections: () => list,
      connection: () => detail,
      connectionSetToolAudience: {
        label: "test:audience",
        permissionAtom: () => manages,
        run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.audiences.push(input);
          if (host.refuse !== null)
            return AsyncResult.failure(
              Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
            );
          return AsyncResult.success(null);
        }),
      },
      connectionCalls: () => quiet,
      connectionSetKey: {
        ...real.avalonClient.connectionSetKey,
        permissionStateAtom: () => ownerOnly,
      },
      connectionSetSignInClient: {
        ...real.avalonClient.connectionSetSignInClient,
        permissionStateAtom: () => ownerOnly,
      },
      connectionAdd: {
        label: "test:connectionAdd",
        permissionAtom: () => manages,
        run: commandRun(
          async (_registry: unknown, { input }: { readonly input: Record<string, unknown> }) => {
            host.adds.push(input);
            if (host.inside !== null && input.allowInside !== host.inside)
              return AsyncResult.failure(
                Cause.fail(
                  new Refused({ reason: "invalid_state", message: "", insideHost: host.inside }),
                ),
              );
            if (host.refuse !== null)
              return AsyncResult.failure(
                Cause.fail(new Refused({ reason: "unavailable", message: host.refuse })),
              );
            const connection = {
              ...made(String(input.label ?? "Sentry")),
              ...(host.inside === null
                ? {}
                : { url: input.url, urlHost: host.inside, reachesInside: true }),
            };
            host.connections = [connection];
            return AsyncResult.success({ connection, tools: [] });
          },
        ),
      },
    } as never,
  };
});

import "~/index.css";
import { act, render } from "../../test/render";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { closeAvalonSettings } from "./avalonSettingsAddress";
import { AvalonConnectionsSettings } from "./AvalonConnections";

// An invented key: it must reach the host and never the page.
const KEY = "sntr-invented-0d9c2b7e41";

function made(label: string): AvalonConnection {
  return {
    connectionId: AvalonConnectionId.make("conn-1"),
    preset: "sentry",
    label,
    kind: "remote",
    url: null,
    urlHost: "sentry.invented",
    auth: "key",
    reach: "owner",
    state: "ready",
    paused: false,
    accountLabel: null,
    protocolVersion: null,
    instructions: null,
    instructionsDigest: null,
    acceptedInstructions: null,
    changedTools: 0,
    readTools: 0,
    createdAt: 0,
    updatedAt: 0,
    listedAt: null,
    lastOkAt: null,
    lastError: null,
  } as unknown as AvalonConnection;
}

function mailbox(id: string, preset: "google" | "microsoft", address: string): AvalonConnection {
  return {
    ...made(address),
    connectionId: AvalonConnectionId.make(id),
    preset,
    kind: "builtin",
    urlHost: null,
    auth: "oauth",
    accountLabel: address,
  } as unknown as AvalonConnection;
}

function setup(
  refuse: string | null,
  seed: {
    readonly connections?: Array<AvalonConnection>;
    readonly rules?: Array<{ readonly connectionId: string }>;
    readonly ownerLevel?: boolean;
    readonly manages?: boolean;
  } = {},
) {
  host.connections = seed.connections ?? [];
  host.adds = [];
  host.refuse = refuse;
  host.rules = seed.rules ?? [];
  host.inside = null;
  host.services = null;
  host.ownerLevel = seed.ownerLevel ?? true;
  host.manages = seed.manages ?? true;
  host.tools = null;
  host.audiences = [];
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonConnectionsSettings />
  </AppAtomRegistryProvider>
);

async function addWithKey() {
  await userEvent.click(page.getByRole("button", { name: "Add service" }));
  const dialog = page.getByRole("dialog");
  // One service not yet connected opens on it; a named service needs no name of its own.
  expect(dialog.getByRole("textbox", { name: "Name" }).query()).toBeNull();
  await userEvent.fill(dialog.getByLabelText("Key"), KEY);
  return dialog;
}

describe("adding a connection with a key", () => {
  it("sends the key once to the host, then opens the connection with the key nowhere on the page", async () => {
    setup(null);
    await using _screen = await render(screen());
    const dialog = await addWithKey();

    await userEvent.dblClick(dialog.getByRole("button", { name: "Connect" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await expect.element(page.getByText("Sentry").first()).toBeVisible();
    expect(host.adds).toHaveLength(1);
    const { key, ...rest } = host.adds[0]!;
    expect(rest).toEqual({ orgId: AvalonOrgId.make("org-1"), service: "sentry" });
    expect(Redacted.isRedacted(key)).toBe(true);
    expect(Redacted.value(key as Redacted.Redacted<string>)).toBe(KEY);
    expect(document.body.innerHTML).not.toContain(KEY);
    const values = [...document.querySelectorAll("input, textarea")].map(
      (one) => (one as HTMLInputElement).value,
    );
    expect(values).not.toContain(KEY);
  });

  it("finds a service by what it is for, and asks for nothing but a sign-in", async () => {
    setup(null);
    const ready = (service: string, label: string, purpose: string) => ({
      service,
      label,
      purpose,
      available: true,
      setup: `Before you sign in to ${label}.`,
      connect: "sign_in",
      fields: [],
      needsSetup: false,
    });
    host.services = [
      ready("notion", "Notion", "Pages, notes and databases"),
      ready("stripe", "Stripe", "Payments, customers and subscriptions"),
    ];
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Add service" }));
    const field = page.getByRole("combobox", { name: "Service" });
    await userEvent.type(field, "payments");
    await expect.element(page.getByRole("option", { name: "Stripe" })).toBeVisible();
    await expect.element(page.getByRole("option", { name: "Notion" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    await expect.element(field).toHaveValue("Stripe");
    const dialog = page.getByRole("dialog");
    await expect.element(dialog.getByText("Before you sign in to Stripe.")).toBeVisible();
    await expect.element(dialog.getByRole("button", { name: "Sign in" })).toBeEnabled();
    await expect.element(dialog.getByLabelText("Key")).not.toBeInTheDocument();
    host.services = null;
  });

  it("offers someone who isn't an owner only what the host takes from them", async () => {
    setup(null, { ownerLevel: false });
    const service = (
      id: string,
      label: string,
      connect: "key" | "sign_in",
      needsSetup = false,
    ) => ({
      service: id,
      label,
      available: true,
      setup: null,
      connect,
      fields: [],
      needsSetup,
    });
    host.services = [
      service("sentry", "Sentry", "key"),
      service("custom", "Another service", "key"),
      service("google", "Google", "sign_in", true),
    ];
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Add company mail" }));
    await expect
      .element(page.getByRole("menuitem", { name: "Google · An owner sets this up first" }))
      .toHaveAttribute("aria-disabled", "true");
    await userEvent.keyboard("{Escape}");

    await userEvent.click(page.getByRole("button", { name: "Add service" }));
    await userEvent.click(page.getByRole("combobox", { name: "Service" }));
    const sentry = page.getByRole("option", { name: "Sentry" });
    await expect.element(sentry).toHaveAttribute("aria-disabled", "true");
    await expect.element(sentry.getByText("Needs a key, so an owner adds it")).toBeVisible();
    await userEvent.click(page.getByRole("option", { name: "Another service" }));
    const dialog = page.getByRole("dialog");
    await expect
      .element(dialog.getByText("If the server needs a key, an owner adds it."))
      .toBeVisible();
    await expect.element(dialog.getByLabelText("Key")).not.toBeInTheDocument();
    await userEvent.fill(dialog.getByLabelText("Server address"), "https://tools.invented/mcp");
    await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
    await expect.poll(() => host.adds).toHaveLength(1);
    expect(host.adds[0]).toMatchObject({ service: "custom", auth: "none" });
    expect(host.adds[0]).not.toHaveProperty("key");

    // The page it opens has a key only an owner replaces.
    await expect.element(page.getByText("Only an owner can replace it.")).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Replace the key" }))
      .not.toBeInTheDocument();
    host.services = null;
  });

  it("shows the service's refusal and keeps what was typed", async () => {
    setup("Sentry refused the key.");
    await using _screen = await render(screen());
    const dialog = await addWithKey();

    await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
    await expect
      .element(
        dialog.getByText(
          "The service didn't accept the key. Make a new key there and use Replace key.",
        ),
      )
      .toBeVisible();
    await expect.element(dialog.getByLabelText("Key")).toHaveValue(KEY);
  });

  it("asks before throwing away what was typed, and closes at once when nothing was", async () => {
    setup(null);
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Add service" }));
    await userEvent.keyboard("{Escape}");
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();

    const dialog = await addWithKey();
    await userEvent.keyboard("{Escape}");
    const ask = page.getByRole("alertdialog");
    await expect.element(ask.getByText("Discard what you typed?")).toBeVisible();
    await userEvent.click(ask.getByRole("button", { name: "Keep editing" }));
    await expect.element(dialog.getByLabelText("Key")).toHaveValue(KEY);

    await userEvent.click(dialog.getByRole("button", { name: "Cancel" }));
    await userEvent.click(page.getByRole("alertdialog").getByRole("button", { name: "Discard" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.adds).toHaveLength(0);
  });

  it("opens each connection's page with nothing typed", async () => {
    const second = { ...made("Second"), connectionId: AvalonConnectionId.make("conn-2") };
    setup(null, { connections: [made("First"), second] });
    await using view = await render(screen(), {
      router: "/avalon?settings=connections&open=conn-1",
    });
    await userEvent.click(page.getByRole("button", { name: "Replace the key" }));
    await userEvent.fill(page.getByRole("dialog").getByLabelText("Key"), KEY);
    await act(() => view.router!.history.push("/avalon?settings=connections&open=conn-2"));
    await expect.element(page.getByText("Second").first()).toBeVisible();
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  });
});

const SHOTS = import.meta.env.VITE_AVALON_SHOTS as string | undefined;
const shoot = async (name: string, element: Element) => {
  if (SHOTS === undefined) return;
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle("dark", dark);
    await page.screenshot({ path: `${SHOTS}/${name}-${dark ? "dark" : "light"}.png`, element });
  }
  document.documentElement.classList.remove("dark");
};

describe("a server inside the owner's own network", () => {
  it("asks once, and Allow sends that host for this connection alone", async () => {
    setup(null);
    host.services = [
      {
        service: "custom",
        label: "Other",
        available: true,
        setup: null,
        connect: "key",
        fields: [],
        needsSetup: false,
      },
    ];
    host.inside = "10.0.0.7";
    await using _screen = await render(screen());
    await userEvent.click(page.getByRole("button", { name: "Add service" }));
    const dialog = page.getByRole("dialog");
    await userEvent.type(dialog.getByLabelText("Server address"), "https://10.0.0.7/mcp");
    await userEvent.type(dialog.getByLabelText("Name"), "Office files");
    await userEvent.click(dialog.getByRole("button", { name: "Connect" }));
    const ask = "10.0.0.7 is inside your own network. Allow this connection to reach it?";
    await expect.element(dialog.getByText(ask)).toBeVisible();
    await shoot("inside-ask", dialog.element());

    await userEvent.click(dialog.getByRole("button", { name: "Allow" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.adds.map((add) => add.allowInside)).toEqual([undefined, "10.0.0.7"]);
    await expect.element(page.getByText("10.0.0.7, an address inside your network")).toBeVisible();
    await shoot("inside-page", document.body);
  });
});

describe("a settings search for mail rules", () => {
  it("opens every company mailbox's rules, and stays there once the address lets go", async () => {
    setup(null, {
      connections: [
        mailbox("conn-g", "google", "accounts@ambermill.example"),
        mailbox("conn-m", "microsoft", "hello@ambermill.example"),
      ],
      rules: [{ connectionId: "conn-m" }],
    });
    await using view = await render(screen(), {
      router: "/?settings=connections&open=mail-rules&at=avalon-mail-rules",
    });
    await expect.element(page.getByText("Rules under every mailbox")).toBeVisible();
    // The landing takes `at` away at the person's first scroll, click or key.
    view.router!.history.replace("/?settings=connections&open=mail-rules");
    await expect.element(page.getByText("Rules under every mailbox")).toBeVisible();
  });
});

describe("a rule whose mailbox was disconnected", () => {
  it.each([
    ["every mailbox's rules", "mail-rules/conn-gone/rule-1"],
    ["its own address", "conn-gone/rule-1"],
  ])("still opens from %s, and can be removed", async (_from, open) => {
    setup(null, {
      connections: [mailbox("conn-g", "google", "accounts@ambermill.example")],
      rules: [
        {
          orgId: "org-1",
          connectionId: "conn-gone",
          ruleId: "rule-1",
          match: { from: [], subjectHas: ["invoice"], withFile: null, classes: null },
          wordingChanged: false,
          what: "File the bill.",
          agentId: "agent-finance",
          chatId: "chat-finance",
          saidBy: "person-rhea",
          setterName: "Rhea",
          state: "paused",
          pausedWhy: "mailbox",
          monthlyCap: 30,
          month: "2026-11",
          fired: 0,
          atLimit: false,
          lastWakeAt: null,
          createdAt: 0,
          updatedAt: 0,
        } as { readonly connectionId: string },
      ],
    });
    host.removedRules = [];
    await using _view = await render(screen(), {
      router: `/avalon?settings=connections&open=${open}`,
    });
    await userEvent.click(page.getByRole("button", { name: "Remove", exact: true }));
    await userEvent.click(
      page.getByRole("alertdialog").getByRole("button", { name: "Remove rule" }),
    );
    await vi.waitFor(() =>
      expect(host.removedRules).toEqual([{ orgId: "org-1", ruleId: "rule-1" }]),
    );
  });
});

describe("a subpage's address opened by a teammate handed Connections", () => {
  it.each(["github", "billing-senders", "mail-rules"])(
    "shows the list for %s, which only the owner level can read here",
    async (open) => {
      setup(null, {
        ownerLevel: false,
        connections: [mailbox("conn-g", "google", "accounts@ambermill.example")],
      });
      await using _view = await render(screen(), {
        router: `/avalon?settings=connections&open=${open}`,
      });
      await expect.element(page.getByRole("region", { name: "Company mail" })).toBeVisible();
      await expect.element(page.getByText("accounts@ambermill.example")).toBeVisible();
      expect(page.getByRole("button", { name: /Mail rules|Billing senders/ }).elements()).toEqual(
        [],
      );
    },
  );
});

describe("a service's tools", () => {
  const tool = (name: string, title: string) => ({
    name,
    definition: { title, description: "Finds issues." },
    mode: "read",
    suggestedMode: "read",
    changed: false,
    removedAt: null,
    openWorld: false,
    pinDigest: "digest-1",
    audience: "teammates",
  });

  it("keeps one choice on a tool's row, and who can use it in the tool's own dialog", async () => {
    setup(null, { connections: [made("Sentry")] });
    host.tools = [tool("search", "Search issues")];
    await using _view = await render(screen(), {
      router: "/avalon?settings=connections&open=conn-1",
    });
    await expect.element(page.getByRole("combobox", { name: "Search issues" })).toBeVisible();
    expect(page.getByRole("combobox").elements()).toHaveLength(1);
    await userEvent.click(page.getByRole("button", { name: "Search issues: Who can use it" }));
    await userEvent.click(
      page.getByRole("dialog").getByRole("combobox", { name: "Who can use it" }),
    );
    await userEvent.click(page.getByRole("option", { name: "Owner level only" }));
    await vi.waitFor(() =>
      expect(host.audiences).toEqual([
        {
          orgId: "org-1",
          connectionId: "conn-1",
          tool: "search",
          audience: "owner_only",
          digest: "digest-1",
        },
      ]),
    );
  });

  it("keeps a refused change in that tool's dialog, which closes once teammates lose the service", async () => {
    const refusal = "Only the owner can open this tool.";
    setup(refusal, { connections: [made("Sentry")] });
    host.tools = [tool("search", "Search issues"), tool("close", "Close issue")];
    await using _view = await render(screen(), {
      router: "/avalon?settings=connections&open=conn-1",
    });
    const dialog = page.getByRole("dialog");
    const ownerOnly = async () => {
      await userEvent.click(dialog.getByRole("combobox", { name: "Who can use it" }));
      await userEvent.click(page.getByRole("option", { name: "Owner level only" }));
    };
    await userEvent.click(page.getByRole("button", { name: "Search issues: Who can use it" }));
    await ownerOnly();
    await expect.element(dialog.getByText(refusal)).toBeVisible();
    // The Tools section behind the dialog doesn't say it too.
    expect(page.getByText(refusal).elements()).toHaveLength(1);

    await userEvent.click(dialog.getByRole("button", { name: "Done" }));
    await expect.element(dialog).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Close issue: Who can use it" }));
    await expect.element(dialog.getByRole("combobox", { name: "Who can use it" })).toBeVisible();
    expect(dialog.getByText(refusal).query()).toBeNull();
    await expect.element(page.getByText(refusal)).not.toBeInTheDocument();

    host.connections = [{ ...made("Sentry"), teammatesAllowed: false }];
    await ownerOnly();
    await expect.element(dialog).not.toBeInTheDocument();
  });
});

it.each(["mine/", "github/account/"])("shows the list for the cut-off address %s", async (open) => {
  setup(null, { connections: [made("Sentry")] });
  await using _view = await render(screen(), {
    router: `/avalon?settings=connections&open=${encodeURIComponent(open)}`,
  });
  await expect.element(page.getByRole("region", { name: "Company mail" })).toBeVisible();
});

describe("one page for everyone", () => {
  const places = () =>
    [...document.querySelectorAll("p, h3")]
      .map((node) => node.textContent)
      .filter((text) =>
        ["Company mail", "Personal own mail", "Rules under every mailbox"]
          .concat("Personal own connections")
          .includes(text ?? ""),
      );

  it("puts a teammate's own mail, rules and connections in the owner's order, without the company's", async () => {
    const connections = [mailbox("conn-g", "google", "accounts@ambermill.example")];
    setup(null, { connections, ownerLevel: false, manages: false });
    {
      await using _view = await render(screen(), {
        // The company's own pages are not theirs to open: the list shows instead.
        router: "/avalon?settings=connections&open=conn-g",
      });
      await expect.element(page.getByText("Personal own mail")).toBeVisible();
      expect(places()).toEqual([
        "Personal own mail",
        "Rules under every mailbox",
        "Personal own connections",
      ]);
      expect(document.body.textContent).not.toContain("accounts@ambermill.example");
      expect(page.getByRole("button", { name: "Add service" }).query()).toBeNull();
    }
    setup(null, { connections });
    await using _view = await render(screen());
    await expect.element(page.getByText("accounts@ambermill.example")).toBeVisible();
    expect(places()).toEqual(["Company mail"]);
    await userEvent.click(page.getByRole("button", { name: "Mine" }));
    expect(places()).toEqual(["Personal own mail", "Personal own connections"]);
  });
});

describe("company mail", () => {
  it("opens a mailbox at its own address, which Back and Close both leave", async () => {
    setup(null, { connections: [mailbox("conn-g", "google", "accounts@ambermill.example")] });
    await using view = await render(screen(), { router: "/avalon?settings=connections" });
    const search = () => view.router!.state.location.searchStr;
    const open = page.getByRole("button", { name: /accounts@ambermill\.example/ });
    await userEvent.click(open.first());
    await expect.element(page.getByText("Rules under conn-g")).toBeVisible();
    expect(search()).toBe("?settings=connections&open=conn-g");

    view.router!.history.back();
    await expect.element(page.getByText("Rules under conn-g")).not.toBeInTheDocument();
    expect(search()).toBe("?settings=connections");

    await userEvent.click(open.first());
    await expect.element(page.getByText("Rules under conn-g")).toBeVisible();
    closeAvalonSettings(view.router!.history);
    await vi.waitFor(() => expect(view.router!.state.location.href).toBe("/avalon"));
  });

  it("shows eight mailboxes with one that needs a sign-in among them, and the rest in place", async () => {
    const boxes = Array.from({ length: 10 }, (_, index) =>
      mailbox(`conn-${index}`, "google", `box${index}@ambermill.example`),
    );
    boxes[9] = { ...boxes[9]!, state: "needs_sign_in" } as AvalonConnection;
    setup(null, { connections: boxes });
    await using _view = await render(screen());
    const company = page.getByRole("region", { name: "Company mail" });
    await expect.element(company.getByText("box9@ambermill.example")).toBeVisible();
    expect(company.getByText("box8@ambermill.example").query()).toBeNull();
    await userEvent.click(company.getByRole("button", { name: "Show 2 more mailboxes" }));
    await expect.element(company.getByText("box8@ambermill.example")).toBeVisible();
    await userEvent.click(company.getByRole("button", { name: "Show fewer" }));
    expect(company.getByText("box8@ambermill.example").query()).toBeNull();
  });

  it("opens on the segment a search result is in, and says which segment has a problem", async () => {
    setup(null, {
      connections: [
        { ...mailbox("conn-g", "google", "accounts@ambermill.example"), state: "needs_sign_in" },
      ] as Array<AvalonConnection>,
    });
    await using view = await render(screen(), {
      router: "/avalon?settings=connections&at=avalon-own-connections",
    });
    await expect.element(page.getByText("Personal own connections")).toBeVisible();
    // The landing takes `at` away; the segment stays where it is.
    view.router!.history.replace("/avalon?settings=connections");
    await expect.element(page.getByText("Personal own connections")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Company, needs attention" }));
    await expect
      .element(page.getByText("accounts@ambermill.example", { exact: true }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Team" }));
    await expect
      .element(page.getByText("No teammate has connected mail", { exact: false }))
      .toBeVisible();
  });
});
