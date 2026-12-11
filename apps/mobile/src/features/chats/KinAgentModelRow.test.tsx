import { KIN_MODEL_COST } from "@t3tools/client-runtime/kin/kinModelCost";
import { mFallback } from "gt-react-native";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { ModelOption } from "../../lib/modelOptions";
import { KinAgentEffortAdvice } from "./KinAgentModelRow";

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("gt-react-native")>();
  return { ...actual, useMessages: () => actual.mFallback };
});
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({ Menu: ({ children }: Props) => <>{children}</> }));
vi.mock("../../state/entities", () => ({ useEnvironmentServerConfig: () => null }));

const option = (driver: string, model: string) =>
  ({
    key: `${driver}:${model}`,
    slug: model,
    label: model,
    subtitle: "",
    providerKey: driver,
    providerLabel: driver,
    providerDriver: driver,
    isDefault: false,
    isLegacy: false,
    capabilities: null,
    selection: { instanceId: driver, model },
  }) as unknown as ModelOption;

let unmount: (() => Promise<void>) | null = null;
afterEach(async () => {
  await unmount?.();
  unmount = null;
});

async function render(model: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const options = [option("claudeAgent", model)];
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () =>
    root.render(<KinAgentEffortAdvice value={options[0]!.selection} options={options} />),
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

it("tells the owner a heavy model uses up the allowance and where to pair a lighter one", async () => {
  const container = await render("claude-opus-5-5");
  expect(container.textContent).toContain(mFallback(KIN_MODEL_COST.heavyAgent));
});

it("says nothing about cost for a lighter model", async () => {
  const container = await render("claude-haiku-5-5");
  expect(container.textContent).toBe("");
});
