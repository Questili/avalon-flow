// oxlint-disable effecttsgo/global-console, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const packageName = "com.questili.avalon";

export function appLinks(env: {
  readonly AVALON_APPLE_TEAM_ID?: string | undefined;
  readonly AVALON_ANDROID_CERT_SHA256?: string | undefined;
}) {
  const teamId = env.AVALON_APPLE_TEAM_ID;
  if (teamId && !/^[A-Z0-9]{10}$/.test(teamId)) {
    throw new Error("AVALON_APPLE_TEAM_ID must contain exactly 10 uppercase letters or digits.");
  }

  const fingerprints = env.AVALON_ANDROID_CERT_SHA256
    ? env.AVALON_ANDROID_CERT_SHA256.split(",").map((value) => value.trim())
    : [];
  if (fingerprints.some((value) => !/^(?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}$/.test(value))) {
    throw new Error(
      "AVALON_ANDROID_CERT_SHA256 must contain comma-separated SHA-256 fingerprints (32 colon-separated hex pairs each).",
    );
  }

  const appID = teamId ? `${teamId}.${packageName}` : undefined;
  return {
    "apple-app-site-association.json": {
      // Invites open the app here instead of by its scheme, which any app can claim.
      applinks: {
        details: appID
          ? [
              {
                appIDs: [appID],
                components: [{ "/": "/threads/*" }, { "/": "/avalon/join" }],
              },
            ]
          : [],
      },
      // Lets the app's sign-in sheet end at /avalon-oauth on this host; no other app can.
      webcredentials: { apps: appID ? [appID] : [] },
    },
    "assetlinks.json":
      fingerprints.length > 0
        ? [
            {
              relation: ["delegate_permission/common.handle_all_urls"],
              target: {
                namespace: "android_app",
                package_name: packageName,
                sha256_cert_fingerprints: [
                  ...new Set(fingerprints.map((value) => value.toUpperCase())),
                ],
              },
            },
          ]
        : [],
  };
}

if (import.meta.main) {
  const directory = process.argv[2];
  if (!directory) throw new Error("Usage: app-links.ts <output-directory>");
  const { AVALON_APPLE_TEAM_ID, AVALON_ANDROID_CERT_SHA256 } = process.env;
  const files = appLinks({ AVALON_APPLE_TEAM_ID, AVALON_ANDROID_CERT_SHA256 });

  if (!AVALON_APPLE_TEAM_ID) {
    console.log("AVALON_APPLE_TEAM_ID is unset: apple-app-site-association.json claims no app.");
  }
  if (!AVALON_ANDROID_CERT_SHA256) {
    console.log("AVALON_ANDROID_CERT_SHA256 is unset: assetlinks.json claims no app.");
  }
  for (const [name, body] of Object.entries(files)) {
    NodeFS.writeFileSync(NodePath.join(directory, name), `${JSON.stringify(body, null, 2)}\n`);
  }
}
