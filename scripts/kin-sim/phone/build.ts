import { KIN_SIGN_IN_RETURN_BY_SCHEME } from "@t3tools/contracts";
import { BUNDLE_ID as stockBundle } from "../../mobile-e2e/device.ts";
import type { SimBrand } from "../brand/state.ts";
import { phonePlatform } from "./platform.ts";

export const brandedIPhone = {
  variant: "avalon-flow-ios-dev",
  app: "com.gldroger.kin.dev",
  scheme: "kin-dev",
  name: "Avalon Flow Dev",
  buildNumber: "9100",
} as const;
const stock = {
  app: stockBundle,
  scheme: Object.entries(KIN_SIGN_IN_RETURN_BY_SCHEME).find(
    ([, returnTo]) => returnTo === "t3-app-dev",
  )?.[0],
};

export type PhoneBuild = typeof brandedIPhone.variant | "unbranded" | "unknown";

export function phoneBuild(env = process.env) {
  const platform = phonePlatform(env);
  const variant = env.KIN_SIM_PHONE_BUILD;
  if (variant !== undefined && variant !== brandedIPhone.variant && variant !== "unbranded")
    throw new Error("KIN_SIM_PHONE_BUILD must be avalon-flow-ios-dev or unbranded");
  if (variant === brandedIPhone.variant && platform !== "ios")
    throw new Error("avalon-flow-ios-dev requires an iOS device");

  const expected = variant === brandedIPhone.variant ? brandedIPhone : stock;
  const app = env.KIN_SIM_APP_ID ?? (platform === "ios" ? expected.app : undefined);
  const scheme = env.KIN_SIM_PHONE_SCHEME ?? (platform === "ios" ? expected.scheme : undefined);
  if (!app || !scheme || !/^[a-z][a-z0-9+.-]+$/.test(scheme))
    throw new Error("Set KIN_SIM_APP_ID and KIN_SIM_PHONE_SCHEME to the installed client identity");
  const isStock = app === stock.app && scheme === stock.scheme;
  if (
    (variant === brandedIPhone.variant && (app !== expected.app || scheme !== expected.scheme)) ||
    (variant === "unbranded" && !isStock)
  )
    throw new Error(`The ${variant} phone build requires ${expected.app} and ${expected.scheme}`);

  return { build: variant ?? (isStock ? "unbranded" : "unknown"), platform, app, scheme } as const;
}

export function isBrandedPhoneMetro(brand: SimBrand | undefined): brand is SimBrand {
  return (
    brand?.profile === "phone" &&
    brand.variant === "avalon-flow" &&
    /^[a-f0-9]{40}$/.test(brand.sourceCommit) &&
    /^[a-f0-9]{64}$/.test(brand.brandingDigest ?? "") &&
    Array.isArray(brand.scopes) &&
    brand.scopes.length === 1 &&
    brand.scopes[0] === "full" &&
    brand.switches?.EXPO_PUBLIC_KIN_ONLY === "1"
  );
}

// The ordinary branding pass leaves the T3 development icon. Only the simulator
// build with the generated native assets replaced is stamped with this build number.
export function requireBrandedIPhone(
  nativeApp: { id?: unknown; name?: unknown; buildNumber?: unknown } | undefined,
) {
  if (
    nativeApp?.id !== brandedIPhone.app ||
    nativeApp.name !== brandedIPhone.name ||
    nativeApp.buildNumber !== brandedIPhone.buildNumber
  )
    throw new Error(
      "Expected the installed Avalon Flow iOS development client, not just its Metro bundle",
    );
}
