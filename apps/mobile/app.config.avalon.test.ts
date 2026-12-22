import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ExpoConfig } from "expo/config";
import type { ConfigPlugin, StaticPlugin } from "expo/config-plugins";
import { afterAll, afterEach, vi } from "vite-plus/test";

import { brandSource, parseBrandRules } from "../../scripts/lib/avalonBrandEngine.ts";
import {
  brandMobileConfig,
  AVALON_URL_SCHEMES_PLUGIN,
  MOBILE_TELEMETRY_ENV,
} from "../../scripts/lib/avalonBrandMobileConfig.ts";

const mobile = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const repo = NodePath.join(mobile, "../..");
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-app-config-"));
afterAll(() => NodeFS.rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
});

// The Avalon Flow app config, as scripts/avalon-brand.ts writes it into the branded copy, read
// without local env files.
const brandedConfig = (variant: "development" | "preview" | "production") =>
  Effect.gen(function* () {
    const file = "apps/mobile/app.config.ts";
    const rules = yield* parseBrandRules(
      NodeFS.readFileSync(NodePath.join(repo, "branding/rules.yaml"), "utf8"),
    );
    const branded = brandSource(
      rules,
      file,
      NodeFS.readFileSync(NodePath.join(repo, file), "utf8"),
    );
    const { output, problems } = brandMobileConfig(branded.output);
    expect(problems).toEqual([]);
    const repoEnv = { APP_VARIANT: variant, EXPO_PUBLIC_AVALON_ONLY: "1" };
    const target = NodePath.join(scratch, `app.config.${variant}.ts`);
    NodeFS.writeFileSync(
      target,
      output
        .replace(
          'import { loadRepoEnv } from "../../scripts/lib/public-config.ts";',
          `const loadRepoEnv = () => (${JSON.stringify(repoEnv)});`,
        )
        .replaceAll('"../../scripts/lib/', `"${repo}/scripts/lib/`)
        .replaceAll('"./src/lib/', `"${mobile}/src/lib/`),
    );
    vi.stubEnv("AVALON_EAS_PROJECT_ID", "fixture-project");
    vi.stubEnv("AVALON_APPLE_TEAM_ID", "ABCDE12345");
    // A production build refuses any trace setting, so one left in a developer's shell can't fail this.
    for (const name of MOBILE_TELEMETRY_ENV) vi.stubEnv(name, "");
    const loaded = yield* Effect.promise(() => import(/* @vite-ignore */ target));
    return loaded.default as ExpoConfig;
  });

const fromExpo = NodeModule.createRequire(
  NodeModule.createRequire(import.meta.url).resolve("expo/package.json"),
);
const ConfigPlugins: typeof import("expo/config-plugins") = fromExpo("@expo/config-plugins");
const DefaultPlugins = fromExpo("@expo/prebuild-config/build/plugins/withDefaultPlugins");

type Plugin = StaticPlugin | string | ConfigPlugin;

// The custom schemes `expo prebuild` registers: the declared plugins in their order (Clerk's among
// them), then Expo's SDK, dev client and Scheme/IntentFilters mods, with no native files written.
const registeredSchemes = (config: ExpoConfig, plugins: ReadonlyArray<Plugin>) =>
  Effect.promise(async () => {
    let next = ConfigPlugins.withPlugins(
      { ...config, plugins: [], _internal: { projectRoot: mobile } },
      plugins.map((plugin) =>
        typeof plugin === "function"
          ? plugin
          : (current: ExpoConfig) => ConfigPlugins.withStaticPlugin(current, { plugin }),
      ),
    );
    next = DefaultPlugins.withVersionedExpoSDKPlugins(next);
    next = DefaultPlugins.withLegacyExpoPlugins(next);
    next = DefaultPlugins.withIosExpoPlugins(next, {
      bundleIdentifier: config.ios?.bundleIdentifier,
    });
    next = DefaultPlugins.withAndroidExpoPlugins(next, {
      package: config.android?.package,
      projectRoot: mobile,
    });
    const compiled = await ConfigPlugins.compileModsAsync(next, {
      projectRoot: mobile,
      introspect: true,
      platforms: ["ios", "android"],
      assertMissingModProviders: false,
    });
    const results = compiled._internal?.modResults;
    return {
      ios: ConfigPlugins.IOSConfig.Scheme.getSchemesFromPlist(results.ios.infoPlist),
      android: ConfigPlugins.AndroidConfig.Scheme.getSchemesFromManifest(
        results.android.manifest,
      ).filter((scheme) => scheme !== "https" && scheme !== "content"),
    };
  });

// Another plugin that registers a scheme, as Clerk and the dev client do.
const rogue: ConfigPlugin = (config) =>
  ConfigPlugins.withAndroidManifest(
    ConfigPlugins.withInfoPlist(config, (next) => {
      next.modResults = ConfigPlugins.IOSConfig.Scheme.appendScheme("rogue", next.modResults);
      return next;
    }),
    (next) => {
      next.modResults = ConfigPlugins.AndroidConfig.Scheme.appendScheme("rogue", next.modResults);
      return next;
    },
  );

describe("the Avalon Flow phone app's URL schemes", () => {
  it.effect(
    "registers only avalon in the release build, and opens invites by the hosted address",
    () =>
      Effect.gen(function* () {
        const config = yield* brandedConfig("production");
        expect(config.scheme).toBe("avalon");
        expect(config.ios?.associatedDomains).toEqual([
          "applinks:app.avalonflow.app",
          "webcredentials:app.avalonflow.app",
        ]);
        expect(config.android?.intentFilters).toEqual([
          expect.objectContaining({
            autoVerify: true,
            data: [
              { scheme: "https", host: "app.avalonflow.app", pathPrefix: "/threads/" },
              { scheme: "https", host: "app.avalonflow.app", path: "/avalon/join" },
            ],
          }),
        ]);
        const plugins = (config.plugins ?? []) as ReadonlyArray<Plugin>;
        // Without the scheme plugin, prebuild registers the bundle id, the dev client and Clerk too.
        const without = yield* registeredSchemes(config, plugins.slice(1));
        expect(without.ios).toEqual(
          expect.arrayContaining(["avalon", "com.questili.avalon", "exp+avalon"]),
        );
        expect(without.android).toEqual(expect.arrayContaining(["avalon", "exp+avalon", "clerk"]));
        expect(yield* registeredSchemes(config, plugins)).toEqual({
          ios: ["avalon"],
          android: ["avalon"],
        });
      }),
  );

  it.effect.each([
    ["production", "avalon"],
    ["development", "avalon-dev"],
    ["preview", "avalon-preview"],
  ] as const)(
    "runs the scheme plugin last in the %s build, so it keeps only %s",
    ([variant, scheme]) =>
      Effect.gen(function* () {
        const config = yield* brandedConfig(variant);
        const plugins = (config.plugins ?? []) as ReadonlyArray<Plugin>;
        expect(plugins[0]).toBe(AVALON_URL_SCHEMES_PLUGIN);
        if (variant !== "production") expect(config.ios?.associatedDomains).toEqual([]);
        expect(yield* registeredSchemes(config, plugins)).toEqual({
          ios: [scheme],
          android: [scheme],
        });
        // A plugin that adds a scheme is stripped wherever it is listed after the scheme plugin;
        // listed before it, it would run last and survive, which the first-place check forbids.
        for (let index = 0; index <= plugins.length; index++) {
          const listed = [...plugins.slice(0, index), rogue, ...plugins.slice(index)];
          const kept = yield* registeredSchemes(config, listed);
          const only = { ios: [scheme], android: [scheme] };
          if (index === 0) expect(kept).not.toEqual(only);
          else expect([index, kept]).toEqual([index, only]);
        }
      }),
  );
});
