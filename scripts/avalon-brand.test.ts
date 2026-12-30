import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as TestConsole from "effect/testing/TestConsole";

import { avalonBrand } from "./avalon-brand.ts";
import {
  brandSource,
  isAllowedLeak,
  matchesAny,
  parseBrandRules,
} from "./lib/avalonBrandEngine.ts";
import { applyGuards, GUARDS, type Guard } from "./lib/avalonBrandGuards.ts";
import { decodeBrandVersion, versionGuards } from "./lib/avalonBrandVersion.ts";

// Real git and a real filesystem, so these run on the wall clock.
const TestLayer = Layer.mergeAll(NodeServices.layer, TestConsole.layer);

const RULES = `text:
  - files: [app/name.ts]
    from: T3 Code
    to: Avalon
ignore: []
leaks:
  allow: []
`;

/** A git repo with one tracked file and the untracked branding folder, like a real checkout. */
const makeRepo = Effect.fn("makeRepo")(function* (options: {
  readonly rules?: string;
  readonly assets?: Record<string, string>;
  readonly app?: string;
  readonly files?: Record<string, string>;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-brand-test-" });
  const repo = path.join(root, "repo");
  yield* fs.makeDirectory(path.join(repo, "app"), { recursive: true });
  yield* fs.writeFileString(
    path.join(repo, "app/name.ts"),
    options.app ?? 'export const name = "T3 Code";\n',
  );
  for (const [file, content] of Object.entries(options.files ?? {})) {
    yield* fs.makeDirectory(path.dirname(path.join(repo, file)), { recursive: true });
    yield* fs.writeFileString(path.join(repo, file), content);
  }
  yield* fs.makeDirectory(path.join(repo, "branding/assets"), { recursive: true });
  yield* fs.writeFileString(path.join(repo, "branding/rules.yaml"), options.rules ?? RULES);
  for (const [file, content] of Object.entries(options.assets ?? {})) {
    const destination = path.join(repo, "branding/assets", file);
    yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
    yield* fs.writeFileString(destination, content);
  }
  for (const args of [
    ["init", "-q"],
    ["add", "app", ...Object.keys(options.files ?? {})],
  ]) {
    yield* spawner.string(ChildProcess.make("git", args, { cwd: repo }));
  }
  return { root, repo };
});

const brand = (
  repo: string,
  target: string,
  options: {
    readonly check?: boolean;
    readonly updateDriftBaseline?: boolean;
    readonly guards?: ReadonlyArray<Guard>;
    readonly useDefaultGuards?: boolean;
    readonly scan?: boolean;
    readonly scope?: ReadonlyArray<string>;
    readonly inPlace?: boolean;
  } = {},
) =>
  avalonBrand({
    scan: options.scan ?? false,
    scope: options.scope ?? [],
    inPlace: options.inPlace ?? false,
    repoRoot: repo,
    target: Option.some(target),
    rules: Option.none(),
    check: options.check ?? false,
    updateDriftBaseline: options.updateDriftBaseline ?? false,
    skipTypecheck: true,
    ...(options.useDefaultGuards ? {} : { guards: options.guards ?? [] }),
  });

const sha256 = (text: string) =>
  Effect.promise(() => crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).pipe(
    Effect.map((digest) =>
      Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""),
    ),
  );

const failure = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.message),
  );

describe("avalon-brand", () => {
  it.live("requires an Expo project only for a phone release check", () =>
    Effect.gen(function* () {
      const { root, repo } = yield* makeRepo({});
      const target = root + "/out";
      const check = {
        target: Option.some(target),
        rules: Option.none(),
        check: true,
        updateDriftBaseline: true,
        repoRoot: repo,
        skipTypecheck: true,
        guards: [],
      };
      yield* avalonBrand(check);
      const phoneCheck = { ...check, mobile: true };
      const missing = yield* Effect.result(avalonBrand(phoneCheck));
      assert.strictEqual(missing._tag, "Failure");
      if (missing._tag === "Failure")
        assert.match(String(missing.failure), /Set AVALON_EAS_PROJECT_ID/);
      yield* avalonBrand(phoneCheck).pipe(
        Effect.provide(
          ConfigProvider.layer(
            ConfigProvider.fromEnv({ env: { AVALON_EAS_PROJECT_ID: "fixture" } }),
          ),
        ),
      );
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Layer.merge(TestLayer, ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))),
      ),
    ),
  );

  it.live("brands the copy and leaves the checkout alone", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({});
      const target = path.join(root, "avalon");
      yield* brand(repo, target);
      assert.strictEqual(
        yield* fs.readFileString(path.join(target, "app/name.ts")),
        'export const name = "Avalon";\n',
      );
      assert.strictEqual(
        yield* fs.readFileString(path.join(repo, "app/name.ts")),
        'export const name = "T3 Code";\n',
      );
      assert.isTrue(yield* fs.exists(path.join(target, "branding/rules.yaml")));
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("fails on a rule that matches nothing", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({
        rules: RULES.replace(
          "ignore:",
          "  - files: [app/name.ts]\n    from: Gone\n    to: Avalon\nignore:",
        ),
      });
      const message = yield* failure(brand(repo, path.join(root, "avalon")));
      assert.include(message, 'rule matches nothing: app/name.ts: "Gone" -> "Avalon"');
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("fails on upstream identity no allow entry covers", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const app = 'export const name = "T3 Code";\nexport const link = "t3code://pair";\n';
      const { root, repo } = yield* makeRepo({ app });
      const message = yield* failure(brand(repo, path.join(root, "avalon")));
      assert.include(message, 'app/name.ts:2 [scheme-link] "t3code://pair"');
      // The scan that branch checks run finds it too, in place, without a copy.
      const scanned = yield* failure(brand(repo, path.join(root, "scan"), { scan: true }));
      assert.include(scanned, 'app/name.ts:2 [scheme-link] "t3code://pair"');
      assert.isFalse(yield* (yield* FileSystem.FileSystem).exists(path.join(root, "scan")));

      const allowed = yield* makeRepo({
        app,
        rules: RULES.replace("allow: []", "allow:\n    - reason: test\n      files: [app/**]"),
      });
      yield* brand(allowed.repo, path.join(allowed.root, "avalon"));

      // A whole-file ignore skips rules and drift, not the leak scan.
      const ignored = yield* makeRepo({
        files: { "app/tool.ts": 'export const site = "https://t3.codes";\n' },
        rules: RULES.replace("ignore: []", "ignore:\n  - reason: test\n    files: [app/tool.ts]"),
      });
      assert.include(
        yield* failure(brand(ignored.repo, path.join(ignored.root, "avalon"))),
        'app/tool.ts:1 [t3-domain] "https://t3.codes"',
      );
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("fails on a guard whose file the copy doesn't have", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({});
      const guards = [{ file: "app/gone.ts", reason: "test", function: "f" }];
      const message = yield* failure(brand(repo, path.join(root, "avalon"), { guards }));
      assert.include(message, "guard not applied: app/gone.ts is missing from the copy");
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("fails on an asset with no file to replace", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({ assets: { "app/missing.png": "x" } });
      const message = yield* failure(brand(repo, path.join(root, "avalon")));
      assert.include(message, "asset replaces nothing: app/missing.png");

      // Named in addAssets, a new file is copied in and scanned; once the checkout has that path
      // it must be reviewed.
      const fs = yield* FileSystem.FileSystem;
      const added = yield* makeRepo({
        assets: { "app/layer.svg": "<svg/>", "app/name.ts": "x" },
        rules: RULES.replace("leaks:", "addAssets: [app/layer.svg, app/name.ts]\nleaks:"),
      });
      assert.include(
        yield* failure(brand(added.repo, path.join(added.root, "avalon"))),
        "addAssets names app/name.ts, but the copy now has that file",
      );
      const leaky = yield* makeRepo({
        assets: { "app/layer.svg": '<svg><a href="https://t3.codes"/></svg>' },
        rules: RULES.replace("leaks:", "addAssets: [app/layer.svg]\nleaks:"),
      });
      assert.include(
        yield* failure(brand(leaky.repo, path.join(leaky.root, "avalon"))),
        'app/layer.svg:1 [t3-domain] "https://t3.codes"',
      );
      const fresh = yield* makeRepo({
        assets: { "app/layer.svg": "<svg/>" },
        rules: RULES.replace("leaks:", "addAssets: [app/layer.svg, app/gone.svg]\nleaks:"),
      });
      assert.include(
        yield* failure(brand(fresh.repo, path.join(fresh.root, "avalon"))),
        "addAssets names app/gone.svg, but branding/assets has no such file",
      );
      const ok = yield* makeRepo({
        assets: { "app/layer.svg": "<svg/>" },
        rules: RULES.replace("leaks:", "addAssets: [app/layer.svg]\nleaks:"),
      });
      yield* brand(ok.repo, path.join(ok.root, "avalon"));
      assert.strictEqual(
        yield* fs.readFileString(path.join(ok.root, "avalon", "app/layer.svg")),
        "<svg/>",
      );
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("refuses a target it didn't make, inside the checkout, or around it", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({});
      const occupied = path.join(root, "occupied");
      yield* fs.makeDirectory(occupied);
      yield* fs.writeFileString(path.join(occupied, "keep.txt"), "mine");

      assert.include(yield* failure(brand(repo, occupied)), "was not made by avalon-brand");
      assert.strictEqual(yield* fs.readFileString(path.join(occupied, "keep.txt")), "mine");
      assert.include(yield* failure(brand(repo, path.join(repo, "out"))), "inside the checkout");
      assert.include(yield* failure(brand(repo, root)), "contains the checkout");
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("refuses to write through a symlink in the copy", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { root, repo } = yield* makeRepo({ assets: { "app/link/name.ts": "x" } });
      const outside = path.join(root, "outside");
      yield* fs.makeDirectory(outside);
      yield* fs.writeFileString(path.join(outside, "name.ts"), "outside");
      yield* fs.symlink(outside, path.join(repo, "app/link"));
      yield* spawner.string(ChildProcess.make("git", ["add", "app/link"], { cwd: repo }));

      const message = yield* failure(brand(repo, path.join(root, "avalon")));
      assert.include(message, "through the symlink");
      assert.strictEqual(yield* fs.readFileString(path.join(outside, "name.ts")), "outside");
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("copies a link that git checked out as a plain file, as on Windows", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const { root, repo } = yield* makeRepo({});
      const git = (...args: ReadonlyArray<string>) =>
        spawner.string(ChildProcess.make("git", args, { cwd: repo }));
      yield* fs.writeFileString(path.join(repo, "app/alias.ts"), "name.ts");
      const blob = (yield* git("hash-object", "-w", "app/alias.ts")).trim();
      yield* git("update-index", "--add", "--cacheinfo", `120000,${blob},app/alias.ts`);

      const target = path.join(root, "avalon");
      yield* brand(repo, target);
      assert.strictEqual(yield* fs.readLink(path.join(target, "app/alias.ts")), "name.ts");
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("fails on new drift, counts duplicates, and reports gone entries", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, repo } = yield* makeRepo({ files: { "app/other.ts": 'f("Open t3code");\n' } });
      const target = path.join(root, "avalon");
      const baseline = path.join(repo, "branding/drift-baseline.txt");
      const entry = 'app/other.ts: "Open t3code"';

      assert.include(yield* failure(brand(repo, target, { check: true })), `new upstream text`);
      assert.include(yield* failure(brand(repo, target, { check: true })), entry);

      yield* brand(repo, target, { check: true, updateDriftBaseline: true });
      assert.include(yield* fs.readFileString(baseline), 'app/other.ts\t"Open t3code"\n');
      yield* brand(repo, target, { check: true });

      // A second identical literal in the same file is new, not a repeat of the known one.
      yield* fs.writeFileString(
        path.join(repo, "app/other.ts"),
        'f("Open t3code");\nf("Open t3code");\n',
      );
      const duplicate = yield* failure(brand(repo, target, { check: true }));
      assert.include(duplicate, "1 problem(s)");
      assert.include(duplicate, entry);

      yield* fs.writeFileString(path.join(repo, "app/other.ts"), 'f("Open Avalon");\n');
      yield* brand(repo, target, { check: true });
      const logs = (yield* TestConsole.logLines).map(String);
      assert.isTrue(
        logs.some((line) => line.includes("1 baseline entries are gone") && line.includes(entry)),
      );
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("counts the phone's native text as drift, so a T3 Code photo album can't pass", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const album = "apps/mobile/modules/x/android/Photos.kt";
      const { root, repo } = yield* makeRepo({
        files: { [album]: 'val album = "Pictures/T3 Code"\n' },
      });
      const message = yield* failure(brand(repo, path.join(root, "avalon"), { check: true }));
      assert.include(message, `new upstream text`);
      assert.include(message, `${album}: "Pictures/T3 Code"`);
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("removes listed files and fails on a remove entry that matches nothing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const remove = (glob: string) =>
        RULES.replace("leaks:", `remove:\n  - reason: test\n    files: [${glob}]\nleaks:`);
      const { root, repo } = yield* makeRepo({
        rules: remove("app/claim.json"),
        files: { "app/claim.json": "{}" },
      });
      const target = path.join(root, "avalon");
      yield* brand(repo, target);
      assert.isFalse(yield* fs.exists(path.join(target, "app/claim.json")));
      assert.isTrue(yield* fs.exists(path.join(repo, "app/claim.json")));

      const none = yield* makeRepo({ rules: remove("app/gone.json") });
      assert.include(
        yield* failure(brand(none.repo, path.join(none.root, "avalon"))),
        "remove matches nothing: app/gone.json",
      );
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live("copies a source-file asset only while upstream's file has the recorded hash", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const upstream = "export const Mark = () => <b>T3</b>;\n";
      const withHash = (hash: string) =>
        RULES.replace("leaks:", `sourceAssets:\n  app/mark.tsx: ${hash}\nleaks:`);
      const options = (rules: string) => ({
        rules,
        files: { "app/mark.tsx": upstream },
        assets: { "app/mark.tsx": "export const Mark = () => <b>Avalon</b>;\n" },
      });

      const good = yield* makeRepo(options(withHash(yield* sha256(upstream))));
      yield* brand(good.repo, path.join(good.root, "avalon"));
      assert.include(
        yield* fs.readFileString(path.join(good.root, "avalon/app/mark.tsx")),
        "<b>Avalon</b>",
      );

      const stale = yield* makeRepo(options(withHash(yield* sha256("an older upstream"))));
      assert.include(
        yield* failure(brand(stale.repo, path.join(stale.root, "avalon"))),
        "upstream changed app/mark.tsx since branding/assets copied it",
      );

      // Other assets are pinned only when sourceAssets names them.
      const xml = yield* makeRepo({
        rules: RULES.replace(
          "leaks:",
          `sourceAssets:\n  app/info.xml: ${yield* sha256("old")}\nleaks:`,
        ),
        files: { "app/info.xml": "<id>t3</id>\n" },
        assets: { "app/info.xml": "<id>avalon</id>\n" },
      });
      assert.include(
        yield* failure(brand(xml.repo, path.join(xml.root, "avalon"))),
        "upstream changed app/info.xml since branding/assets copied it",
      );

      const missing = yield* makeRepo(options(RULES));
      assert.include(
        yield* failure(brand(missing.repo, path.join(missing.root, "avalon"))),
        `source-file asset app/mark.tsx needs its upstream sha256 in sourceAssets in rules.yaml: ${yield* sha256(upstream)}`,
      );
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.effect("brands stable, nightly, OAuth return, and native thread hosts together", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const rules = yield* parseBrandRules(
        yield* fs.readFileString(path.join(checkout, "branding/rules.yaml")),
      );
      for (const [file, expected] of [
        ["packages/shared/src/connectAuth.ts", "https://app.avalonflow.app"],
        ["apps/server/src/cloud/publicConfig.ts", "https://app.avalonflow.app"],
        ["apps/mobile/app.config.ts", '"app.avalonflow.app"'],
        ["apps/mobile/src/lib/avalonOnly.ts", '"avalon-only:on"'],
        [
          "apps/mobile/modules/t3-composer-editor/ios/T3ComposerEditorModule.swift",
          "https://app.avalonflow.app/threads/",
        ],
        [
          "apps/mobile/modules/t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorModule.kt",
          "https://app.avalonflow.app/threads/",
        ],
      ] as const) {
        const source = yield* fs.readFileString(path.join(checkout, file));
        const { output } = brandSource(rules, file, source);
        assert.include(output, expected, file);
        assert.notMatch(
          output,
          /"https?:\/\/(nightly\.)?app\.t3\.codes|HOSTED_APP_HOST = "app\.t3\.codes"/,
        );
      }

      const returnUrl = "packages/shared/src/providerAuthReturnUrl.ts";
      const returnUrlSource = yield* fs.readFileString(path.join(checkout, returnUrl));
      const brandedReturnUrl = applyGuards(
        returnUrl,
        brandSource(rules, returnUrl, returnUrlSource).output,
        GUARDS,
      );
      assert.deepStrictEqual(brandedReturnUrl.problems, []);
      assert.include(brandedReturnUrl.output, '"https://app.t3.codes"');
      assert.include(brandedReturnUrl.output, '"https://app.avalonflow.app"');

      const boot = "apps/server/src/cloud/bootService.ts";
      const bootSource = yield* fs.readFileString(path.join(checkout, boot));
      assert.include(brandSource(rules, boot, bootSource).output, "Description=Avalon Flow server");
      assert.include(
        brandSource(
          { ...rules, text: rules.text.filter((rule) => !rule.fullBrandOnly) },
          boot,
          bootSource,
        ).output,
        "Description=T3 Code server",
      );

      const pairing = "apps/web/src/hostedPairing.ts";
      const { output, problems } = applyGuards(
        pairing,
        yield* fs.readFileString(path.join(checkout, pairing)),
        GUARDS,
      );
      assert.deepStrictEqual(problems, []);
      assert.include(output, 'VITE_HOSTED_APP_CHANNEL === "avalon"');
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect(
    "brands visible recovery, theme, provider, and phone messages without renaming the MCP id",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
        const read = (file: string) => fs.readFileString(path.join(checkout, file));
        const rules = yield* parseBrandRules(yield* read("branding/rules.yaml"));
        const { version } = yield* decodeBrandVersion(yield* read("branding/version.json"));
        const guards = [...GUARDS, ...versionGuards(version)];
        for (const [file, expected, scoped] of [
          ["apps/web/src/lib/bootError.ts", "Avalon Flow failed to start", true],
          ["apps/desktop/src/app/DesktopApp.ts", "Avalon Flow failed to start", false],
          [
            "apps/web/src/components/settings/ThemePreviewCircles.tsx",
            'label: "Avalon Flow"',
            true,
          ],
          ["packages/shared/src/themePalettes.ts", 'label: "Rose"', true],
          [
            "apps/web/src/components/settings/ThemeImportDialog.tsx",
            "Drop an Avalon Flow or VS Code theme file (.json)",
            true,
          ],
          [
            "packages/client-runtime/src/connection/diagnosis.ts",
            "Wait a moment. Avalon Flow retries on its own.",
            true,
          ],
          [
            "apps/server/src/provider/codexAuthCallback.raw.html",
            "<strong>Avalon</strong> Flow",
            true,
          ],
          ["apps/mobile/src/features/diagnostics/crash-log-model.ts", "`Avalon Flow", false],
          [
            "apps/mobile/modules/t3-native-controls/android/src/main/java/expo/modules/t3nativecontrols/T3NativeControlsModule.kt",
            "/Avalon Flow",
            false,
          ],
          [
            "apps/mobile/modules/t3-composer-editor/android/src/main/java/expo/modules/t3composereditor/T3ComposerEditorModule.kt",
            'ClipData.newPlainText("Avalon Flow"',
            false,
          ],
          [
            "apps/mobile/modules/t3-native-controls/ios/T3NativeImageViewer.swift",
            "Allow Avalon Flow to add photos",
            false,
          ],
          ["apps/desktop/src/app/DesktopStartupRecovery.ts", "`Avalon Flow", false],
        ] as const) {
          const source = yield* read(file);
          const branded = applyGuards(file, brandSource(rules, file, source).output, guards);
          assert.deepStrictEqual(branded.problems, [], file);
          assert.include(branded.output, expected, file);
          if (scoped) {
            assert.isTrue(
              ["web", "host"].some((scope) => matchesAny(file, rules.scopes?.[scope]?.files ?? [])),
              file,
            );
            assert.include(
              brandSource(
                { ...rules, text: rules.text.filter((rule) => !rule.fullBrandOnly) },
                file,
                source,
              ).output,
              expected,
              file,
            );
          }
        }

        const mcp = "apps/server/src/mcp/McpHttpServer.ts";
        const { output, problems } = applyGuards(
          mcp,
          brandSource(rules, mcp, yield* read(mcp)).output,
        );
        assert.deepStrictEqual(problems, []);
        assert.include(output, 'name: "T3 Code"');
      }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("the full brand used by desktop makes its bundled server's statistics opt-in", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const rules = yield* parseBrandRules(
        yield* fs.readFileString(path.join(checkout, "branding/rules.yaml")),
      );
      const branded = Effect.fnUntraced(function* (file: string) {
        const source = yield* fs.readFileString(path.join(checkout, file));
        const { output, problems } = applyGuards(file, brandSource(rules, file, source).output);
        assert.deepStrictEqual(problems, []);
        return output;
      });
      assert.include(
        yield* branded("packages/contracts/src/settings.ts"),
        'DEFAULT_TELEMETRY_TIER: TelemetryTier = "off";',
      );
      assert.lengthOf(
        [
          ...(yield* branded("apps/server/src/telemetry/AnalyticsService.ts")).matchAll(
            /Config\.withDefault\(""\)/g,
          ),
        ],
        1,
      );
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect(
    "the full brand sends desktop downloads to Avalon Flow's download page, recovery to its releases, and never updates",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
        const read = (file: string) => fs.readFileString(path.join(checkout, file));
        const rules = yield* parseBrandRules(yield* read("branding/rules.yaml"));
        const brand = (file: string, source: string) =>
          applyGuards(file, brandSource(rules, file, source).output);
        const releases = "https://github.com/Questili/avalon-flow/releases";
        const download = "https://app.avalonflow.app/download";
        for (const [file, expected] of [
          ["apps/web/src/branding.ts", `"${download}"`],
          ["apps/web/src/lib/bootError.ts", `"${download}"`],
          ["apps/desktop/src/app/DesktopStartupRecovery.ts", `"${releases}"`],
          ["apps/web/src/components/desktopUpdate.logic.ts", '"Questili/avalon-flow"'],
          ["apps/desktop/src/updates/DesktopUpdates.ts", "hasUpdateFeedConfig: false,"],
        ] as const) {
          const { output, problems } = brand(file, yield* read(file));
          assert.deepStrictEqual(problems, [], file);
          assert.include(output, expected, file);
          assert.notMatch(output, /t3\.codes\/download|pingdotgg\/t3code/, file);
        }
        // The menu, Settings and the update pill read the page from here; its repository stays
        // upstream's, for the `t3` release an SSH remote launch runs.
        const cliRelease = "packages/shared/src/cliRelease.ts";
        const page = brand(cliRelease, yield* read(cliRelease)).output;
        assert.include(page, `"${download}"`);
        assert.notMatch(page, /t3\.codes\/download/);

        // A feed baked in at build time, or an admin's mirror, is still no feed in the branded app.
        const updates = "apps/desktop/src/updates/DesktopUpdates.ts";
        const unbranded = yield* read(updates);
        assert.include(unbranded, "policy.feedUrl !== undefined,");
        const branded = brand(updates, unbranded).output;
        assert.notInclude(branded, "policy.feedUrl !== undefined,");
        // Linux's manual install polls its feed whatever the disabled reason says.
        assert.include(branded, "(mockUpdates || officialFeed) && false &&");
        assert.include(branded, 'feed.owner === "Questili" && feed.repo === "avalon-flow"');
      }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("legal links on web, phone and desktop open Avalon Flow's hosted pages", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const read = (file: string) => fs.readFileString(path.join(checkout, file));
      const rules = yield* parseBrandRules(yield* read("branding/rules.yaml"));
      const refused = (file: string, source: string) =>
        brandSource(rules, file, source).leaks.filter(
          ({ leak, text }) => !isAllowedLeak(rules, file, leak, text),
        );
      const hosted = "https://app.avalonflow.app";

      const web = "apps/web/src/legalLinks.ts";
      const webSource = yield* read(web);
      const webScoped = { ...rules, text: rules.text.filter((rule) => !rule.fullBrandOnly) };
      for (const scopedRules of [rules, webScoped]) {
        assert.include(
          brandSource(scopedRules, web, webSource).output,
          `"${hosted}/privacy-policy"`,
        );
      }
      assert.isTrue(matchesAny(web, rules.scopes?.web?.files ?? []));

      const desktop = "apps/desktop/src/window/DesktopFrontendPages.ts";
      const desktopOutput = brandSource(rules, desktop, yield* read(desktop)).output;
      assert.include(desktopOutput, `"${hosted}/terms-of-service#liability"`);
      assert.include(desktopOutput, "Questili LLP’s liability is limited.");

      const phone = "apps/mobile/src/features/settings/lib/legal-document-url.ts";
      const phoneOutput = brandSource(rules, phone, yield* read(phone)).output;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-legal-url-" });
      yield* fs.writeFileString(path.join(dir, "legal-document-url.ts"), phoneOutput);
      const phoneUrls = yield* Effect.promise(
        () =>
          // Typed by hand: importing the phone file's type would compile it under this project.
          import(path.join(dir, "legal-document-url.ts")) as Promise<{
            readonly LEGAL_URL: string;
            readonly isLegalDocumentUrl: (value: string) => boolean;
          }>,
      );
      assert.strictEqual(phoneUrls.LEGAL_URL, `${hosted}/legal`);
      for (const page of ["legal", "privacy-policy", "terms-of-service", "security-policy"]) {
        assert.isTrue(phoneUrls.isLegalDocumentUrl(`${hosted}/${page}`), page);
        assert.isFalse(phoneUrls.isLegalDocumentUrl(`https://t3.codes/${page}`), page);
      }

      for (const [file, source] of [
        [web, webSource],
        [desktop, yield* read(desktop)],
        [phone, yield* read(phone)],
      ] as const) {
        assert.deepStrictEqual(refused(file, source), [], file);
      }
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.effect("the brand check refuses a T3 legal link, even where other T3 links are excused", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const rules = yield* parseBrandRules(
        yield* fs.readFileString(path.join(checkout, "branding/rules.yaml")),
      );
      const refused = (file: string, source: string) =>
        brandSource(rules, file, source)
          .leaks.filter(({ leak, text }) => !isAllowedLeak(rules, file, leak, text))
          .map(({ leak }) => leak);
      // An upstream link the rules don't rewrite, in a file they used to excuse.
      assert.includeMembers(
        refused(
          "apps/web/src/legalLinks.ts",
          'export const TERMS_URL = "https://t3.codes/terms-of-service";\n',
        ),
        ["t3-domain", "t3-legal"],
      );
      // A file whose T3 installer links are excused still can't keep a T3 legal link.
      assert.deepStrictEqual(
        refused(
          "apps/server/src/cloud/servicePreflight.ts",
          'export const a = "https://t3.codes/install.sh";\nexport const b = "https://t3.codes/privacy-policy";\n',
        ),
        ["t3-legal"],
      );
    }).pipe(Effect.provide(TestLayer)),
  );

  it.live("brands web and host together without changing host identities", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const git = (cwd: string, ...args: ReadonlyArray<string>) =>
        spawner.string(ChildProcess.make("git", args, { cwd }));
      const checkout = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const assets = path.join(checkout, "branding/assets");
      const rules = yield* parseBrandRules(
        yield* fs.readFileString(path.join(checkout, "branding/rules.yaml")),
      );
      // The host gets every text rule the hosted app gets; only identity rules stay full-brand.
      assert.includeMembers(
        [...(rules.scopes?.web?.files ?? [])],
        ["apps/web/**", "packages/*/src/**"],
      );
      assert.includeMembers([...(rules.scopes?.host?.files ?? [])], ["apps/server/src/**"]);
      const scope = ["web", "host"];
      const inScope = (file: string) =>
        scope.some((name) => matchesAny(file, rules.scopes?.[name]?.files ?? []));
      // Identities the host keeps: its schemes, data home, service names and agent slices.
      const kept: ReadonlyArray<readonly [string, string]> = [
        ["apps/server/src/httpCors.ts", '"t3code://app"'],
        ["apps/server/src/os-jank.ts", '".t3"'],
        ["apps/server/src/terminal/Manager.ts", '"t3code"'],
        ["apps/server/src/process/agentScope.ts", '"app-t3code.slice"'],
        ["apps/server/src/serviceLauncher.ts", "t3code"],
        ["packages/shared/src/remote.ts", "t3code://pair"],
      ];
      const outside = ["apps/mobile/app.config.ts"];
      // Every file a rule or guard names by path, the onboarding its name check reads, the
      // identities above, and one the full brand alone rewrites.
      const named = new Set([
        ...rules.text.flatMap((rule) => rule.files),
        ...GUARDS.map((guard) => guard.file),
        ...versionGuards("1.0.0").map((guard) => guard.file),
        ...(yield* fs.readDirectory(assets, { recursive: true })),
        ...kept.map(([file]) => file),
        "apps/server/src/cloud/publicConfig.ts",
        "apps/web/src/hostedPairing.ts",
      ]);
      const files = [
        ...(yield* git(checkout, "ls-files"))
          .split("\n")
          .filter(
            (file) =>
              (inScope(file) && (named.has(file) || file.startsWith("assets/"))) ||
              file.startsWith("apps/web/src/components/onboarding/") ||
              file === "apps/web/index.html" ||
              file === "apps/web/public/manifest.webmanifest",
          ),
        ...outside,
      ];
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-brand-test-" });
      const repo = path.join(root, "repo");
      for (const file of files) {
        yield* fs.makeDirectory(path.dirname(path.join(repo, file)), { recursive: true });
        yield* fs.copyFile(path.join(checkout, file), path.join(repo, file));
      }
      yield* fs.copy(path.join(checkout, "branding"), path.join(repo, "branding"));
      yield* git(repo, "init", "-q");
      yield* git(repo, "add", "apps", "assets", "packages");
      const target = path.join(root, "unused");
      assert.include(
        yield* failure(brand(repo, target, { inPlace: true })),
        "--in-place needs at least one --scope",
      );
      assert.include(
        yield* failure(brand(repo, target, { inPlace: true, scope: ["web", "typo"] })),
        'rules.yaml has no scope "typo"',
      );
      assert.include(
        yield* failure(brand(repo, target, { inPlace: true, scope })),
        "without uncommitted changes",
      );
      yield* git(
        repo,
        "-c",
        "user.name=Rhea",
        "-c",
        "user.email=rhea@ambermill.invalid",
        "commit",
        "-qm",
        "x",
      );

      const { version } = yield* decodeBrandVersion(
        yield* fs.readFileString(path.join(repo, "branding/version.json")),
      );
      const assertBranded = Effect.fn("assertBranded")(function* () {
        const read = (file: string) => fs.readFileString(path.join(repo, file));
        const analytics = yield* read("apps/server/src/telemetry/AnalyticsService.ts");
        assert.include(
          yield* read("packages/contracts/src/settings.ts"),
          'DEFAULT_TELEMETRY_TIER: TelemetryTier = "off";',
        );
        assert.lengthOf([...analytics.matchAll(/Config\.withDefault\(""\)/g)], 1);
        const reachability = yield* read("apps/server/src/cloud/ConnectReachability.ts");
        assert.include(reachability, "yield* changedConnectReachabilityLog(result)");
        assert.notInclude(reachability, "run `t3 connect`");
        assert.notInclude(yield* read("apps/server/src/serverOwnership.ts"), "t3 update");
        // Both scopes copy their assets, including the icons the server build packages.
        const icons = yield* Effect.filter(
          (yield* fs.readDirectory(assets, { recursive: true })).filter(inScope),
          (file) =>
            fs.stat(path.join(assets, file)).pipe(Effect.map((info) => info.type === "File")),
        );
        assert.includeMembers(icons, [
          "apps/web/public/favicon.ico",
          "assets/dev/blueprint-web-favicon.ico",
        ]);
        for (const icon of icons)
          assert.deepStrictEqual(
            yield* fs.readFile(path.join(repo, icon)),
            yield* fs.readFile(path.join(assets, icon)),
            icon,
          );
        assert.include(
          yield* fs.readFileString(path.join(repo, "apps/web/index.html")),
          "<title>Avalon Flow</title>",
        );
        assert.include(
          yield* fs.readFileString(path.join(repo, "apps/web/public/manifest.webmanifest")),
          '"short_name": "Avalon Flow"',
        );
        assert.include(
          yield* fs.readFileString(path.join(repo, "apps/web/src/branding.ts")),
          `export const APP_DISPLAY_VERSION = ${JSON.stringify(version)};`,
        );
        assert.include(
          yield* read("apps/web/src/components/settings/SavedEnvironmentRows.tsx"),
          "Ask the server owner to link the host again.",
        );
        assert.include(
          yield* read("apps/web/src/components/HostedEmptyState.tsx"),
          "Settings → Sharing &amp; access → Authorized clients and choose Create link.",
        );
        assert.notInclude(
          yield* read("apps/web/src/components/InstallT3Commands.tsx"),
          "install.sh",
        );
        for (const file of outside) {
          assert.strictEqual(
            yield* read(file),
            yield* fs.readFileString(path.join(checkout, file)),
          );
        }
        for (const [file, identity] of kept) assert.include(yield* read(file), identity, file);
        // A host rule that forgets fullBrandOnly would move the live server's home or service.
        for (const file of files.filter(inScope)) {
          const text = yield* read(file);
          for (const moved of ["~/.kin", "$HOME/.kin", "kin.service", "kin://"])
            assert.notInclude(text, moved, file);
        }
        // Pairing links and the server's hosted links name Avalon Flow's hosted app.
        for (const file of [
          "packages/shared/src/connectAuth.ts",
          "apps/server/src/cloud/publicConfig.ts",
        ]) {
          const text = yield* read(file);
          assert.include(text, '"https://app.avalonflow.app"', file);
          assert.notMatch(text, /"https:\/\/(nightly\.)?app\.t3\.codes"/, file);
        }
      });
      // Outside the scope nothing changes, and its rules don't count as matching nothing.
      yield* brand(repo, target, { inPlace: true, scope, useDefaultGuards: true });
      yield* assertBranded();
      assert.isFalse(yield* fs.exists(target));
      // A second run refuses the branded tree rather than branding it twice.
      assert.include(
        yield* failure(brand(repo, target, { inPlace: true, scope })),
        "without uncommitted changes",
      );
      yield* assertBranded();
    }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );

  it.live(
    "fails when the web app's first-paint name isn't Avalon Flow, however its files are laid out",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        // Names in a comment or nested in the manifest don't count; a multi-line call does.
        const files = {
          "apps/web/index.html":
            "<html><head><!-- <title>Avalon Flow</title> --><title>T3 Code</title></head></html>\n",
          "apps/web/vite.config.ts":
            'const title = formatAppDisplayName({\n  // baseName: "Avalon Flow",\n  baseName: "T3 Code",\n  stageLabel,\n});\n',
          "apps/web/src/branding.logic.ts":
            'export const stage = (input) =>\n  input.development\n    ? "Dev"\n    : "Beta";\n',
          "apps/web/public/manifest.webmanifest":
            '{ "icons": [{ "name": "Avalon Flow" }], "name": "T3 Code", "short_name": "Avalon Flow" }\n',
          // T3 Code's own phone app may be named; the app itself, even unbranded, may not.
          "apps/web/src/components/onboarding/WelcomePage.tsx":
            "export const Welcome = () => (\n  <main>\n    {/* Welcome to T3 Code */}\n    <h1>\n      Welcome to T3 Code\n    </h1>\n    <span>Use T3 Code on your phone</span>\n  </main>\n);\n",
        };
        const unbranded = yield* makeRepo({ files });
        const message = yield* failure(brand(unbranded.repo, path.join(unbranded.root, "avalon")));
        assert.include(message, 'apps/web/index.html: <title> is "T3 Code", not "Avalon Flow"');
        assert.include(message, 'apps/web/vite.config.ts: the title the build stamps is "T3 Code"');
        assert.include(
          message,
          'apps/web/src/branding.logic.ts: a production build\'s stage label is "Beta"',
        );
        assert.include(
          message,
          'apps/web/public/manifest.webmanifest: name is "T3 Code", not "Avalon Flow"',
        );
        assert.include(message, "apps/web/src/branding.ts is missing; it holds APP_BASE_NAME");
        assert.notInclude(message, "short_name");
        assert.include(
          message,
          'apps/web/src/components/onboarding/WelcomePage.tsx:4 says "Welcome to T3 Code"',
        );
        assert.include(message, "apps/web/src/components/onboarding/FirstRunGate.tsx is missing");
        assert.notInclude(message, "on your phone");

        const branded = yield* makeRepo({
          files: {
            ...files,
            "apps/web/src/branding.ts":
              'export const APP_BASE_NAME =\n  injected?.baseName ??\n  "T3 Code";\n',
            "apps/web/src/components/onboarding/WelcomePage.tsx":
              "export const Welcome = () => (\n  <main>\n    <h1>Welcome to {APP_BASE_NAME}</h1>\n    <span>Use T3 Code on your phone</span>\n  </main>\n);\n",
            "apps/web/src/components/onboarding/FirstRunGate.tsx":
              "export const label = `${APP_BASE_NAME} could not confirm this workspace.`;\n",
          },
          rules: RULES.replace(
            "ignore:",
            "  - files: [apps/web/index.html, apps/web/vite.config.ts, apps/web/src/branding.ts, apps/web/public/manifest.webmanifest]\n    from: T3 Code\n    to: Avalon Flow\n  - files: [apps/web/src/branding.logic.ts]\n    from: Beta\n    to: Latest\n    exact: true\nignore:",
          ),
        });
        yield* brand(branded.repo, path.join(branded.root, "avalon"));
      }).pipe(Effect.scoped, Effect.provide(TestLayer)),
  );
});
