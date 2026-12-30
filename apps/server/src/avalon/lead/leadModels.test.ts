import { assert, describe, expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { matchModel } from "./agentUpdate.ts";
import {
  backgroundWake,
  chooseLeadModel,
  helperModelRefusal,
  avalonAgentModels,
  avalonHelperProviders,
  leadModelProblem,
  leadProviderProblem,
  modelNotOffered,
  providerModelProblem,
} from "./leadModels.ts";

const settings = Schema.decodeSync(ServerSettings)({
  providerInstances: {
    avalonVerifyScript: {
      driver: "acpRegistry",
      config: { source: "local", commandPath: "node", commandArgs: ["script-agent.ts"] },
    },
    codex: { driver: "codex" },
    antigravity: { driver: "antigravity" },
  },
});
const on = (instanceId: string) => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model: "m",
});

it.each([
  ["APIError", "Model fixture/model not found", true],
  ["-32602", "Unknown model: fixture/model", true],
  ["model_not_found", "fixture/model", true],
  ["APIError", "Model other not found", false],
  ["APIError", "Rate limit exceeded for fixture/model", false],
] as const)("classifies model refusal %s: %s", (code, message, expected) => {
  expect(modelNotOffered({ code, message }, "fixture/model")).toBe(expected);
});

describe("leadProviderProblem", () => {
  it.each([
    ["Claude, anywhere", "claudeAgent", false, false, false],
    ["the scripted agent, off a dev server", "avalonVerifyScript", false, false, true],
    ["the scripted agent, on a dev server", "avalonVerifyScript", true, false, false],
    ["Codex, without the switch", "codex", false, false, false],
    ["OpenCode, without the switch", "opencode", false, false, false],
    ["Codex, with the host's switch on", "codex", false, true, false],
    ["another ACP instance, even with the switch on", "avalonVerifyScript", false, true, true],
    ["Antigravity, on a dev server with the switch on", "antigravity", true, true, false],
    ["Antigravity, on a dev server with the switch off", "antigravity", true, false, false],
    ["Antigravity, off a dev server with the switch on", "antigravity", false, true, false],
  ] as const)("%s", (_name, instanceId, devServer, codex, refused) => {
    expect(
      leadProviderProblem(
        { ...settings, avalonNonClaudeAgents: codex },
        on(instanceId),
        devServer,
      ) !== undefined,
    ).toBe(refused);
  });
});

const claude = (models: ReadonlyArray<string>, enabled = true) =>
  ({
    instanceId: ProviderInstanceId.make("claudeAgent"),
    driver: "claudeAgent",
    enabled,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: models.map((slug) => ({
      slug,
      name: slug.replace("claude-", "Claude ").replace(/-/g, " "),
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Reasoning",
            type: "select" as const,
            options: [
              { id: "default", label: "Default", isDefault: true },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    })),
  }) as unknown as ServerProvider;
const pick = (model: string) => ({ instanceId: ProviderInstanceId.make("claudeAgent"), model });

it.effect.each([
  [true, true, true],
  [false, true, true],
  [true, false, true],
  [false, false, true],
] as const)("offers Antigravity models (switch %s, dev %s)", ([enabled, devServer, offered]) =>
  Effect.sync(() => {
    const gemini = {
      ...claude(["invented-neon"]),
      instanceId: ProviderInstanceId.make("antigravity"),
      driver: ProviderDriverKind.make("antigravity"),
    } satisfies ServerProvider;
    assert.deepStrictEqual(
      avalonAgentModels([gemini], enabled, devServer).map(({ model }) => model.slug),
      offered ? ["invented-neon"] : [],
    );
  }),
);

it.each([
  ["empty", [], false],
  ["bills only", ["bills.read"], true],
  ["watchdog and bills", ["watchdog", "bills.read"], true],
  ["bills and a person's message", ["bills.read", "chat.message"], false],
  ["pulse only", ["pulse"], false],
] as const)("classifies a background wake-up: %s", (_name, tags, background) => {
  expect(backgroundWake(tags)).toBe(background);
});

describe("chooseLeadModel", () => {
  const providers = [claude(["claude-sonnet-4-6", "claude-haiku-4-5"])];
  const problemOf = (model: ReturnType<typeof pick>) =>
    leadModelProblem(settings, providers, model);
  it("runs on the agent's own model when the host offers it", () => {
    const own = pick("claude-sonnet-4-6");
    assert.deepStrictEqual(chooseLeadModel({ own, companyDefault: null, problemOf }), {
      model: own,
      note: null,
    });
  });
  it("falls back to the company default and says why when its model is gone", () => {
    const chosen = chooseLeadModel({
      own: pick("claude-opus-3"),
      companyDefault: pick("claude-sonnet-4-6"),
      problemOf,
    });
    assert.strictEqual(chosen.model.model, "claude-sonnet-4-6");
    assert.match(chosen.note ?? "", /claude-opus-3 isn't offered.*company default/);
  });
  it("keeps its own when the default can't run either, so the turn is refused as before", () => {
    const chosen = chooseLeadModel({
      own: pick("claude-opus-3"),
      companyDefault: pick("claude-opus-2"),
      problemOf,
    });
    assert.strictEqual(chosen.model.model, "claude-opus-3");
  });
  it("treats a switched-off Claude as unavailable", () => {
    assert.match(
      leadModelProblem(
        settings,
        [claude(["claude-sonnet-4-6"], false)],
        pick("claude-sonnet-4-6"),
      ) ?? "",
      /isn't available/,
    );
  });
});

describe("providerModelProblem", () => {
  const listing = (driver: string, models: ReadonlyArray<string>, extra: object = {}) =>
    ({
      instanceId: ProviderInstanceId.make(driver),
      driver: ProviderDriverKind.make(driver),
      enabled: true,
      installed: true,
      status: "ready",
      auth: { status: "authenticated" },
      models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
      ...extra,
    }) as unknown as ServerProvider;
  const gone = (provider: ServerProvider, model: string) =>
    providerModelProblem(settings, provider, model) !== undefined;

  it("finds a model gone from first-party Claude's list, which always says it may be incomplete", () => {
    expect(
      gone(
        listing("claudeAgent", ["claude-haiku-4-5"], { modelsIncomplete: true }),
        "claude-opus-3",
      ),
    ).toBe(true);
  });
  it("trusts no incomplete list from a custom Claude endpoint or Bedrock", () => {
    for (const type of ["customEndpoint", "bedrock"])
      expect(
        gone(
          listing("claudeAgent", ["claude-haiku-4-5"], {
            modelsIncomplete: true,
            auth: { status: "authenticated", type },
          }),
          "gateway-model",
        ),
      ).toBe(false);
  });
  it("blames a signed-out Codex's sign-in, not its model", () => {
    const signedOut = { auth: { status: "unauthenticated" } };
    expect(
      gone(listing("codex", ["my-custom"], { ...signedOut, status: "error" }), "gpt-5.5"),
    ).toBe(false);
    expect(gone(listing("codex", ["my-custom"], signedOut), "gpt-5.5")).toBe(false);
    expect(gone(listing("codex", ["gpt-5.4"]), "gpt-5.5")).toBe(true);
  });
  it("reads nothing from an ACP agent's cold-start placeholder, only from its full check", () => {
    const unknown = { auth: { status: "unknown" } };
    expect(gone(listing("acpRegistry", ["default"], unknown), "script")).toBe(false);
    const checked = {
      ...unknown,
      nativeSessions: { canList: false, canLoad: true, canResume: false, canDelete: false },
    };
    expect(gone(listing("acpRegistry", ["script"], checked), "script")).toBe(false);
    expect(gone(listing("acpRegistry", ["script-b"], checked), "script")).toBe(true);
  });
  it("keeps the old reading for a driver Avalon runs no agent on", () => {
    expect(gone(listing("kiro", ["auto"], { status: "warning" }), "claude-sonnet-4")).toBe(true);
  });
});

describe("matchModel", () => {
  const providers = [claude(["claude-opus-4-6", "claude-sonnet-4-6"])];
  const current = pick("claude-opus-4-6");
  it("finds a model by the owner's words, with an effort it has", () => {
    assert.deepStrictEqual(matchModel(providers, "Sonnet", undefined, current), {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
    });
    assert.deepStrictEqual(matchModel(providers, "sonnet", "High", current), {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-4-6",
      options: [{ id: "effort", value: "high" }],
    });
  });
  it("finds a Codex model, with its reasoning effort, without the legacy switch", () => {
    const codex = {
      ...claude(["gpt-6-astra"]),
      instanceId: ProviderInstanceId.make("codex"),
      driver: "codex",
      models: claude(["gpt-6-astra"]).models.map((model) => ({
        ...model,
        name: "GPT-6 Astra",
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select" as const,
              options: [
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      })),
    } as unknown as ServerProvider;
    assert.deepStrictEqual(matchModel([...providers, codex], "astra", "high", current), {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6-astra",
      options: [{ id: "reasoningEffort", value: "high" }],
    });
  });
  it("says what it has when the words name nothing offered", () => {
    assert.match(String(matchModel(providers, "gpt", undefined, current)), /no model called gpt/);
    assert.match(String(matchModel(providers, "sonnet", "turbo", current)), /no turbo effort/);
  });
});

const host = Schema.decodeSync(ServerSettings)({
  providerModelPreferences: {
    claudeAgent: {
      hiddenModels: ["invented-moth", "invented-wren"],
      refusedAt: { "invented-wren": 1_795_424_400_000 },
    },
  },
});

describe("helperModelRefusal", () => {
  const model = (slug: string, name: string, extra: object = {}) => ({
    slug,
    name,
    isCustom: false,
    ...extra,
  });
  const provider = (instanceId: string, driver: string, models: ReadonlyArray<object>) =>
    ({
      instanceId: ProviderInstanceId.make(instanceId),
      driver,
      enabled: true,
      installed: true,
      models,
    }) as unknown as ServerProvider;
  const providers = [
    provider("claudeAgent", "claudeAgent", [
      model("invented-quill", "Invented Quill", { aliases: ["quill"] }),
      model("invented-ember", "Invented Ember", { isLegacy: true }),
      model("invented-moth", "Invented Moth"),
      model("invented-wren", "Invented Wren"),
    ]),
    provider("codex", "codex", [model("invented-lark", "Invented Lark")]),
  ];
  const own = ProviderInstanceId.make("claudeAgent");
  const refusal = (
    target: Parameters<typeof helperModelRefusal>[0]["target"],
    known: ReadonlyArray<ServerProvider> | null = providers,
  ) =>
    helperModelRefusal({
      settings: host,
      providers: known,
      devServer: false,
      callerInstanceId: own,
      target,
    });
  const ALLOWED =
    "invented-quill (Invented Quill), invented-ember (Invented Ember) on claudeAgent; invented-lark (Invented Lark) on codex";

  it.each([
    ["no target", undefined],
    [
      "another offered provider",
      { providerInstanceId: ProviderInstanceId.make("codex"), model: "invented-lark" },
    ],
    ["the provider default", { providerInstanceId: ProviderInstanceId.make("codex") }],
    ["no model named", { isolation: "worktree" } as never],
    ["its own provider, no model", { providerInstanceId: own }],
    ["a listed model", { model: "invented-quill" }],
    ["a listed older model", { model: "invented-ember" }],
    ["an alias the provider lists", { model: "quill" }],
  ] as const)("starts the task on %s", (_name, target) => {
    assert.isUndefined(refusal(target));
  });

  it.each([
    [
      "an id the provider doesn't list",
      { model: "invented-sparrow" },
      "claudeAgent doesn't offer it",
    ],
    [
      "a model the owner hid",
      { model: "invented-moth" },
      "it's switched off in this server's model list",
    ],
    [
      "a model this server's provider refused",
      { model: "invented-wren" },
      "this server's provider refused it on 2026-11-23",
    ],
    [
      "a listed model on a provider agents may not use",
      { providerInstanceId: ProviderInstanceId.make("cursor"), model: "invented-lark" },
      "Avalon Flow's agents don't run on cursor",
    ],
    [
      "another provider with no model named",
      { providerInstanceId: ProviderInstanceId.make("cursor") },
      "Avalon Flow's agents don't run on cursor",
    ],
    [
      "a provider this server doesn't have",
      { providerInstanceId: ProviderInstanceId.make("claudeSpare"), model: "invented-quill" },
      "Avalon Flow's agents don't run on claudeSpare",
    ],
  ] as const)("refuses %s, naming what it may use", (_name, target, why) => {
    const text = refusal(target) ?? "";
    assert.include(text, why);
    assert.include(text, ALLOWED);
    const offered = text.split("Models you may use")[1] ?? "";
    assert.notInclude(offered, "invented-moth");
    assert.notInclude(offered, "invented-wren");
    assert.include(offered, "invented-lark");
    assert.include(text, "leave target.model and target.providerInstanceId out");
  });

  it("says the exact refusal an agent reads", () => {
    assert.strictEqual(
      refusal({ model: "invented-sparrow" }),
      `Avalon Flow didn't start this task on invented-sparrow: claudeAgent doesn't offer it. Nothing started, and no one was told. Models you may use, as target.model with its target.providerInstanceId: ${ALLOWED}. Or leave target.model and target.providerInstanceId out, and it runs on your own model.`,
    );
  });

  it("refuses a named model while the providers can't be read, and runs one named none", () => {
    for (const known of [null, [provider("claudeAgent", "claudeAgent", [])]]) {
      const text = refusal({ model: "invented-quill" }, known) ?? "";
      assert.include(text, "Avalon Flow can't read claudeAgent's model list right now");
      assert.include(text, "runs on your own model");
      assert.isUndefined(refusal(undefined, known));
      assert.isUndefined(refusal({ providerInstanceId: own }, known));
    }
  });

  it("offers orchestrator_capabilities only what a helper may run on", () => {
    assert.deepStrictEqual(
      avalonHelperProviders(host, providers).map((one) => [
        one.instanceId,
        one.models.map((listed) => listed.slug),
      ]),
      [
        ["claudeAgent", ["invented-quill", "invented-ember"]],
        ["codex", ["invented-lark"]],
      ],
    );
    assert.deepStrictEqual(
      avalonHelperProviders({ ...host, avalonNonClaudeAgents: true }, providers).map(
        (one) => one.instanceId,
      ),
      ["claudeAgent", "codex"],
    );
  });
});
