import { afterEach, expect, it, vi } from "vite-plus/test";
import type { ExportedConfig } from "expo/config-plugins";

const repoEnv: Record<string, string | undefined> = {};
vi.mock("../../../../scripts/lib/public-config.ts", () => ({ loadRepoEnv: () => repoEnv }));

afterEach(() => {
  delete repoEnv.EXPO_PUBLIC_AVALON_ONLY;
});

async function buildPlugins(avalonOnly: string | undefined) {
  vi.resetModules();
  repoEnv.EXPO_PUBLIC_AVALON_ONLY = avalonOnly;
  const plugins = (await import("../../app.config.ts")).default.plugins ?? [];
  const sharing = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-sharing");
  return {
    opensFiles: plugins.includes("./plugins/withAvalonOpensFiles.cjs"),
    androidSharing: (sharing as [string, { android: { enabled: boolean } }])[1].android.enabled,
  };
}

it("builds the Avalon-only app when EXPO_PUBLIC_AVALON_ONLY is 1, and the full app otherwise", async () => {
  expect(await buildPlugins("1")).toEqual({ opensFiles: true, androidSharing: false });
  expect(await buildPlugins(undefined)).toEqual({ opensFiles: false, androidSharing: true });
  expect(await buildPlugins("0")).toEqual({ opensFiles: false, androidSharing: true });
});

it("lists only the providers agents may run on in the Avalon-only app, and every one otherwise", async () => {
  const { avalonOnlyProviders } = await import("./avalonOnlyProviders");
  const providers = ["codex", "claudeAgent", "grok", "antigravity", "opencode", "acpRegistry"].map(
    (driver) => ({ driver }),
  );
  const drivers = (list: ReadonlyArray<{ driver: string }>) => list.map(({ driver }) => driver);
  const supported = ["codex", "claudeAgent", "antigravity", "opencode"];
  expect(drivers(avalonOnlyProviders(providers, false, true))).toEqual(supported);
  expect(drivers(avalonOnlyProviders(providers, true, true))).toEqual(supported);
  expect(drivers(avalonOnlyProviders(providers, false, false))).toEqual(drivers(providers));
});

it("names the app's scheme for a Share into the Avalon-only app, so a warm share reaches the inbox", async () => {
  vi.resetModules();
  repoEnv.EXPO_PUBLIC_AVALON_ONLY = "1";
  const config = (await import("../../app.config.ts")).default;
  const plugins = config.plugins ?? [];
  const sharing = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-sharing");
  const { default: withSharing } = await import("expo-sharing/plugin/build/withShareExtension");
  const { default: withAvalonOpensFiles } = await import("../../plugins/withAvalonOpensFiles.cjs");
  const applied = withSharing(
    withAvalonOpensFiles({ ...config, _internal: { projectRoot: process.cwd() } }),
    (sharing as [string, object])[1],
  );
  const run = async <T>(modName: "strings" | "manifest", modResults: T): Promise<T> => {
    const mod = (applied as ExportedConfig).mods?.android?.[modName];
    if (!mod) return modResults;
    const request = { platform: "android", modName, introspect: false, projectRoot: "." };
    return (await mod({ ...applied, modResults, modRequest: request } as never)).modResults as T;
  };
  const strings = await run("strings", { resources: {} as Record<string, unknown> });
  const scheme = (
    strings.resources.string as Array<{ $: { name: string }; _: string }> | undefined
  )?.find((item) => item.$.name === "share_into_scheme")?._;
  const activity = { $: { "android:name": ".MainActivity" }, "intent-filter": [] as unknown[] };
  await run("manifest", {
    manifest: {
      application: [{ $: { "android:name": ".MainApplication" }, activity: [activity] }],
    },
  });
  const actions = (
    activity["intent-filter"] as Array<{ action: Array<{ $: Record<string, string> }> }>
  ).flatMap((filter) => filter.action.map((action) => action.$["android:name"]));

  expect(actions.filter((action) => action === "android.intent.action.SEND")).toHaveLength(1);
  expect(scheme).toBe(config.scheme);
});
