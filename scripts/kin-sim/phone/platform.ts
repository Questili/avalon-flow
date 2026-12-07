import type { PhoneBuild } from "./build.ts";

export type PhonePlatform = "ios" | "android";

export function phonePlatform(env = process.env): PhonePlatform {
  const platform = env.KIN_SIM_PHONE_PLATFORM ?? "ios";
  if (platform !== "ios" && platform !== "android")
    throw new Error("KIN_SIM_PHONE_PLATFORM must be ios or android");
  return platform;
}

export function phoneLoopback(platform: PhonePlatform) {
  return platform === "android" ? "10.0.2.2" : "127.0.0.1";
}

export function phoneMetroHost(platform: PhonePlatform, host = phoneLoopback(platform)) {
  if (host !== "127.0.0.1" && host !== phoneLoopback(platform))
    throw new Error("The phone Metro host must be the platform's local loopback or adb reverse");
  return host;
}

export function phoneOpenFlags(platform: PhonePlatform) {
  return platform === "android" ? ["--no-test-ime"] : [];
}

export function assertPhoneResume(
  platform: PhonePlatform,
  renderer: string,
  audit: boolean,
  existing: ReadonlyArray<{
    readonly surface: string;
    readonly phonePlatform?: PhonePlatform;
    readonly phoneBuild?: PhoneBuild;
    readonly timing?: { readonly renderer: string };
    readonly hostNameAudit?: "passed";
  }>,
  build?: PhoneBuild,
) {
  for (const pose of existing) {
    if (pose.surface !== "phone") continue;
    if (build !== undefined && phoneBuildOf(pose) !== build)
      throw new Error(
        "Resume phone captures with the same native build; use a new output directory",
      );
    if (
      (pose.phonePlatform ?? "ios") !== platform ||
      (platform === "android" && pose.timing?.renderer !== renderer) ||
      (audit && pose.hostNameAudit !== "passed")
    )
      throw new Error(
        "Resume phone captures with the same platform, renderer and screenshot audit",
      );
  }
}

export function phoneBuildOf(pose: {
  readonly phonePlatform?: PhonePlatform;
  readonly phoneBuild?: PhoneBuild;
}) {
  return pose.phoneBuild ?? (pose.phonePlatform === "android" ? "unknown" : "unbranded");
}

export function pairingDeepLink(
  link: string,
  { scheme, platform }: { readonly scheme: string; readonly platform: PhonePlatform },
  port: number,
  owner: boolean,
) {
  const outer = new URL(link);
  const nested = outer.searchParams.get(owner ? "pairingUrl" : "link");
  if (!nested || new URL(nested).origin !== `http://${phoneLoopback(platform)}:${port}`)
    throw new Error("Refused a pairing link outside the named fixture");
  outer.protocol = `${scheme}:`;
  return outer.href;
}
