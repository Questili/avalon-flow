import "~/index.css";

import { KIN_MODEL_COST } from "@t3tools/client-runtime/kin/kinModelCost";
import { EnvironmentId, type KinWorkLane, ProviderInstanceId } from "@t3tools/contracts";
import { mFallback } from "gt-react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

vi.mock("../hooks/useSettings", () => ({
  useEnvironmentSettings: () => ({ kinNonClaudeAgents: false }),
}));
vi.mock("../providerInstances", () => ({
  providerInstanceEntriesFor: () => [
    {
      instanceId: "claudeAgent",
      driverKind: "claudeAgent",
      enabled: true,
      isAvailable: true,
      models: [],
    },
  ],
}));
vi.mock("../modelSelection", () => ({ getCustomModelOptionsByInstance: () => new Map() }));
vi.mock("../components/chat/ProviderModelPicker", () => ({ ProviderModelPicker: () => null }));
vi.mock("../components/chat/TraitsPicker", () => ({ TraitsPicker: () => null }));

import { render } from "../../test/render";
import { KinAgentModelPicker } from "./KinAgentModelPicker";

const picker = (model: string, lane?: KinWorkLane) => (
  <KinAgentModelPicker
    environmentId={EnvironmentId.make("env-1")}
    label="Model"
    selection={{ instanceId: ProviderInstanceId.make("claudeAgent"), model }}
    {...(lane === undefined ? {} : { lane })}
    onChange={() => {}}
  />
);

describe("KinAgentModelPicker cost advice", () => {
  it("warns when a heavy model is picked for background checks", async () => {
    await using _screen = await render(picker("claude-opus-5-5", "background"));
    await expect
      .element(page.getByText(mFallback(KIN_MODEL_COST.heavyRoutine)))
      .toBeInTheDocument();
  });

  it("notes the cost of a heavy model on an agent's own work and points at the lighter seat", async () => {
    await using _screen = await render(picker("claude-opus-5-5"));
    await expect.element(page.getByText(mFallback(KIN_MODEL_COST.heavyAgent))).toBeInTheDocument();
  });

  it("says nothing about cost for a lighter model", async () => {
    await using screen = await render(picker("claude-haiku-5-5", "background"));
    expect(screen.container.textContent).not.toContain("allowance");
  });
});
