import { avalonAgentAvatar } from "@t3tools/client-runtime/avalon/avalonScreenState";
import {
  AuthProvidersManageScope,
  type AuthSessionState,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  type AvalonAgentPage,
  type AvalonLeadProfile,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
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
}));

vi.mock(import("./avalonClient"), async (importOriginal) => {
  const { commandRun } = await import("../../test/commandRun");
  const real = await importOriginal();
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const Cause = await import("effect/Cause");
  const { AvalonChatError: Refused } = await import("@t3tools/contracts");
  const allowed = Atom.make(true);
  const empty = Atom.make(AsyncResult.success({ leads: [] }));
  const defaults = Atom.make(AsyncResult.success({ model: null }));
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
        environmentId === "empty" ? empty : leads,
      agentDefaults: () => defaults,
      memorySetVisibility: {
        ...real.avalonClient.memorySetVisibility,
        permissionAtom: () => allowed,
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
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { appAtomRegistry, AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { AvalonAgentDetails } from "./AvalonAgentPage";
import { AvalonLeadDialogHost } from "./AvalonLeadDialog";
import { AvalonLeadSheet } from "./AvalonLeadSheet";
import { openAvalonSettings } from "./avalonSettingsAddress";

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
}

const screen = () => (
  <AppAtomRegistryProvider>
    <AvalonAgentDetails
      {...target}
      agentId={finance.agentId}
      activeAgents={2}
      onClose={() => {}}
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
  await userEvent.click(page.getByRole("button", { name: "Advanced" }));
  await act(() => signedOut(target.environmentId));
  await userEvent.click(page.getByRole("button", { name: "Sign in to an AI account" }));
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  expect(screen.router!.state.location.href).toBe(
    "/avalon/env-1/org-1/chat-finance?settings=providers",
  );
});
