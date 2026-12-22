// Detaches the branded apps/mobile/app.config.ts from T3 Code's Apple, Expo and Clerk accounts.
// A structural edit of named config keys, not text rules: each key must be found exactly as
// often as expected, so an upstream reshuffle fails the run instead of leaving T3's ids behind.
import { Lang, parse, type Edit, type SgNode } from "@ast-grep/napi";

export const MOBILE_CONFIG_FILE = "apps/mobile/app.config.ts";
export const MISSING_MOBILE_PROJECT =
  "Set AVALON_EAS_PROJECT_ID to the Avalon Flow Expo project ID before building a phone release.";

/** Ops values the owner supplies; unset ones leave the build without that capability. */
export const MOBILE_OPS_ENV = {
  AVALON_APPLE_TEAM_ID: "iOS signing team (appleTeamId)",
  AVALON_EAS_PROJECT_ID:
    "Expo project (extra.eas.projectId; update feed if AVALON_UPDATES_URL is unset)",
  AVALON_UPDATES_URL: "Optional self-hosted OTA feed URL (updates.url)",
  AVALON_EXPO_OWNER: "Expo account that owns the EAS project (owner)",
  AVALON_UPDATES_CODE_SIGNING_CERT:
    "OTA updates: they need a signing certificate, a path from apps/mobile (updates.codeSigningCertificate)",
} as const;

const env = (name: keyof typeof MOBILE_OPS_ENV) => `process.env.${name}`;

/**
 * The settings that export the phone's connection traces (`extra.observability`), under both of
 * their names. The privacy policy says the phone app sends no crash reports, so a production
 * build refuses them; `T3CODE_RELAY_URL` stays, because it is also the T3 Connect relay.
 */
export const MOBILE_TELEMETRY_ENV = [
  "EXPO_PUBLIC_OTLP_TRACES_URL",
  "T3CODE_MOBILE_OTLP_TRACES_URL",
  "EXPO_PUBLIC_OTLP_TRACES_DATASET",
  "T3CODE_MOBILE_OTLP_TRACES_DATASET",
  "EXPO_PUBLIC_OTLP_TRACES_TOKEN",
  "T3CODE_MOBILE_OTLP_TRACES_TOKEN",
] as const;
/** Where crash reports go with the relay set: a name that never resolves (RFC 6761). */
export const NO_CRASH_REPORTS_ENDPOINT = "https://observe.invalid";
const refuseTelemetry =
  `(() => { const set = ${JSON.stringify(MOBILE_TELEMETRY_ENV)}.filter((name) => process.env[name]?.trim()); ` +
  `if (set.length > 0) throw new Error(\`Avalon Flow's phone app sends no crash reports or traces: unset \${set.join(", ")} for a production build.\`); ` +
  `return { tracesUrl: null, tracesDataset: null, tracesToken: null }; })()`;
/** Drops every URL scheme but the build's own; first in `plugins`, so it runs last. */
export const AVALON_URL_SCHEMES_PLUGIN = "./plugins/withAvalonUrlSchemes.cjs";
const AVALON_JOIN_PATH = "/avalon/join";

const pairsNamed = (scope: SgNode, key: string) =>
  scope.findAll({
    rule: {
      kind: "pair",
      has: { field: "key", regex: `^${key}$`, kind: "property_identifier" },
    },
  });

/** Replaces the value of each `key:` pair inside `scope`, expecting exactly `count` of them. */
function setValue(
  scope: SgNode,
  edits: Array<Edit>,
  problems: Array<string>,
  key: string,
  count: number,
  value: (current: SgNode) => string,
) {
  const pairs = pairsNamed(scope, key);
  if (pairs.length !== count) {
    problems.push(`expected ${count} \`${key}:\` in ${MOBILE_CONFIG_FILE}, found ${pairs.length}`);
    return;
  }
  for (const pair of pairs) {
    const current = pair.field("value")!;
    edits.push(current.replace(value(current)));
  }
}

function within(root: SgNode, problems: Array<string>, key: string): SgNode | undefined {
  const pairs = pairsNamed(root, key);
  if (pairs.length !== 1) {
    problems.push(`expected one \`${key}:\` in ${MOBILE_CONFIG_FILE}, found ${pairs.length}`);
    return undefined;
  }
  return pairs[0]!.field("value") ?? undefined;
}

export function brandMobileConfig(source: string): {
  readonly output: string;
  readonly problems: ReadonlyArray<string>;
} {
  const root = parse(Lang.TypeScript, source).root();
  const edits: Array<Edit> = [];
  const problems: Array<string> = [];
  const set = (scope: SgNode, key: string, count: number, value: (c: SgNode) => string) =>
    setValue(scope, edits, problems, key, count, value);

  set(root, "slug", 1, () => `"avalon"`);
  set(root, "owner", 1, () => env("AVALON_EXPO_OWNER"));
  set(root, "appleTeamId", 1, () => env("AVALON_APPLE_TEAM_ID"));
  set(root, "relyingParty", 3, () => "undefined");
  // The hosted association lists only the store bundle ID. webcredentials lets a connection
  // sign-in return to the app at an https address only it can claim.
  set(
    root,
    "associatedDomains",
    1,
    () =>
      'APP_VARIANT === "production" && !isIosPersonalTeamBuild ? [`applinks:${HOSTED_APP_HOST}`, `webcredentials:${HOSTED_APP_HOST}`] : []',
  );
  // An invite opened on the phone reaches the app at the hosted address, never by its scheme.
  const intentFilters = within(root, problems, "intentFilters");
  if (intentFilters)
    set(intentFilters, "data", 1, (current) =>
      current
        .text()
        .replace(
          /\]$/,
          `, { scheme: "https", host: HOSTED_APP_HOST, path: "${AVALON_JOIN_PATH}" }]`,
        ),
    );
  set(root, "plugins", 1, (current) =>
    current.text().replace(/^\[/, `[\n    "${AVALON_URL_SCHEMES_PLUGIN}",`),
  );

  const projectId = `${env("AVALON_EAS_PROJECT_ID")}?.trim()`;
  const updates = within(root, problems, "updates");
  if (updates) {
    const cert = env("AVALON_UPDATES_CODE_SIGNING_CERT");
    const url = env("AVALON_UPDATES_URL");
    set(updates, "codeSigningCertificate", 0, () => "");
    // The url value also carries the code-signing pairs, which upstream doesn't have.
    set(
      updates,
      "url",
      1,
      () =>
        `${projectId} ? (${url} || \`https://u.expo.dev/\${${projectId}}\`) : undefined,\n` +
        `    codeSigningCertificate: ${projectId} ? ${cert} : undefined,\n` +
        `    codeSigningMetadata: ${projectId} && ${cert} ? { keyid: "main", alg: "rsa-v1_5-sha256" } : undefined`,
    );
    set(updates, "requestHeaders", 0, () => "");
    // Local builds have no EAS build profile to inject the channel.
    set(updates, "enabled", 1, (current) => {
      const enabled = `Boolean(${projectId}) && Boolean(${cert}) && (${current.text()})`;
      return (
        `${enabled},\n` +
        `    requestHeaders: ${enabled} ? { "expo-channel-name": process.env.AVALON_UPDATES_CHANNEL || "production" } : undefined`
      );
    });
  }
  set(
    root,
    "observability",
    1,
    (current) => `APP_VARIANT === "production" ? ${refuseTelemetry} : ${current.text()}`,
  );
  const eas = within(root, problems, "eas");
  if (eas) {
    // expo-observe reads its endpoint from the manifest; with the relay set it would send there.
    set(
      eas,
      "observe",
      1,
      (current) =>
        `APP_VARIANT === "production" ? { endpointUrl: ${JSON.stringify(NO_CRASH_REPORTS_ENDPOINT)} } : ${current.text()}`,
    );
    set(
      eas,
      "projectId",
      1,
      () =>
        `${projectId} || (APP_VARIANT === "production" ? (() => { throw new Error(${JSON.stringify(MISSING_MOBILE_PROJECT)}); })() : undefined)`,
    );
  }

  return { output: problems.length > 0 ? source : root.commitEdits(edits), problems };
}
