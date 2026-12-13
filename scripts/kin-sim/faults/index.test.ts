import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { AuthKinChatScope, WsRpcGroup, authScopeRequiredResponse } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { expect, it } from "vite-plus/test";

import { generateFaults, renderFaultChecklist } from "./generate.ts";
import { lintRuleMessage } from "./messages.ts";
import { contractMethods } from "./contracts.ts";
import { clientSiteIndex, faultMatrix, methods } from "./index.ts";

const clientIndex = clientSiteIndex();
// The type checker's first minute of work lands on whichever read comes first; done here, at
// load, it is not charged to one test's time limit. Reads are kept, so the tests reuse them.
for (const method of clientIndex.methods) clientIndex.read(method);

it("lists the WebSocket methods and generates a wire-decodable example for every error tag", () => {
  const inventory = contractMethods();
  expect(inventory.map(({ method }) => method)).toEqual([...WsRpcGroup.requests.keys()].sort());

  for (const { method, stream, errors } of inventory) {
    const rpc = WsRpcGroup.requests.get(method);
    if (!rpc) throw new Error(`Missing RPC ${method}`);
    expect(stream, method).toBe(RpcSchema.isStreamSchema(rpc.successSchema));
    const decode = Schema.decodeUnknownSync(
      Schema.toCodecJson(Rpc.exitSchema(rpc).error as Schema.Codec<unknown, unknown>),
    );
    const declaredTags = new Set<string>();
    for (const { tag, example } of errors) {
      const wireValue: unknown = JSON.parse(JSON.stringify(example));
      expect(decode(wireValue), `${method} ${tag}`).toMatchObject({ _tag: tag });
      expect(declaredTags.has(tag), `${method} ${tag}`).toBe(false);
      declaredTags.add(tag);
    }
  }
});

it("deterministically lists a unique actionable fault for each error and stream condition", () => {
  const matrix = faultMatrix();
  expect(faultMatrix()).toEqual(matrix);

  const ids = new Set<string>();
  for (const { method, stream, errors } of contractMethods()) {
    const faults = matrix[method];
    const rpc = WsRpcGroup.requests.get(method)!;
    const decode = Schema.decodeUnknownSync(
      Schema.toCodecJson(Rpc.exitSchema(rpc).error as Schema.Codec<unknown, unknown>),
    );
    const declared = (faults ?? []).flatMap(({ action }) =>
      action.kind === "fail" ? [decode(action.error)] : [],
    );
    const chat = declared.flatMap((one) =>
      typeof one === "object" && one !== null && "_tag" in one && one._tag === "KinChatError"
        ? [one]
        : [],
    );
    const kinChat = errors.some(({ tag }) => tag === "KinChatError");
    expect(declared.length, method).toBe(errors.length + (kinChat ? 14 : 0));
    expect(chat.length, method).toBe(kinChat ? 15 : 0);
    if (kinChat) {
      expect(
        new Set(chat.map((one) => ("reason" in one ? one.reason : undefined))).size,
        method,
      ).toBe(12);
      for (const field of ["mayHaveGone", "privateNow", "farAbove"])
        expect(
          chat.some((one) => field in one),
          `${method} ${field}`,
        ).toBe(true);
    }
    expect(
      faults?.map(({ action }) => action.kind),
      method,
    ).toEqual([
      ...declared.map(() => "fail"),
      "delay",
      "hang",
      "defect",
      ...(stream ? ["pace", "cut", "drop"] : []),
    ]);
    for (const rule of faults ?? []) {
      expect(rule.match.method).toBe(method);
      expect(rule.id).toMatch(/^fault\./);
      expect(ids.has(rule.id), rule.id).toBe(false);
      ids.add(rule.id);
    }
  }
});

const batches = Array.from({ length: Math.ceil(clientIndex.methods.length / 16) }, (_, index) => {
  const methods = clientIndex.methods.slice(index * 16, (index + 1) * 16);
  return { from: methods[0], to: methods.at(-1), methods };
});
it.each(batches)("indexes unique source locations from $from to $to", ({ methods }) => {
  for (const method of methods) {
    const sites = clientIndex.read(method);
    expect(sites.length, method).toBeGreaterThan(0);
    expect(new Set(sites.map(({ file, line }) => `${file}:${line}`)).size, method).toBe(
      sites.length,
    );
  }
});

it("cites shared adapters and the web and mobile code that consumes them", () => {
  const inventory = new Map(methods().map((method) => [method.method, method]));
  for (const [method, web, mobile, shared] of [
    ["kin.messages.send", "KinChatFeed", "KinComposer", "kinOutboxDelivery.ts"],
    ["kin.chat.subscribe", "Conversation", "KinLiveChat", "kinStreams.ts"],
    ["kin.mailRules.history", "KinMailRulePage", "RulePage", "kinMailRules.ts"],
  ] as const) {
    const entry = inventory.get(method);
    expect(entry?.surfaces, method).toEqual(expect.arrayContaining(["web", "mobile", "shared"]));
    expect(entry?.callSites, method).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ surface: "web", component: web, line: expect.any(Number) }),
        expect.objectContaining({ surface: "mobile", component: mobile, line: expect.any(Number) }),
        expect.objectContaining({ surface: "shared", file: expect.stringContaining(shared) }),
      ]),
    );
  }
  expect(inventory.get("kin.refreshes.subscribe")?.callSites).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        surface: "web",
        file: "apps/web/src/kin/KinChatList.tsx",
        line: expect.any(Number),
      }),
    ]),
  );
});

effectIt.layer(NodeServices.layer)("generated checklist", (it) => {
  it.effect("matches the RPC contracts and recorded client call sites", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const out = yield* fs.makeTempDirectoryScoped();
      yield* generateFaults({ check: false, out });
      yield* generateFaults({ check: true, out });
      const file = path.join(out, "README.generated.md");
      const existing = yield* fs.readFileString(file);
      const sites = Object.fromEntries(
        methods().flatMap(({ method, callSites }) =>
          callSites.length ? [[method, callSites]] : [],
        ),
      );
      const root = yield* path.fromFileUrl(new URL("../../../", import.meta.url));
      const expected = renderFaultChecklist(sites, (file) =>
        path.relative(out, path.join(root, file)),
      );
      expect(existing === expected, "Regenerate README.generated.md").toBe(true);
    }),
  );
});

it("accepts copy evidenced for a specific server method, rejecting invented or borrowed words", () => {
  const error = {
    _tag: "KinChatError",
    reason: "unavailable",
    message: "Too many changes waiting. Resume from the last received number.",
  };
  const rule = (method: string, message: string) => ({
    id: "evidence",
    match: { method },
    action: { kind: "fail" as const, error: { ...error, message } },
  });
  const methods = ["kin.work.list", "kin.work.subscribe"];
  expect(() => lintRuleMessage(rule("kin.work.subscribe", error.message), methods)).not.toThrow();
  expect(() =>
    lintRuleMessage(rule("kin.work.list", "Avalon Flow is unavailable."), methods),
  ).not.toThrow();
  expect(() => lintRuleMessage(rule("kin.work.list", error.message), methods)).toThrow(
    "no matching server message",
  );
  expect(() =>
    lintRuleMessage(
      rule("kin.work.subscribe", "This studio is missing a required setting."),
      methods,
    ),
  ).toThrow("no matching server message");
  expect(() => lintRuleMessage(rule("kin.work.*", error.message), methods)).toThrow(
    "kin.work.list",
  );
});

it("preserves both sources of client-record failure evidence", () => {
  const method = "kin.work.party";
  for (const [reason, message] of [
    ["unavailable", "Work is unavailable right now. Try again."],
    ["not_allowed", "Only the owner or a co-owner can open Clients for you."],
  ]) {
    const action = {
      kind: "fail" as const,
      error: { _tag: "KinChatError", reason, message },
    };
    const rule = { id: "client-record", match: { method }, action };
    expect(() => lintRuleMessage(rule, [method])).not.toThrow();
    expect(() =>
      lintRuleMessage(
        { ...rule, action: { ...action, error: { ...action.error, reason: "not_found" } } },
        [method],
      ),
    ).toThrow(/no matching server message/);
  }
});

it("keeps the web, phone and derived scenario rules source-backed", async () => {
  const { listScenarios } = await import("../core/scenarios.ts");
  const { checkScenarioFaults } = await import("./lint.ts");
  const owned = new Set([
    "chat-shell",
    "chat-messages",
    "clients",
    "dev-host",
    "docs-files",
    "other",
    "money",
    "scheduled",
    "settings",
    "work",
    "_faults",
  ]);
  const scenarios = (await listScenarios()).filter(({ path }) =>
    owned.has(path.split("/scenarios/")[1]?.split("/")[0] ?? ""),
  );
  const result = checkScenarioFaults(scenarios);
  expect(result.count).toBeGreaterThanOrEqual(9);
  expect(result.failures).toEqual([]);
});

it("checks device-scope and role refusals against their distinct server gates", async () => {
  const { deviceRefusalRule } = await import("./scenario-rules.ts");
  const method = "kin.chat.history";
  const rule = deviceRefusalRule(method);
  expect(() => lintRuleMessage(rule, [method])).not.toThrow();
  if (rule.action.kind !== "fail") throw new Error("Expected a refusal fixture");
  const wire = rule.action.error as Record<string, unknown>;
  for (const error of [
    { ...wire, message: "This device no longer has access." },
    { ...wire, requiredPermission: "kin:work" },
    { ...wire, requiredScope: "kin:work" },
  ]) {
    expect(() => lintRuleMessage({ ...rule, action: { kind: "fail", error } }, [method])).toThrow(
      /no matching server message/,
    );
  }
  const roleRefusal = {
    _tag: "EnvironmentAuthorizationError",
    message: "Only the owner or a co-owner can do that.",
    ...authScopeRequiredResponse(AuthKinChatScope),
  };
  const ownerMethod = "kin.host.statusList";
  expect(() =>
    lintRuleMessage(
      { ...rule, match: { method: ownerMethod }, action: { kind: "fail", error: roleRefusal } },
      [ownerMethod],
    ),
  ).not.toThrow();
  expect(() =>
    lintRuleMessage({ ...rule, action: { kind: "fail", error: roleRefusal } }, [method]),
  ).toThrow(/no matching server message/);
});

it("rejects the old decoded Pulse fixture, then accepts its encoded wire payload", async () => {
  const { KinPulseEvent } = await import("@t3tools/contracts");
  const { assertWireRule } = await import("../core/rules.ts");
  const codec = Schema.toCodecJson(KinPulseEvent);
  const input = {
    _tag: "snapshot",
    hash: "negative-control",
    read: { asOf: "2026-12-06T09:00:00.000Z", total: 0, facts: [] },
  } as const;
  const make = (value: unknown) => ({
    id: "pulse-wire-control",
    match: { method: "kin.pulse.subscribe" },
    action: { kind: "replace" as const, value },
  });
  const decoded = Schema.decodeSync(codec)(input);
  expect(() => assertWireRule(make(decoded))).toThrow(/invalid encoded replace/);
  expect(() => assertWireRule(make(Schema.encodeSync(codec)(decoded)))).not.toThrow();
});
