import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import {
  checkBundleBudgets,
  collectStaticClosure,
  formatBudgetTable,
  readBudgetConfig,
  resolveWebEntryRoots,
  type BundleBudgetConfig,
  type ViteManifest,
} from "./avalon-bundle-budget.ts";

const sampleManifest: ViteManifest = {
  "index.html": {
    file: "assets/index.js",
    isEntry: true,
    imports: ["_boot.js"],
    dynamicImports: ["_app-shell.js"],
  },
  "_boot.js": { file: "assets/boot.js" },
  "_app-shell.js": {
    file: "assets/app-shell.js",
    name: "app-shell",
    imports: ["_shared.js"],
    dynamicImports: ["_lazy-office.js"],
    css: ["assets/app-shell.css"],
  },
  "_shared.js": { file: "assets/shared.js" },
  "_lazy-office.js": { file: "assets/lazy-office.js" },
  "src/routes/_chat.tsx?tsr-split=component": {
    file: "assets/_chat.js",
    imports: ["_app-shell.js", "_avalon-start.js"],
  },
  "_avalon-start.js": {
    file: "assets/avalon-start.js",
    name: "avalon-start",
    imports: ["_shared.js"],
  },
  "src/routes/_chat.avalon.$environmentId.$orgId.$chatId.tsx?tsr-split=component": {
    file: "assets/avalon-chat.js",
    imports: ["_app-shell.js", "_avalon-start.js", "_chat-extra.js"],
  },
  "_chat-extra.js": { file: "assets/chat-extra.js" },
};

layer(NodeServices.layer)("avalon-bundle-budget", (it) => {
  it.effect("collects static JS and CSS closures and excludes dynamic lazy chunks", () =>
    Effect.gen(function* () {
      const roots = yield* resolveWebEntryRoots(sampleManifest);
      const shellFiles = yield* collectStaticClosure(sampleManifest, roots["web/app-shell"]!);
      const homeFiles = yield* collectStaticClosure(sampleManifest, roots["web/home"]!);
      const chatFiles = yield* collectStaticClosure(sampleManifest, roots["web/chat"]!);

      expect(shellFiles).toEqual([
        "assets/app-shell.css",
        "assets/app-shell.js",
        "assets/boot.js",
        "assets/index.js",
        "assets/shared.js",
      ]);
      expect(homeFiles).toContain("assets/_chat.js");
      expect(homeFiles).toContain("assets/avalon-start.js");
      expect(homeFiles).not.toContain("assets/avalon-chat.js");
      expect(homeFiles).not.toContain("assets/lazy-office.js");
      expect(chatFiles).toContain("assets/avalon-chat.js");
      expect(chatFiles).toContain("assets/chat-extra.js");
      expect(chatFiles).not.toContain("assets/lazy-office.js");
    }),
  );

  it.effect("measures web and phone outputs against budgets and formats failure tables", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tmp = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-bundle-budget-" });
        const webDist = path.join(tmp, "web");
        const phoneDir = path.join(tmp, "phone");
        yield* fs.makeDirectory(path.join(webDist, ".vite"), { recursive: true });
        yield* fs.makeDirectory(path.join(webDist, "assets"), { recursive: true });
        yield* fs.makeDirectory(path.join(phoneDir, "bundles"), { recursive: true });

        yield* fs.writeFileString(
          path.join(webDist, ".vite", "manifest.json"),
          JSON.stringify(sampleManifest),
        );
        const files: Record<string, string> = {
          "assets/index.js": "export const boot = 1;\n",
          "assets/boot.js": "export const guard = 2;\n",
          "assets/app-shell.js": "export const shell = 'a'.repeat(500);\n",
          "assets/app-shell.css": "body { color: #111; }\n",
          "assets/shared.js": "export const shared = 'b'.repeat(300);\n",
          "assets/lazy-office.js": "export const huge = 'z'.repeat(50000);\n",
          "assets/_chat.js": "export const layout = 'c'.repeat(200);\n",
          "assets/avalon-start.js": "export const home = 'd'.repeat(400);\n",
          "assets/avalon-chat.js": "export const chat = 'e'.repeat(600);\n",
          "assets/chat-extra.js": "export const extra = 'f'.repeat(800);\n",
        };
        for (const [rel, content] of Object.entries(files)) {
          yield* fs.writeFileString(path.join(webDist, rel), content);
        }

        yield* fs.writeFileString(
          path.join(phoneDir, "metadata.json"),
          JSON.stringify({
            version: 0,
            bundler: "metro",
            fileMetadata: {
              ios: { bundle: "bundles/ios.hbc", assets: [] },
              android: { bundle: "bundles/android.hbc", assets: [] },
            },
          }),
        );
        yield* fs.writeFileString(
          path.join(phoneDir, "bundles/ios.hbc"),
          "ios-bytecode-".repeat(200),
        );
        yield* fs.writeFileString(
          path.join(phoneDir, "bundles/android.hbc"),
          "android-bytecode-".repeat(200),
        );

        const passingConfig: BundleBudgetConfig = {
          marginPercent: 5,
          gzipLevel: 9,
          measuredCommit: "test",
          web: {
            "web/app-shell": {
              description: "App shell",
              measuredBytesGz: 100,
              budgetBytesGz: 5000,
              enforcedInCi: true,
            },
            "web/home": {
              description: "Home",
              measuredBytesGz: 150,
              budgetBytesGz: 5000,
              enforcedInCi: true,
            },
            "web/chat": {
              description: "Chat",
              measuredBytesGz: 200,
              budgetBytesGz: 5000,
              enforcedInCi: true,
            },
          },
          phone: {
            enforcedInCi: false,
            ciNote: "Not enforced in CI yet.",
            measureCommand: "expo export",
            platforms: {
              ios: {
                description: "iOS",
                measuredBytesRaw: 100,
                measuredBytesGz: 50,
                budgetBytesGz: 5000,
                enforcedInCi: false,
              },
              android: {
                description: "Android",
                measuredBytesRaw: 100,
                measuredBytesGz: 50,
                budgetBytesGz: 5000,
                enforcedInCi: false,
              },
            },
          },
        };
        const passPath = path.join(tmp, "pass.json");
        yield* fs.writeFileString(passPath, JSON.stringify(passingConfig));

        const passed = yield* checkBundleBudgets({
          budgetPath: passPath,
          webDist: Option.some(webDist),
          phoneExport: Option.some(phoneDir),
          skipWeb: false,
        });

        const tightConfig: BundleBudgetConfig = {
          ...passingConfig,
          web: {
            ...passingConfig.web,
            "web/chat": {
              ...passingConfig.web["web/chat"]!,
              budgetBytesGz: 10,
            },
          },
        };
        const failPath = path.join(tmp, "fail.json");
        yield* fs.writeFileString(failPath, JSON.stringify(tightConfig));

        const failed = yield* checkBundleBudgets({
          budgetPath: failPath,
          webDist: Option.some(webDist),
          phoneExport: Option.none(),
          skipWeb: false,
        });

        expect(passed.failed).toEqual([]);
        expect(passed.rows.map((row) => row.path)).toEqual([
          "web/app-shell",
          "web/home",
          "web/chat",
          "phone/android",
          "phone/ios",
        ]);
        expect(failed.failed.map((row) => row.path)).toEqual(["web/chat"]);
        const table = formatBudgetTable(failed.rows);
        expect(table).toContain("path");
        expect(table).toContain("measured");
        expect(table).toContain("budget");
        expect(table).toContain("difference");
        expect(table).toContain("web/chat");
        expect(table).toContain("FAIL");
      }),
    ),
  );

  it.effect(
    "commits a valid scripts/avalon-bundle-budget.json whose budgets allow at least measured bytes",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const budgetFile = path.join(import.meta.dirname, "avalon-bundle-budget.json");
        const config = yield* readBudgetConfig(budgetFile);

        expect(config.marginPercent).toBeGreaterThan(0);
        for (const [key, entry] of Object.entries(config.web)) {
          expect(entry.budgetBytesGz, key).toBeGreaterThanOrEqual(entry.measuredBytesGz);
        }
        for (const [key, entry] of Object.entries(config.phone.platforms)) {
          expect(entry.budgetBytesGz, key).toBeGreaterThanOrEqual(entry.measuredBytesGz);
        }
      }),
  );
});
