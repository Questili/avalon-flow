import * as NodeVM from "node:vm";
import { describe, expect, it } from "vite-plus/test";

import {
  brandMobileConfig,
  MOBILE_TELEMETRY_ENV,
  NO_CRASH_REPORTS_ENDPOINT,
} from "./avalonBrandMobileConfig.ts";

it.each([
  ["on", true],
  ["off", false],
] as const)(
  "refuses production without a project ID with self-hosted updates switched %s",
  (_state, updatesEnabled) => {
    const { output, problems } = brandMobileConfig(`
const config = {
  slug: "upstream", owner: "upstream",
  ios: { appleTeamId: "UPSTREAM", associatedDomains: [] },
  android: { intentFilters: [{ data: [{ scheme: "https", host: HOSTED_APP_HOST }] }] },
  plugins: ["upstream-plugin"],
  variants: [{ relyingParty: "one" }, { relyingParty: "two" }, { relyingParty: "three" }],
  updates: { enabled: ${updatesEnabled}, url: "https://upstream.invalid/manifest" },
  extra: { observability: { tracesToken: null }, eas: { projectId: "upstream", observe: {} } },
};
config
`);
    expect(problems).toEqual([]);
    const read = (APP_VARIANT: string, projectId?: string) =>
      NodeVM.runInNewContext(output, {
        APP_VARIANT,
        isIosPersonalTeamBuild: false,
        HOSTED_APP_HOST: "app.example.test",
        process: {
          env: {
            AVALON_EAS_PROJECT_ID: projectId,
            AVALON_UPDATES_URL: "https://updates.example.test/manifest",
            AVALON_UPDATES_CODE_SIGNING_CERT: "supplied-path.cer",
          },
        },
      });

    expect(read("development")).toMatchObject({ updates: { enabled: false, url: undefined } });
    expect(() => read("production")).toThrow("Set AVALON_EAS_PROJECT_ID");
    expect(() => read("production", "  ")).toThrow("Set AVALON_EAS_PROJECT_ID");
    expect(read("production", "fixture-project")).toMatchObject({
      updates: { enabled: updatesEnabled, url: "https://updates.example.test/manifest" },
      extra: { eas: { projectId: "fixture-project" } },
    });
    expect(read("production", "fixture-project")).toMatchObject({
      ios: {
        associatedDomains: ["applinks:app.example.test", "webcredentials:app.example.test"],
      },
      android: {
        intentFilters: [
          {
            data: [
              { scheme: "https", host: "app.example.test" },
              { scheme: "https", host: "app.example.test", path: "/avalon/join" },
            ],
          },
        ],
      },
      plugins: ["./plugins/withAvalonUrlSchemes.cjs", "upstream-plugin"],
    });
    expect(read("development")).toMatchObject({ ios: { associatedDomains: [] } });
  },
);

describe("the phone's crash reports and traces", () => {
  const upstream = `
const config = {
  slug: "upstream", owner: "upstream",
  ios: { appleTeamId: "UPSTREAM", associatedDomains: [] },
  android: { intentFilters: [{ data: [{ scheme: "https", host: HOSTED_APP_HOST }] }] },
  plugins: ["upstream-plugin"],
  variants: [{ relyingParty: "one" }, { relyingParty: "two" }, { relyingParty: "three" }],
  updates: { enabled: true, url: "https://upstream.invalid/manifest" },
  extra: {
    relay: { url: process.env.T3CODE_RELAY_URL ?? null },
    observability: {
      tracesUrl: process.env.EXPO_PUBLIC_OTLP_TRACES_URL ?? "https://traces.example.test/v1/traces",
      tracesDataset: process.env.EXPO_PUBLIC_OTLP_TRACES_DATASET ?? null,
      tracesToken: process.env.EXPO_PUBLIC_OTLP_TRACES_TOKEN ?? null,
    },
    eas: { projectId: "upstream", observe: { endpointUrl: "https://relay.example.test/v1/mobile/observe" } },
  },
};
config
`;
  const { output, problems } = brandMobileConfig(upstream);
  const read = (APP_VARIANT: string, env: Record<string, string> = {}) =>
    NodeVM.runInNewContext(output, {
      APP_VARIANT,
      isIosPersonalTeamBuild: false,
      HOSTED_APP_HOST: "app.example.test",
      process: { env: { AVALON_EAS_PROJECT_ID: "fixture-project", ...env } },
    }).extra;
  const relay = { T3CODE_RELAY_URL: "https://relay.example.test" };

  it.each(MOBILE_TELEMETRY_ENV)("a production build refuses %s, naming it", (name) => {
    expect(problems).toEqual([]);
    expect(() => read("production", { [name]: "set" })).toThrow(
      `unset ${name} for a production build`,
    );
    expect(read("production", { [name]: "  " }).observability).toEqual({
      tracesUrl: null,
      tracesDataset: null,
      tracesToken: null,
    });
  });

  it("names every trace setting that is set at once", () => {
    expect(() =>
      read("production", {
        EXPO_PUBLIC_OTLP_TRACES_TOKEN: "t",
        T3CODE_MOBILE_OTLP_TRACES_DATASET: "d",
      }),
    ).toThrow("unset T3CODE_MOBILE_OTLP_TRACES_DATASET, EXPO_PUBLIC_OTLP_TRACES_TOKEN for");
  });

  it("keeps the relay in production but sends crash reports nowhere", () => {
    expect(read("production", relay)).toEqual({
      relay: { url: "https://relay.example.test" },
      observability: { tracesUrl: null, tracesDataset: null, tracesToken: null },
      eas: { projectId: "fixture-project", observe: { endpointUrl: NO_CRASH_REPORTS_ENDPOINT } },
    });
    expect(new URL(NO_CRASH_REPORTS_ENDPOINT).hostname.endsWith(".invalid")).toBe(true);
  });

  it.each(["development", "preview"])(
    "leaves a %s build's settings as upstream has them",
    (variant) => {
      const env = {
        ...relay,
        EXPO_PUBLIC_OTLP_TRACES_DATASET: "d",
        EXPO_PUBLIC_OTLP_TRACES_TOKEN: "t",
      };
      expect(read(variant, env)).toEqual({
        relay: { url: "https://relay.example.test" },
        observability: {
          tracesUrl: "https://traces.example.test/v1/traces",
          tracesDataset: "d",
          tracesToken: "t",
        },
        eas: {
          projectId: "fixture-project",
          observe: { endpointUrl: "https://relay.example.test/v1/mobile/observe" },
        },
      });
    },
  );
});
