import { otherWebProof } from "./proof-expectations.ts";
import { KinCompanyProfile } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { brandEdit } from "./brand.ts";
import { replace } from "./list-variants.ts";
import { hang } from "./read-faults.ts";
import type { SimHandle, SimRule, SimScenario } from "./types.local.ts";

const profileMethod = "kin.work.companyProfile";
const codec = Schema.toCodecJson(KinCompanyProfile);
const decode = Schema.decodeUnknownSync(codec);
const encode = Schema.encodeSync(codec);
const logo = {
  attachmentId: "sim-winter-catalogue-logo",
  name: "winter-catalogue-logo.png",
  mimeType: "image/png",
  bytes: 128,
  width: 24,
  height: 24,
  sha256: "0".repeat(64),
} as const;
function logoFixture(extra: ReadonlyArray<SimRule> = []) {
  return async (sim: SimHandle) => {
    const profile = decode(await sim.rpc("owner", profileMethod));
    const asset = "assets.createUrl";
    await sim.setRules([
      replace(profileMethod, encode({ ...profile, logo })),
      {
        ...hang(asset),
        match: {
          method: asset,
          payloadContains: {
            resource: {
              _tag: "attachment",
              attachmentId: logo.attachmentId,
              fileName: logo.name,
              mimeType: logo.mimeType,
            },
          },
        },
      },
      ...extra,
    ]);
  };
}

export const brandLogoLoading = {
  ...brandEdit,
  id: "other.company-brand.logo-loading",
  webProof: otherWebProof("other.company-brand.logo-loading"),
  title: "Company brand: logo description arrives before its image",
  covers: ["web.company-brand.loading", "web.company-brand.role-canedit"],
  setup: logoFixture(),
  steps: [],
  settle: { text: logo.name },
} satisfies SimScenario;

export const brandLogoPending = {
  ...brandEdit,
  id: "other.company-brand.remove-logo-pending",
  webProof: otherWebProof("other.company-brand.remove-logo-pending"),
  title: "Company brand: removal of the logo stays in flight",
  covers: ["web.company-brand.pending-kin-brand-removelogo"],
  setup: logoFixture([hang("kin.work.setCompanyProfile")]),
  steps: [
    ...brandEdit.steps,
    { do: "tap", target: "Remove logo" },
    { do: "tap", target: "Remove the logo? › Remove logo" },
  ],
  settle: { text: "Saving…" },
} satisfies SimScenario;
