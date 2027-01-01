import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import { AuthProvidersManageScope, type AuthSessionState } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { AvalonAgentId, AvalonChatId, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonAgentPage,
  AvalonAgentDefaults,
  AvalonLeadProfile,
} from "@t3tools/contracts/avalonLead";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useLocation } from "@tanstack/react-router";
import { useState } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

// The host: the agent's page as read, what Save sent, and a refusal it answers with when set.
const host = vi.hoisted(() => ({
  page: null as unknown,
  updates: [] as Array<unknown>,
  settings: [] as Array<ReadonlyArray<unknown>>,
  refuse: null as string | null,
  seesConnections: true,
  canUndo: true,
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts/avalonChat");
  const allowed = Atom.make(true);
  const denied = Atom.make(false);
  const empty = Atom.make(AsyncResult.success({ leads: [] }));
  const defaults = Atom.make(AsyncResult.success({ model: null }));
  const inherited = Atom.make(
    AsyncResult.success({ model: { instanceId: "invented", model: "invented-model" } }),
  );
  const instructions = Atom.make(AsyncResult.success({ body: "" }));
  const agentPage = Atom.make(() => AsyncResult.success(host.page)).pipe(Atom.keepAlive);
  const leads = Atom.make(() =>
    AsyncResult.success({ leads: [(host.page as AvalonAgentPage).profile] }),
  ).pipe(Atom.keepAlive);
  return {
    ...real,
    avalonClient: {
      ...real.avalonClient,
      agentPage: () => agentPage,
      leads: ({ environmentId }: { environmentId: string }) =>
        environmentId === "empty" || environmentId === "manager" ? empty : leads,
      agentDefaults: ({ environmentId }: { environmentId: string }) =>
        environmentId === "empty" ? defaults : inherited,
      memorySetVisibility: {
        ...real.avalonClient.memorySetVisibility,
        permissionAtom: () => allowed,
      },
      leadPause: { ...real.avalonClient.leadPause, permissionAtom: () => allowed },
      instructions: () => instructions,
      instructionsSet: { ...real.avalonClient.instructionsSet, permissionAtom: () => allowed },
      connectionAdd: {
        ...real.avalonClient.connectionAdd,
        permissionAtom: () => (host.seesConnections ? allowed : denied),
      },
      agentUndoChange: {
        ...real.avalonClient.agentUndoChange,
        permissionAtom: () => (host.canUndo ? allowed : denied),
      },
      leadResume: {
        ...real.avalonClient.leadResume,
        permissionAtom: () => allowed,
        run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.updates.push(input);
          return AsyncResult.success(finance);
        }),
      },
      leadUpdate: {
        label: "test:leadUpdate",
        permissionAtom: () => allowed,
        run: commandRun(async (_registry: unknown, { input }: { readonly input: unknown }) => {
          host.updates.push(input);
          return host.refuse === null
            ? AsyncResult.success((host.page as AvalonAgentPage).profile)
            : AsyncResult.failure(
                Cause.fail(new Refused({ reason: "not_allowed", message: host.refuse })),
              );
        }),
      },
    } as never,
  };
});

import "~/index.css";
import { act, render } from "../../test/render";
import { environmentSession } from "../state/session";
import { serverEnvironment } from "../state/server";
import { avalonClient } from "./avalonClient";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonAgentDetails } from "./AvalonAgentPage";
import { AvalonLeadDialogHost } from "./AvalonLeadDialog";
import { AvalonLeadSheet } from "./AvalonLeadSheet";
import { closeAvalonSettings, openAvalonSettings } from "./avalonSettingsAddress";
import { AvalonAgentsPage } from "./settings/AvalonAgentsPage";

// Ambermill, invented: its Finance agent.
const target = { environmentId: EnvironmentId.make("env-1"), orgId: AvalonOrgId.make("org-1") };
const finance: AvalonLeadProfile = {
  orgId: target.orgId,
  agentId: AvalonAgentId.make("ambermill-finance"),
  name: "Finance",
  domain: "finance",
  charter: "Invoices and the bank.",
  model: "invented-model",
  ownerChatId: AvalonChatId.make("chat-finance"),
  working: false,
  tracking: [],
} as unknown as AvalonLeadProfile;

function setup(refuse: string | null) {
  host.page = {
    profile: finance,
    model: { instanceId: "invented", model: "invented-model" },
    runsOn: { instanceId: "invented", model: "invented-model" },
    modelNote: null,
    character: null,
    teamAgent: false,
    usedThisMonth: { turns: 0, tokens: 0 },
    quietHours: { from: "20:00", to: "08:00" },
    connections: [],
    playbooks: [],
  };
  host.updates = [];
  host.settings = [];
  host.refuse = refuse;
  host.seesConnections = true;
  host.canUndo = true;
  appAtomRegistry.set(avalonLeadFormAtom, null);
  appAtomRegistry.refresh(
    avalonClient.agentPage({
      environmentId: target.environmentId,
      input: { orgId: target.orgId, agentId: finance.agentId },
    }),
  );
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonAgentDetails
      {...target}
      agentId={finance.agentId}
      activeAgents={2}
      onClose={(then) => then?.()}
      onOpenSettings={(...asked) => host.settings.push(asked)}
    />
    <AvalonLeadDialogHost />
  </AppAtomRegistryProvider>
);

async function editRemit(remit: string) {
  await expect.element(page.getByText("Invoices and the bank.")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Edit agent" }));
  const box = page.getByRole("textbox", { name: "What it's responsible for" });
  await userEvent.clear(box);
  await userEvent.type(box, remit);
  return box;
}

describe("an agent's page", () => {
  it("resumes a paused agent without expanding Advanced", async () => {
    setup(null);
    host.page = {
      ...(host.page as AvalonAgentPage),
      profile: { ...finance, paused: { at: "2026-12-01T00:00:00.000Z" } },
    };
    await using _screen = await render(screen());
    await expect.element(page.getByRole("button", { name: "Resume" })).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Resume" }));
    expect(host.updates).toEqual([{ orgId: target.orgId, agentId: finance.agentId }]);
  });
  it("leads straight to what the agent remembers", async () => {
    setup(null);
    await using _screen = await render(screen());

    await userEvent.click(page.getByRole("button", { name: "Memory" }));

    // Memory opens filtered to this agent, by its name.
    expect(host.settings).toEqual([["memory", "Finance"]]);
  });

  it("opens Team through its host, which keeps what is open underneath", async () => {
    setup(null);
    await using _screen = await render(screen());

    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await userEvent.click(page.getByRole("button", { name: "Team", exact: true }));

    expect(host.settings).toEqual([["team"]]);
  });

  it("saves a changed remit as only that change, once", async () => {
    setup(null);
    await using _screen = await render(screen());
    await editRemit("Invoices, the bank and payroll.");

    await userEvent.dblClick(page.getByRole("button", { name: "Save changes" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.updates).toEqual([
      {
        orgId: target.orgId,
        agentId: finance.agentId,
        charter: "Invoices, the bank and payroll.",
      },
    ]);
  });

  it("shows the host's refusal and keeps the remit as typed", async () => {
    setup("refused");
    await using _screen = await render(screen());
    const box = await editRemit("Invoices, the bank and payroll.");

    await userEvent.click(page.getByRole("button", { name: "Save changes" }));
    await expect
      .element(page.getByText("Only the person who set up this agent can change it."))
      .toBeVisible();
    await expect.element(box).toHaveValue("Invoices, the bank and payroll.");
  });

  it("lists the connections the host sent without a way to manage them, and says when there is nothing to show", async () => {
    setup(null);
    host.seesConnections = false;
    host.canUndo = false;
    host.page = {
      ...(host.page as AvalonAgentPage),
      connections: [{ label: "PostHog", account: null, paused: false }],
      changed: [],
    };
    appAtomRegistry.refresh(
      avalonClient.agentPage({
        environmentId: target.environmentId,
        input: { orgId: target.orgId, agentId: finance.agentId },
      }),
    );
    await using _screen = await render(screen());
    await expect.element(page.getByText("PostHog")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Connections" })).not.toBeInTheDocument();
    await expect.element(page.getByText("No playbooks to show.")).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await expect.element(page.getByText("No changes to show.")).toBeVisible();
    await expect
      .element(page.getByText("Undo puts back what it replaced."))
      .not.toBeInTheDocument();
  });
});

function LeadRoute() {
  const path = useLocation({ select: (location) => location.pathname });
  return path === "/avalon" ? <AvalonLeadDialogHost /> : null;
}

it("keeps the first agent draft through AI accounts when installed models are signed out", async () => {
  const environmentId = EnvironmentId.make("empty");
  appAtomRegistry.ensureNode(environmentSession.sessionStateAtom(environmentId)).setInitialValue(
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: [AuthProvidersManageScope],
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test-session",
      },
    }),
  );
  const providers = appAtomRegistry.ensureNode(serverEnvironment.providersValueAtom(environmentId));
  const provider: ServerProvider = {
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    installed: true,
    version: null,
    status: "error",
    auth: { status: "unauthenticated" },
    models: [{ slug: "invented-model", name: "Invented", isCustom: false, capabilities: null }],
    checkedAt: "2026-12-14T00:00:00.000Z",
    skills: [],
    slashCommands: [],
  };
  providers.setInitialValue([{ ...provider, status: "warning", auth: { status: "unknown" } }]);
  appAtomRegistry.set(avalonLeadFormAtom, { environmentId, orgId: target.orgId, lead: null });
  try {
    await using screen = await render(
      <AppAtomRegistryProvider>
        <LeadRoute />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    const name = page.getByRole("textbox", { name: "Name", exact: true });
    const charter = page.getByRole("textbox", { name: "What it's responsible for" });
    await userEvent.type(name, "Accounts");
    await userEvent.type(charter, "Checks invoices.");
    await expect.element(page.getByRole("status", { name: "Loading" })).toBeVisible();
    await expect.element(page.getByText(/No AI account is signed in/)).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Create agent" })).toBeDisabled();
    await act(() => providers.setInitialValue([provider]));
    await expect.element(page.getByText(/No AI account is signed in/)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Create agent" })).toBeDisabled();
    await userEvent.click(page.getByRole("button", { name: "Sign in to an AI account" }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.searchStr).toBe("?settings=providers&find=claudeAgent"),
    );
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    screen.router!.history.back();
    await expect.element(name).toHaveValue("Accounts");
    await expect.element(charter).toHaveValue("Checks invoices.");
    // Back in the form, it is a form like any other: nothing hides what is typed next.
    await userEvent.type(name, " team");
    await act(() => screen.router!.history.push("/avalon?settings=usage"));
    await expect.element(name).toHaveValue("Accounts team");
    await act(() => screen.router!.history.back());

    // Opened over Settings › Agents, it waits past other pages and comes back on Agents.
    await act(() => screen.router!.history.push("/avalon?settings=agents"));
    await act(() => signedOut(environmentId));
    await userEvent.click(page.getByRole("button", { name: "Sign in to an AI account" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await act(() => openAvalonSettings(screen.router!.history, "team"));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await act(() => openAvalonSettings(screen.router!.history, "agents"));
    await expect.element(name).toHaveValue("Accounts team");
  } finally {
    appAtomRegistry.set(avalonLeadFormAtom, null);
  }
});

/** An owner whose every AI account is signed out. */
function signedOut(environmentId: EnvironmentId) {
  appAtomRegistry.ensureNode(environmentSession.sessionStateAtom(environmentId)).setInitialValue(
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: [AuthProvidersManageScope],
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test-session",
      },
    }),
  );
  const providers = appAtomRegistry.ensureNode(serverEnvironment.providersValueAtom(environmentId));
  providers.setInitialValue([
    {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      driver: ProviderDriverKind.make("claudeAgent"),
      enabled: true,
      installed: true,
      version: null,
      status: "error",
      auth: { status: "unauthenticated" },
      models: [{ slug: "invented-model", name: "Invented", isCustom: false, capabilities: null }],
      checkedAt: "2026-12-15T00:00:00.000Z",
      skills: [],
      slashCommands: [],
    },
  ]);
}

it("tells the owner to sign in when adding a later agent and every provider is signed out", async () => {
  setup(null);
  const environmentId = target.environmentId;
  signedOut(environmentId);
  appAtomRegistry.set(avalonLeadFormAtom, { environmentId, orgId: target.orgId, lead: null });
  try {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <LeadRoute />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await expect.element(page.getByText(/No AI account is signed in/)).toBeVisible();
    await expect
      .element(page.getByRole("button", { name: "Sign in to an AI account" }))
      .toBeVisible();
    await expect.element(page.getByRole("button", { name: "Create agent" })).toBeDisabled();
  } finally {
    appAtomRegistry.set(avalonLeadFormAtom, null);
  }
});

it("a chat-only manager with no visible agents waits for and uses the company default", async () => {
  setup(null);
  const environmentId = EnvironmentId.make("manager");
  appAtomRegistry.ensureNode(environmentSession.sessionStateAtom(environmentId)).setInitialValue(
    AsyncResult.success<AuthSessionState>({
      authenticated: true,
      scopes: [AuthAvalonChatScope],
      auth: {
        policy: "loopback-browser",
        bootstrapMethods: [],
        sessionMethods: [],
        sessionCookieName: "test-session",
      },
    }),
  );
  appAtomRegistry
    .ensureNode(serverEnvironment.providersValueAtom(environmentId))
    .setInitialValue([]);
  const defaults = appAtomRegistry.ensureNode(
    avalonClient.agentDefaults({ environmentId, input: { orgId: target.orgId } }),
  );
  defaults.setInitialValue(AsyncResult.initial());
  appAtomRegistry.set(avalonLeadFormAtom, { environmentId, orgId: target.orgId, lead: null });
  try {
    await using _screen = await render(
      <AppAtomRegistryProvider>
        <LeadRoute />
      </AppAtomRegistryProvider>,
      { router: "/avalon" },
    );
    await userEvent.type(page.getByRole("textbox", { name: "Name", exact: true }), "Dispatch");
    await userEvent.type(
      page.getByRole("textbox", { name: "What it's responsible for" }),
      "Track orders.",
    );
    await expect.element(page.getByRole("status", { name: "Loading" })).toBeVisible();
    await expect.element(page.getByText(/No AI account is signed in/)).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Create agent" })).toBeDisabled();
    await act(() =>
      defaults.setInitialValue(
        AsyncResult.success<AvalonAgentDefaults>({
          orgId: target.orgId,
          chosen: false,
          model: { instanceId: ProviderInstanceId.make("invented"), model: "invented-model" },
        }),
      ),
    );
    await expect.element(page.getByText("invented-model")).toBeVisible();
    await expect.element(page.getByText(/No AI account is signed in/)).not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Create agent" })).toBeEnabled();
  } finally {
    appAtomRegistry.set(avalonLeadFormAtom, null);
  }
});

function ChatWithAgent() {
  const [open, setOpen] = useState(true);
  return (
    <AvalonLeadSheet
      open={open}
      onOpenChange={setOpen}
      about={{ kind: "own", lead: finance }}
      avatar={avalonAgentAvatar(finance.agentId)}
      environmentId={target.environmentId}
      chatId={finance.ownerChatId!}
      muted={false}
      pinned={null}
      ownsChat={false}
      activeAgents={2}
    />
  );
}

it("closes the agent's sheet over its chat when its model sends the owner to sign in", async () => {
  setup(null);
  await using screen = await render(
    <AppAtomRegistryProvider>
      <ChatWithAgent />
    </AppAtomRegistryProvider>,
    { router: "/avalon/env-1/org-1/chat-finance" },
  );
  await expect.element(page.getByRole("dialog", { name: "Finance" })).toBeVisible();
  await act(() => signedOut(target.environmentId));
  await userEvent.click(page.getByRole("button", { name: "Sign in to an AI account" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(screen.router!.state.location.href).toBe(
    "/avalon/env-1/org-1/chat-finance?settings=providers",
  );
});

it("asks before its sheet closes over typed instructions, and only then opens what comes next", async () => {
  setup(null);
  await using _screen = await render(
    <AppAtomRegistryProvider>
      <ChatWithAgent />
    </AppAtomRegistryProvider>,
    { router: "/avalon/env-1/org-1/chat-finance" },
  );
  const sheet = page.getByRole("dialog", { name: "Finance" });
  await expect.element(sheet).toBeVisible();
  await userEvent.click(sheet.getByRole("button", { name: "Edit", exact: true }).first());
  await userEvent.fill(page.getByRole("textbox"), "Short answers please");
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByText("Discard what you typed?")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Keep editing" }));
  await expect.element(page.getByRole("textbox")).toHaveValue("Short answers please");
  await userEvent.click(sheet.getByRole("button", { name: "Edit agent" }));
  await expect.element(page.getByText("Discard what you typed?")).toBeVisible();
  expect(appAtomRegistry.get(avalonLeadFormAtom)).toBeNull();
  await userEvent.click(page.getByRole("button", { name: "Discard" }));
  await expect.element(sheet).not.toBeInTheDocument();
  expect(appAtomRegistry.get(avalonLeadFormAtom)).not.toBeNull();
});

describe("an agent from Settings › Agents", () => {
  const AGENT = "?settings=agents&open=ambermill-finance";
  const renderAgents = (router: string) =>
    render(
      <AppAtomRegistryProvider>
        <AvalonAgentsPage {...target} />
        <AvalonLeadDialogHost />
      </AppAtomRegistryProvider>,
      { router },
    );

  it("opens as a page of Settings a reload keeps, Back to Agents, Close to the page under it", async () => {
    setup(null);
    {
      await using view = await renderAgents("/avalon?settings=agents");
      const search = () => view.router!.state.location.searchStr;
      await userEvent.click(page.getByRole("button", { name: "Open Finance" }));
      await expect.element(page.getByText("Invoices and the bank.")).toBeVisible();
      expect(search()).toBe(AGENT);
      expect(page.getByRole("dialog").query()).toBeNull();
      await userEvent.click(page.getByRole("button", { name: "Back to Agents" }));
      await expect.element(page.getByRole("button", { name: "Open Finance" })).toBeVisible();
      expect(search()).toBe("?settings=agents");
    }
    await using reloaded = await renderAgents(`/avalon${AGENT}`);
    await expect.element(page.getByText("Invoices and the bank.")).toBeVisible();
    closeAvalonSettings(reloaded.router!.history);
    await vi.waitFor(() => expect(reloaded.router!.state.location.href).toBe("/avalon"));
  });

  it("sends its model's sign-in to AI accounts, and Back returns to the agent", async () => {
    setup(null);
    await using view = await renderAgents("/avalon?settings=agents");
    const search = () => view.router!.state.location.searchStr;
    await userEvent.click(page.getByRole("button", { name: "Open Finance" }));
    await userEvent.click(page.getByRole("button", { name: "Advanced" }));
    await act(() => signedOut(target.environmentId));
    await userEvent.click(page.getByRole("button", { name: "Sign in to an AI account" }));
    await vi.waitFor(() => expect(search()).toBe("?settings=providers"));
    await act(() => view.router!.history.back());
    await vi.waitFor(() => expect(search()).toBe(AGENT));

    await userEvent.click(page.getByRole("button", { name: "Memory" }));
    await vi.waitFor(() => expect(search()).toBe("?settings=memory&find=Finance"));
    closeAvalonSettings(view.router!.history);
    await vi.waitFor(() => expect(view.router!.state.location.href).toBe("/avalon"));
  });

  it("stays on the agent's page after its edit is saved", async () => {
    setup(null);
    await using view = await renderAgents(`/avalon${AGENT}`);
    await editRemit("Invoices, the bank and payroll.");
    await userEvent.click(page.getByRole("button", { name: "Save changes" }));
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    expect(host.updates).toHaveLength(1);
    expect(view.router!.state.location.searchStr).toBe(AGENT);
    await expect.element(page.getByRole("button", { name: "Edit agent" })).toBeVisible();
  });
});
