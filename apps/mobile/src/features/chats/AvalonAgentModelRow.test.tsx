import { AVALON_MODEL_COST } from "@t3tools/client-runtime/avalon/avalonModelCost";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { mSource } from "gt-react-native";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

import type { ModelOption } from "../../lib/modelOptions";
import {
  AvalonAgentEffortAdvice,
  AvalonAgentEffortRow,
  AvalonAgentModelRow,
  useAvalonAgentModelOptions,
} from "./AvalonAgentModelRow";

const { serverConfig } = vi.hoisted(() => ({
  serverConfig: { current: null as ServerConfig | null },
}));

type Props = { readonly children?: ReactNode } & Record<string, unknown>;

vi.mock("react-native", () => ({
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  View: ({ children }: Props) => <div>{children}</div>,
  Pressable: ({ children }: Props) => <div>{children}</div>,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const actual = await importOriginal<typeof import("gt-react-native")>();
  return { ...actual, useMessages: () => actual.mSource };
});
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Props) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children, actions, onPressAction }: Props) => (
    <>
      {children}
      {(actions as { id: string }[]).map(({ id }) => (
        <button
          type="button"
          key={id}
          onClick={() =>
            (onPressAction as (event: unknown) => void)({ nativeEvent: { event: id } })
          }
        >
          {id}
        </button>
      ))}
    </>
  ),
}));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: () => serverConfig.current,
}));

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
    root.render(<AvalonAgentEffortAdvice value={options[0]!.selection} options={options} />),
  );
  unmount = () => act(async () => root.unmount());
  return container;
}

it("tells the owner a heavy model uses up the allowance and where to pair a lighter one", async () => {
  const container = await render("claude-opus-5-5");
  expect(container.textContent).toContain(mSource(AVALON_MODEL_COST.heavyAgent));
});

it("says nothing about cost for a lighter model", async () => {
  const container = await render("claude-haiku-5-5");
  expect(container.textContent).toBe("");
});

it("lists only signed-in providers in the phone model picker", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const provider = (id: string, authStatus: "authenticated" | "unauthenticated", slug: string) => ({
    instanceId: ProviderInstanceId.make(id),
    driver: ProviderDriverKind.make(id),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: authStatus === "authenticated" ? ("ready" as const) : ("error" as const),
    auth: { status: authStatus },
    models: [{ slug, name: slug, isCustom: false, capabilities: null }],
    checkedAt: "2026-12-15T00:00:00.000Z",
    skills: [],
    slashCommands: [],
  });
  serverConfig.current = {
    settings: { ...DEFAULT_SERVER_SETTINGS, avalonNonClaudeAgents: true },
    providers: [
      provider("claudeAgent", "authenticated", "claude-sonnet-4-6"),
      provider("codex", "unauthenticated", "gpt-5.3-codex"),
    ],
  } as unknown as ServerConfig;
  let seen: ReadonlyArray<string> = [];
  function Probe() {
    const { modelOptions } = useAvalonAgentModelOptions(EnvironmentId.make("env-1"));
    seen = modelOptions.map((item) => item.selection.instanceId);
    return null;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<Probe />));
  unmount = () => act(async () => root.unmount());
  expect(seen).toEqual(["claudeAgent"]);
  serverConfig.current = null;
});

it("changes the selected model and effort but ignores disabled menu events", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const selected = {
    ...option("a", "one"),
    capabilities: {
      optionDescriptors: [
        {
          type: "select",
          role: "reasoning",
          id: "effort",
          options: [{ id: "high", label: "High" }],
        },
      ],
    },
  } as unknown as ModelOption;
  const other = option("b", "two");
  const onPick = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  unmount = () => act(async () => root.unmount());
  for (const disabled of [true, false]) {
    const props = { value: selected.selection, options: [selected, other], disabled, onPick };
    await act(async () =>
      root.render(
        <>
          <AvalonAgentModelRow label="Model" {...props} />
          <AvalonAgentEffortRow label="Effort" {...props} />
        </>,
      ),
    );
    await act(async () => {
      for (const button of container.querySelectorAll("button"))
        if (["b:two", "high"].includes(button.textContent ?? "")) button.click();
    });
    if (disabled) expect(onPick).not.toHaveBeenCalled();
  }
  expect(onPick.mock.calls).toEqual([
    [other.selection],
    [{ ...selected.selection, options: [{ id: "effort", value: "high" }] }],
  ]);
});
