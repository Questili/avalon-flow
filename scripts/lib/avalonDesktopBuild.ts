// Avalon's build step rewrites this literal, as it does apps/desktop/src/avalon/AvalonDesktopOnly.ts.
const AVALON_DESKTOP_BUILD: string = "avalon-desktop:off";
const AVALON_DESKTOP_ONLY = AVALON_DESKTOP_BUILD === "avalon-desktop:on";

const WEB_SCHEMES = new Set(["http", "https"]);

/**
 * Avalon's desktop window opens only its team's links (`avalon://`), so the Avalon build never registers
 * as a web browser: no http/https handler and no HTML document type. T3 Code's build is unchanged.
 */
export function avalonDesktopMac<
  T extends {
    readonly extendInfo: Record<string, unknown>;
    readonly protocols: ReadonlyArray<{ readonly schemes: ReadonlyArray<string> }>;
  },
>(mac: T): T {
  if (!AVALON_DESKTOP_ONLY) return mac;
  // The join-only shell denies media access and runs no terminal commands.
  const {
    CFBundleDocumentTypes: _webPages,
    NSCameraUsageDescription: _camera,
    NSMicrophoneUsageDescription: _microphone,
    ...extendInfo
  } = mac.extendInfo;
  return {
    ...mac,
    extendInfo: {
      ...extendInfo,
      NSLocalNetworkUsageDescription:
        "Avalon Flow connects to your team’s server on the local network.",
    },
    protocols: mac.protocols.filter(
      (protocol) => !protocol.schemes.some((scheme) => WEB_SCHEMES.has(scheme)),
    ),
  };
}
