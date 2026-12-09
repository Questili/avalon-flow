import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { KIN_PROVIDER_FACTS, kinAgentProvidersSummary } from "@t3tools/contracts";
import * as NetService from "@t3tools/shared/Net";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as TestConsole from "effect/testing/TestConsole";
import { Command } from "effect/cli";
import * as NodeUtil from "node:util";

import { kinCommand } from "./lead.ts";

const layer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  NetService.layer,
  TestConsole.layer,
);

const SETUP_DOCS = [
  { path: "README.md", providersLink: "docs/kin/providers.md" },
  { path: "docs/kin/KT.md", providersLink: "providers.md" },
  { path: "ops/kin/host/README.md", providersLink: "docs/kin/providers.md" },
] as const;

const BANNED_SETUP_PHRASES = [
  /Each agent runs on Claude/i,
  /A lead must run on Claude/i,
  /Only Claude sessions get/i,
  /Delegated tasks can use any provider/i,
  /both must be Claude instances/i,
  /a lead runs only on Claude/i,
  /on a Claude instance/i,
] as const;

it.effect("derives `kin lead create --help` --model wording from KIN_PROVIDER_FACTS", () =>
  Effect.gen(function* () {
    yield* Command.runWith(kinCommand, { version: "0.0.0" })(["lead", "create", "--help"]);
    const rawHelp = NodeUtil.stripVTControlCharacters((yield* TestConsole.logLines).join("\n"));
    const normalizedHelp = rawHelp.replace(/\s+/g, " ");

    expect(normalizedHelp).toContain(kinAgentProvidersSummary());
    for (const facts of KIN_PROVIDER_FACTS) {
      expect(normalizedHelp).toContain(facts.label);
    }
    expect(normalizedHelp).not.toMatch(/on a Claude instance/i);
  }).pipe(Effect.provide(layer)),
);

it.effect("setup docs link to providers.md and avoid stale Claude-only or two-model claims", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const repoRoot = path.resolve(import.meta.dirname, "../../../../..");

    for (const doc of SETUP_DOCS) {
      const content = yield* fs.readFileString(path.join(repoRoot, doc.path));
      expect(content, `${doc.path} should link to ${doc.providersLink}`).toContain(
        doc.providersLink,
      );
      for (const banned of BANNED_SETUP_PHRASES) {
        expect(content, `${doc.path} matched banned phrase ${banned}`).not.toMatch(banned);
      }
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
