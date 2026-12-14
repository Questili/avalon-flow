import { afterEach, expect, it, vi } from "vite-plus/test";

const repoEnv: Record<string, string | undefined> = {};
vi.mock("../../../../scripts/lib/public-config.ts", () => ({ loadRepoEnv: () => repoEnv }));

afterEach(() => {
  delete repoEnv.EXPO_PUBLIC_KIN_ONLY;
});

async function buildPlugins(kinOnly: string | undefined) {
  vi.resetModules();
  repoEnv.EXPO_PUBLIC_KIN_ONLY = kinOnly;
  const plugins = (await import("../../app.config.ts")).default.plugins ?? [];
  const sharing = plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-sharing");
  return {
    opensFiles: plugins.includes("./plugins/withKinOpensFiles.cjs"),
    androidSharing: (sharing as [string, { android: { enabled: boolean } }])[1].android.enabled,
  };
}

it("builds the Kin-only app when EXPO_PUBLIC_KIN_ONLY is 1, and the full app otherwise", async () => {
  expect(await buildPlugins("1")).toEqual({ opensFiles: true, androidSharing: false });
  expect(await buildPlugins(undefined)).toEqual({ opensFiles: false, androidSharing: true });
  expect(await buildPlugins("0")).toEqual({ opensFiles: false, androidSharing: true });
});

it("lists only the providers agents may run on in the Kin-only app, and every one otherwise", async () => {
  const { kinOnlyProviders } = await import("./kinOnlyProviders");
  const providers = ["codex", "claudeAgent", "grok", "antigravity", "acpRegistry"].map(
    (driver) => ({ driver }),
  );
  const drivers = (list: ReadonlyArray<{ driver: string }>) => list.map(({ driver }) => driver);
  expect(drivers(kinOnlyProviders(providers, false, true))).toEqual(["claudeAgent"]);
  expect(drivers(kinOnlyProviders(providers, true, true))).toEqual(["codex", "claudeAgent"]);
  expect(drivers(kinOnlyProviders(providers, false, false))).toEqual(drivers(providers));
});
