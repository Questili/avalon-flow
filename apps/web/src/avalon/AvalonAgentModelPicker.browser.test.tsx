import "~/index.css";

import { RegistryProvider } from "@effect/atom-react";
import { AVALON_LEAD_MODELS } from "@t3tools/client-runtime/avalon/avalonLeadPresentation";
import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import {
  type AuthEnvironmentScope,
  AuthProvidersManageScope,
  type AuthSessionState,
} from "@t3tools/contracts/auth";
import type { AvalonWorkLane } from "@t3tools/contracts/avalonModelRouting";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { mSource } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

const pickerState = vi.hoisted(() => ({
  avalonNonClaudeAgents: false,
  entries: [] as ReadonlyArray<{
    readonly instanceId: string;
    readonly driverKind: string;
    readonly enabled: boolean;
    readonly isAvailable: boolean;
    readonly models: ReadonlyArray<unknown>;
  }>,
  renderedEntries: null as ReadonlyArray<{ readonly instanceId: string }> | null,
}));

vi.mock("../hooks/useSettings", () => ({
  useEnvironmentSettings: () => ({ avalonNonClaudeAgents: pickerState.avalonNonClaudeAgents }),
}));
vi.mock("../providerInstances", () => ({
  providerInstanceEntriesFor: () => pickerState.entries,
}));
vi.mock("../modelSelection", () => ({ getCustomModelOptionsByInstance: () => new Map() }));
vi.mock("../components/chat/ProviderModelPicker", () => ({
  ProviderModelPicker: (props: {
    readonly instanceEntries: ReadonlyArray<{ readonly instanceId: string }>;
  }) => {
    pickerState.renderedEntries = props.instanceEntries;
    return <div data-testid="provider-model-picker" />;
  },
}));
vi.mock("../components/chat/TraitsPicker", () => ({ TraitsPicker: () => null }));

import { render } from "../../test/render";
import { serverEnvironment } from "../state/server";
import { environmentSession } from "../state/session";
import { AvalonAgentModelPicker } from "./AvalonAgentModelPicker";

const envId = EnvironmentId.make("env-1");

const providerOf = (
  id: string,
  authStatus: "authenticated" | "unauthenticated",
): ServerProvider => ({
  instanceId: ProviderInstanceId.make(id),
  driver: ProviderDriverKind.make(id),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: authStatus === "authenticated" ? "ready" : "error",
  auth: { status: authStatus },
  models: [],
  checkedAt: "2026-12-15T00:00:00.000Z",
  skills: [],
  slashCommands: [],
});

const entryOf = (id: string) => ({
  instanceId: id,
  driverKind: id,
  enabled: true,
  isAvailable: true,
  models: [],
});

const picker = (
  model: string,
  lane?: AvalonWorkLane,
  providers: ReadonlyArray<ServerProvider> = [providerOf("claudeAgent", "authenticated")],
  scopes: ReadonlyArray<AuthEnvironmentScope> = [AuthProvidersManageScope],
) => {
  pickerState.renderedEntries = null;
  const session: AuthSessionState = {
    authenticated: true,
    scopes,
    auth: {
      policy: "loopback-browser",
      bootstrapMethods: [],
      sessionMethods: [],
      sessionCookieName: "test-session",
    },
  };
  return (
    <RegistryProvider
      initialValues={[
        Atom.initialValue(serverEnvironment.providersValueAtom(envId), providers),
        Atom.initialValue(environmentSession.sessionStateAtom(envId), AsyncResult.success(session)),
      ]}
    >
      <AvalonAgentModelPicker
        environmentId={envId}
        label="Model"
        selection={{ instanceId: ProviderInstanceId.make("claudeAgent"), model }}
        {...(lane === undefined ? {} : { lane })}
        onChange={() => {}}
      />
    </RegistryProvider>
  );
};

describe("AvalonAgentModelPicker cost advice", () => {
  it("warns when a heavy model is picked for background checks", async () => {
    pickerState.avalonNonClaudeAgents = false;
    pickerState.entries = [entryOf("claudeAgent")];
    await using _screen = await render(picker("claude-opus-5-5", "background"));
    await expect
      .element(page.getByText(mSource(AVALON_MODEL_COST.heavyRoutine)))
      .toBeInTheDocument();
  });

  it("notes the cost of a heavy model on an agent's own work and points at the lighter seat", async () => {
    pickerState.avalonNonClaudeAgents = false;
    pickerState.entries = [entryOf("claudeAgent")];
    await using _screen = await render(picker("claude-opus-5-5"));
    await expect.element(page.getByText(mSource(AVALON_MODEL_COST.heavyAgent))).toBeInTheDocument();
  });

  it("says nothing about cost for a lighter model", async () => {
    pickerState.avalonNonClaudeAgents = false;
    pickerState.entries = [entryOf("claudeAgent")];
    await using screen = await render(picker("claude-haiku-5-5", "background"));
    expect(screen.container.textContent).not.toContain("allowance");
  });
});

describe("AvalonAgentModelPicker signed-in providers", () => {
  it("lists only signed-in providers for later agents too", async () => {
    pickerState.avalonNonClaudeAgents = true;
    pickerState.entries = [entryOf("claudeAgent"), entryOf("codex")];
    await using _screen = await render(
      picker("claude-sonnet-4-6", undefined, [
        providerOf("claudeAgent", "authenticated"),
        providerOf("codex", "unauthenticated"),
      ]),
    );
    expect(pickerState.renderedEntries?.map((entry) => entry.instanceId)).toEqual(["claudeAgent"]);
  });

  it("says where to sign in when no provider is signed in", async () => {
    pickerState.avalonNonClaudeAgents = false;
    pickerState.entries = [entryOf("claudeAgent")];
    await using screen = await render(
      picker("claude-sonnet-4-6", undefined, [providerOf("claudeAgent", "unauthenticated")]),
    );
    expect(pickerState.renderedEntries).toBeNull();
    await expect
      .element(page.getByText(mSource(AVALON_LEAD_MODELS.none), { exact: false }))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: mSource(AVALON_LEAD_MODELS.signIn) }));
    await vi.waitFor(() =>
      expect(screen.router!.state.location.searchStr).toBe("?settings=providers"),
    );
  });

  it("tells a session without provider management to ask the owner when none is signed in", async () => {
    pickerState.avalonNonClaudeAgents = false;
    pickerState.entries = [entryOf("claudeAgent")];
    await using _screen = await render(
      picker("claude-sonnet-4-6", undefined, [providerOf("claudeAgent", "unauthenticated")], []),
    );
    expect(pickerState.renderedEntries).toBeNull();
    await expect.element(page.getByText(mSource(AVALON_LEAD_MODELS.askOwner))).toBeVisible();
    expect(
      page.getByRole("button", { name: mSource(AVALON_LEAD_MODELS.signIn) }).query(),
    ).toBeNull();
  });
});
