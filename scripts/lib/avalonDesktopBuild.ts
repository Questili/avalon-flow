// Avalon's build step rewrites this literal, as it does apps/desktop/src/avalon/AvalonDesktopOnly.ts.
const AVALON_DESKTOP_BUILD: string = "avalon-desktop:off";
const AVALON_DESKTOP_ONLY = AVALON_DESKTOP_BUILD === "avalon-desktop:on";

const WEB_SCHEMES = new Set(["http", "https"]);

/**
 * Avalon's desktop window opens only its team's links (`kin://`), so the Avalon build never registers
 * as a web browser: no http/https handler and no HTML document type. T3 Code's build is unchanged.
 */
export function avalonDesktopMac<
  T extends {
    readonly extendInfo: Record<string, unknown>;
    readonly protocols: ReadonlyArray<{ readonly schemes: ReadonlyArray<string> }>;
  },
>(mac: T): T {
  if (!AVALON_DESKTOP_ONLY) return mac;
  // The join-only shell denies the camera and runs no terminal commands. macOS ends an app that opens
  // the microphone without saying why.
  const {
    CFBundleDocumentTypes: _webPages,
    NSCameraUsageDescription: _camera,
    ...extendInfo
  } = mac.extendInfo;
  return {
    ...mac,
    extendInfo: {
      ...extendInfo,
      NSMicrophoneUsageDescription: "Avalon Flow uses the microphone when you dictate a message.",
      NSLocalNetworkUsageDescription:
        "Avalon Flow connects to your team’s server on the local network.",
    },
    protocols: mac.protocols.filter(
      (protocol) => !protocol.schemes.some((scheme) => WEB_SCHEMES.has(scheme)),
    ),
  };
}
