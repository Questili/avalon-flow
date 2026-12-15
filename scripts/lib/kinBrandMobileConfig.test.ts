import * as NodeVM from "node:vm";
import { expect, it } from "vite-plus/test";

import { brandMobileConfig } from "./kinBrandMobileConfig.ts";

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
  extra: { eas: { projectId: "upstream" } },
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
            KIN_EAS_PROJECT_ID: projectId,
            KIN_UPDATES_URL: "https://updates.example.test/manifest",
            KIN_UPDATES_CODE_SIGNING_CERT: "supplied-path.cer",
          },
        },
      });

    expect(read("development")).toMatchObject({ updates: { enabled: false, url: undefined } });
    expect(() => read("production")).toThrow("Set KIN_EAS_PROJECT_ID");
    expect(() => read("production", "  ")).toThrow("Set KIN_EAS_PROJECT_ID");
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
              { scheme: "https", host: "app.example.test", path: "/kin/join" },
            ],
          },
        ],
      },
      plugins: ["./plugins/withKinUrlSchemes.cjs", "upstream-plugin"],
    });
    expect(read("development")).toMatchObject({ ios: { associatedDomains: [] } });
  },
);
