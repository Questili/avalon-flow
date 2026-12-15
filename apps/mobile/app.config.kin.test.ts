import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { AndroidConfig, IOSConfig } from "expo/config-plugins";
import type { ExpoConfig } from "expo/config";
import { afterAll, afterEach, vi } from "vite-plus/test";

import { brandSource, parseBrandRules } from "../../scripts/lib/kinBrandEngine.ts";
import {
  brandMobileConfig,
  KIN_URL_SCHEMES_PLUGIN,
} from "../../scripts/lib/kinBrandMobileConfig.ts";

const mobile = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const repo = NodePath.join(mobile, "../..");
const scratch = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-app-config-"));
afterAll(() => NodeFS.rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.unstubAllEnvs();
});

// The Avalon Flow app config, as scripts/kin-brand.ts writes it into the branded copy, read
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
    const repoEnv = { APP_VARIANT: variant, EXPO_PUBLIC_KIN_ONLY: "1" };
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
    vi.stubEnv("KIN_EAS_PROJECT_ID", "fixture-project");
    vi.stubEnv("KIN_APPLE_TEAM_ID", "ABCDE12345");
    const loaded = yield* Effect.promise(() => import(/* @vite-ignore */ target));
    return loaded.default as ExpoConfig;
  });

// The schemes Expo's prebuild registers for this config: its own, the iOS bundle id, the dev
// client's `exp+<slug>`, then what Avalon Flow's scheme plugin keeps of them.
interface SchemesPlugin {
  readonly onlyIosSchemes: <P>(plist: P, allowed: ReadonlyArray<string>) => P;
  readonly onlyAndroidSchemes: <M>(manifest: M, allowed: ReadonlyArray<string>) => M;
}

async function registeredSchemes(config: ExpoConfig) {
  const plugin = (await import("./plugins/withKinUrlSchemes.cjs")) as unknown as SchemesPlugin;
  const devClientIos = await import("expo-dev-client/plugin/build/withGeneratedIosScheme.js");
  const devClientAndroid =
    await import("expo-dev-client/plugin/build/withGeneratedAndroidScheme.js");
  let plist = IOSConfig.Scheme.setScheme(config, {});
  plist = devClientIos.setGeneratedIosScheme(config, plist);
  let manifest = {
    manifest: {
      application: [
        {
          activity: [
            {
              $: { "android:name": ".MainActivity", "android:launchMode": "singleTask" },
              "intent-filter": [],
            },
          ],
        },
      ],
    },
  } as unknown as AndroidConfig.Manifest.AndroidManifest;
  manifest = AndroidConfig.IntentFilters.setAndroidIntentFilters(config, manifest);
  manifest = AndroidConfig.Scheme.setScheme(config, manifest);
  manifest = devClientAndroid.setGeneratedAndroidScheme(config, manifest);
  const allowed = [config.scheme].flat().filter((scheme) => scheme !== undefined);
  return {
    before: {
      ios: IOSConfig.Scheme.getSchemesFromPlist(plist),
      android: AndroidConfig.Scheme.getSchemesFromManifest(manifest),
    },
    after: {
      ios: IOSConfig.Scheme.getSchemesFromPlist(plugin.onlyIosSchemes(plist, allowed)),
      android: AndroidConfig.Scheme.getSchemesFromManifest(
        plugin.onlyAndroidSchemes(manifest, allowed),
      ),
    },
  };
}

describe("the Avalon Flow phone app's URL schemes", () => {
  it.effect(
    "registers only kin in the release build, and opens invites by the hosted address",
    () =>
      Effect.gen(function* () {
        const config = yield* brandedConfig("production");
        expect(config.scheme).toBe("kin");
        expect(config.plugins?.[0]).toBe(KIN_URL_SCHEMES_PLUGIN);
        expect(config.ios?.associatedDomains).toEqual([
          "applinks:app.avalonflow.app",
          "webcredentials:app.avalonflow.app",
        ]);
        expect(config.android?.intentFilters).toEqual([
          expect.objectContaining({
            autoVerify: true,
            data: [
              { scheme: "https", host: "app.avalonflow.app", pathPrefix: "/threads/" },
              { scheme: "https", host: "app.avalonflow.app", path: "/kin/join" },
            ],
          }),
        ]);

        const { before, after } = yield* Effect.promise(() => registeredSchemes(config));
        // What Expo alone would register, so the plugin is what keeps the rest out.
        expect(before.ios).toEqual(["kin", "com.gldroger.kin", "exp+kin"]);
        expect(before.android.filter((scheme) => scheme !== "https")).toEqual(["kin", "exp+kin"]);
        expect(after.ios).toEqual(["kin"]);
        expect(after.android.filter((scheme) => scheme !== "https")).toEqual(["kin"]);
      }),
  );

  it.effect.each([
    ["development", "kin-dev"],
    ["preview", "kin-preview"],
  ] as const)("registers only its own scheme in the %s build", ([variant, scheme]) =>
    Effect.gen(function* () {
      const config = yield* brandedConfig(variant);
      expect(config.ios?.associatedDomains).toEqual([]);
      const { after } = yield* Effect.promise(() => registeredSchemes(config));
      expect(after.ios).toEqual([scheme]);
      expect(after.android.filter((one) => one !== "https")).toEqual([scheme]);
    }),
  );
});
