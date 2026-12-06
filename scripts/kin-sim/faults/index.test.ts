import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import { WsRpcGroup } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcSchema from "effect/rpc/RpcSchema";
import { expect, it } from "vite-plus/test";

import { generateFaults, renderFaultChecklist } from "./generate.ts";
import { contractMethods } from "./contracts.ts";
import { clientSiteIndex, faultMatrix, methods } from "./index.ts";

const clientIndex = clientSiteIndex();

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
    expect(
      faults?.map(({ action }) => action),
      method,
    ).toEqual([
      ...errors.map(({ example }) => ({ kind: "fail", error: example })),
      { kind: "delay", ms: 3000 },
      { kind: "hang" },
      { kind: "defect", message: expect.any(String) },
      ...(stream
        ? [
            { kind: "pace", itemMs: 1000 },
            { kind: "cut", afterItems: 1 },
            { kind: "drop", afterItems: 1 },
          ]
        : []),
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
    ["kin.chat.subscribe", "KinChatView", "KinLiveChat", "kinStreams.ts"],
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
