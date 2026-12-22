// oxlint-disable effecttsgo/global-date, effecttsgo/global-fetch, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

type Platform = "ios" | "android";
type Update = {
  channel: string;
  runtimeVersion: string;
  platform: Platform;
  id: string;
  commit: string;
  createdAt: string;
  manifestHash: string;
};
type AssetFile = { contentType: string; size: number };
type Index = {
  version: 1;
  url: string;
  updates: Update[];
  assets: Record<string, AssetFile>;
};
type ExportMetadata = {
  version: number;
  bundler: string;
  fileMetadata: Partial<
    Record<Platform, { bundle: string; assets: { path: string; ext: string }[] }>
  >;
};
type ExpoConfig = {
  plugins?: unknown;
  android?: { googleServicesFile?: string };
  extra?: { observability?: { tracesToken?: unknown } };
  updates?: {
    enabled?: boolean;
    url?: string;
    requestHeaders?: Record<string, string>;
    codeSigningCertificate?: string;
    codeSigningMetadata?: { keyid?: string; alg?: string };
  };
};
type Route = {
  src: string;
  dest?: string;
  status?: number;
  has?: { type: "header"; key: string; value: string }[];
  headers: Record<string, string>;
};

const contentTypes = {
  avif: "image/avif",
  gif: "image/gif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  otf: "font/otf",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  wav: "audio/wav",
  webp: "image/webp",
  woff: "font/woff",
  woff2: "font/woff2",
  xml: "application/xml",
} as const;

const launchContentType = "application/javascript";
const segment = /^[a-zA-Z0-9_-]+$/;
const sha256 = /^[a-f0-9]{64}$/;
const gitSha = /^[a-f0-9]{40}$/;
const boundary = "avalon-flow-update";
const noCache = "private, max-age=0, no-store, no-transform";
const protocolHeaders = {
  "expo-protocol-version": "1",
  "expo-sfv-version": "0",
  "cache-control": noCache,
};
const hashBytes = (bytes: Buffer) => NodeCrypto.createHash("sha256").update(bytes);
const isPlatform = (value: string): value is Platform => value === "ios" || value === "android";
const updateKey = ({
  channel,
  runtimeVersion,
  platform,
}: Omit<Update, "id" | "commit" | "createdAt" | "manifestHash">) =>
  `${channel}/${runtimeVersion}/${platform}`;
const manifestPath = (update: Update) => `${updateKey(update)}/manifest`;
const header = (key: string, value: string) => ({
  type: "header" as const,
  key,
  value: `^${value}$`,
});
const assetPath = (hash: string) => `assets/${hash}`;

function httpsUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("Use a plain HTTPS URL, without credentials, query parameters or fragments.");
  }
  return url;
}

function renderRoutes(index: Index) {
  const manifestHeaders = {
    ...protocolHeaders,
    "content-type": `multipart/mixed; boundary=${boundary}`,
  };
  const routes: Route[] = [];
  for (const update of index.updates) {
    const path = `/${manifestPath(update)}`;
    routes.push({
      src: "^/manifest$",
      dest: path,
      has: [
        header("expo-protocol-version", "1"),
        header("expo-channel-name", update.channel),
        header("expo-runtime-version", update.runtimeVersion),
        header("expo-platform", update.platform),
      ],
      headers: manifestHeaders,
    });
  }
  routes.push({ src: "^/manifest$", status: 204, headers: protocolHeaders });
  for (const update of index.updates) {
    const path = `/${manifestPath(update)}`;
    routes.push({ src: `^${path}$`, dest: path, headers: manifestHeaders });
  }
  routes.push({
    src: "^/index\\.json$",
    dest: "/index.json",
    headers: { "cache-control": noCache },
  });
  const hashesByType = new Map<string, string[]>();
  for (const [hash, { contentType }] of Object.entries(index.assets)) {
    const group = hashesByType.get(contentType) ?? [];
    group.push(hash);
    hashesByType.set(contentType, group);
  }
  for (const [contentType, hashes] of hashesByType) {
    for (let start = 0; start < hashes.length; start += 32) {
      routes.push({
        src: `^/assets/(${hashes.slice(start, start + 32).join("|")})$`,
        dest: "/assets/$1",
        headers: {
          "cache-control": "public, max-age=31536000, immutable, no-transform",
          "content-type": contentType,
          "x-content-type-options": "nosniff",
        },
      });
    }
  }
  return { version: 3, routes };
}

function previousReader(previous: string) {
  if (!/^https?:\/\//i.test(previous)) {
    const read = async (path: string) =>
      NodeFSP.readFile(NodePath.join(previous, ".vercel", "output", "static", path));
    return read;
  }
  const url = httpsUrl(previous);
  if (url.pathname !== "/")
    throw new Error("Pass the previous feed's HTTPS origin, not its manifest path.");
  return async (path: string) => {
    const response = await fetch(new URL(path, url), {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(120_000),
    });
    if (!response.ok)
      throw new Error(`Previous feed is missing ${path} (HTTP ${response.status}).`);
    return Buffer.from(await response.arrayBuffer());
  };
}

async function restorePrevious(
  previous: string,
  index: Index,
  replacing: ReadonlySet<string>,
  put: (path: string, bytes: Buffer) => Promise<void>,
) {
  const read = previousReader(previous);
  const old: Index = JSON.parse(await read("index.json").then((bytes) => bytes.toString()));
  if (old.version !== 1 || old.url !== index.url || !Array.isArray(old.updates) || !old.assets) {
    throw new Error("The previous index is not for this feed URL or schema version.");
  }
  const seen = new Set<string>();
  for (const update of old.updates) {
    if (
      !segment.test(update.channel) ||
      !segment.test(update.runtimeVersion) ||
      !isPlatform(update.platform) ||
      !sha256.test(update.manifestHash) ||
      seen.has(updateKey(update))
    ) {
      throw new Error("The previous feed index has an invalid or duplicate manifest entry.");
    }
    seen.add(updateKey(update));
    if (replacing.has(updateKey(update))) continue;
    const path = manifestPath(update);
    const bytes = await read(path);
    if (hashBytes(bytes).digest("hex") !== update.manifestHash) {
      throw new Error(`Previous manifest does not match the index: ${path}.`);
    }
    await put(path, bytes);
    index.updates.push(update);
  }
  for (const [hash, file] of Object.entries(old.assets)) {
    if (
      !sha256.test(hash) ||
      ![launchContentType, ...Object.values(contentTypes)].includes(file.contentType)
    ) {
      throw new Error("The previous feed index has an invalid asset entry.");
    }
    const path = assetPath(hash);
    const bytes = await read(path);
    if (bytes.length !== file.size || hashBytes(bytes).digest("hex") !== hash) {
      throw new Error(`Previous asset does not match the index: ${path}.`);
    }
    await put(path, bytes);
    index.assets[hash] = file;
  }
}

export async function buildFeed(options: {
  output: string;
  exported: string;
  previous?: string;
  url: string;
  channel: string;
  commit: string;
  runtimes: readonly (readonly [Platform, string])[];
  appConfig: ExpoConfig;
  publicConfig: ExpoConfig;
  privateKey: Buffer;
  certificate: Buffer;
}) {
  const { channel, commit, runtimes, publicConfig } = options;
  const url = httpsUrl(options.url);
  if (url.pathname !== "/manifest") throw new Error("AVALON_UPDATES_URL must end in /manifest.");
  if (
    !segment.test(channel) ||
    !gitSha.test(commit) ||
    runtimes.length === 0 ||
    runtimes.some(([platform, runtime]) => !isPlatform(platform) || !segment.test(runtime))
  ) {
    throw new Error("Expected a channel, full Git SHA and platform native fingerprints.");
  }
  const updates = options.appConfig.updates;
  const signing = updates?.codeSigningMetadata;
  if (
    !updates?.enabled ||
    updates.url !== options.url ||
    updates.requestHeaders?.["expo-channel-name"] !== channel ||
    !updates.codeSigningCertificate ||
    signing?.alg !== "rsa-v1_5-sha256" ||
    !signing.keyid ||
    !segment.test(signing.keyid)
  ) {
    throw new Error(
      "Branded app configuration does not enable signed updates for this feed and channel.",
    );
  }
  const { plugins: _plugins, ...expoClient } = publicConfig;
  if (publicConfig.extra?.observability) {
    const { tracesToken, ...observability } = publicConfig.extra.observability;
    // Expo's config serializer turns an unset (null) extra value into an empty object.
    const expoNull =
      typeof tracesToken === "object" &&
      tracesToken !== null &&
      !Array.isArray(tracesToken) &&
      Object.keys(tracesToken).length === 0;
    if (tracesToken && !expoNull) {
      throw new Error(
        "Remove the mobile telemetry ingest token from the build and publishing environment.",
      );
    }
    expoClient.extra = { ...publicConfig.extra, observability };
  }
  if (expoClient.android) {
    const { googleServicesFile: _googleServicesFile, ...android } = expoClient.android;
    expoClient.android = android;
  }

  const key = NodeCrypto.createPrivateKey(options.privateKey);
  const certificate = new NodeCrypto.X509Certificate(options.certificate);
  if (key.asymmetricKeyType !== "rsa" || !certificate.checkPrivateKey(key)) {
    throw new Error("The RSA private key does not match the update certificate.");
  }
  const now = new Date();
  if (now < new Date(certificate.validFrom) || now > new Date(certificate.validTo)) {
    throw new Error("The update certificate is not valid at the time of publication.");
  }

  const exported = NodePath.resolve(options.exported);
  const metadata: ExportMetadata = JSON.parse(
    await NodeFSP.readFile(NodePath.join(exported, "metadata.json"), "utf8"),
  );
  if (metadata.version !== 0 || metadata.bundler !== "metro") {
    throw new Error("Unsupported Expo export metadata format.");
  }
  const output = NodePath.join(options.output, ".vercel", "output");
  const put = async (path: string, bytes: Buffer) => {
    const dest = NodePath.join(output, "static", path);
    await NodeFSP.mkdir(NodePath.dirname(dest), { recursive: true });
    await NodeFSP.writeFile(dest, bytes, { flag: "wx" });
  };

  const index: Index = { version: 1, url: url.href, updates: [], assets: {} };
  const replacing = new Set(
    runtimes.map(([platform, runtimeVersion]) => updateKey({ channel, runtimeVersion, platform })),
  );
  if (options.previous) await restorePrevious(options.previous, index, replacing, put);

  async function addAsset(path: string, extension?: string) {
    const absolute = NodePath.resolve(exported, path);
    if (!absolute.startsWith(exported + NodePath.sep))
      throw new Error("An Expo export path is outside the export.");
    const bytes = await NodeFSP.readFile(absolute);
    const hash = hashBytes(bytes).digest("hex");
    const contentType =
      extension === undefined
        ? launchContentType
        : Object.hasOwn(contentTypes, extension)
          ? contentTypes[extension as keyof typeof contentTypes]
          : undefined;
    if (!contentType) throw new Error(`Unsupported Expo asset type: ${extension}.`);
    const known = index.assets[hash];
    if (known?.contentType && known.contentType !== contentType) {
      throw new Error("An Expo asset has conflicting content types for the same bytes.");
    }
    if (!known) {
      await put(assetPath(hash), bytes);
      index.assets[hash] = { contentType, size: bytes.length };
    }
    return {
      hash: Buffer.from(hash, "hex").toString("base64url"),
      key: NodeCrypto.createHash("md5").update(bytes).digest("hex"),
      contentType,
      ...(extension === undefined ? {} : { fileExtension: `.${extension}` }),
      url: new URL(assetPath(hash), url).href,
    };
  }

  for (const [platform, runtimeVersion] of runtimes) {
    const exportedFiles = metadata.fileMetadata[platform];
    if (!exportedFiles?.bundle?.endsWith(".hbc") || !Array.isArray(exportedFiles.assets)) {
      throw new Error(`The ${platform} export is missing its Hermes bundle or asset list.`);
    }
    const id = NodeCrypto.randomUUID();
    const createdAt = now.toISOString();
    const launchAsset = await addAsset(exportedFiles.bundle);
    const assets = [];
    for (const asset of exportedFiles.assets) assets.push(await addAsset(asset.path, asset.ext));
    const body = Buffer.from(
      JSON.stringify({
        id,
        createdAt,
        runtimeVersion,
        launchAsset,
        assets,
        metadata: {},
        extra: { expoClient },
      }),
    );
    const signature = NodeCrypto.sign("RSA-SHA256", body, key).toString("base64");
    const multipart = Buffer.concat([
      Buffer.from(
        [
          `--${boundary}`,
          'content-disposition: form-data; name="manifest"',
          "content-type: application/json",
          `expo-signature: sig="${signature}", keyid="${signing.keyid}", alg="${signing.alg}"`,
          "",
          "",
        ].join("\r\n"),
      ),
      body,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const update = {
      channel,
      runtimeVersion,
      platform,
      id,
      commit,
      createdAt,
      manifestHash: hashBytes(multipart).digest("hex"),
    };
    await put(manifestPath(update), multipart);
    index.updates.push(update);
  }
  await put("index.json", Buffer.from(`${JSON.stringify(index, null, 2)}\n`));
  await NodeFSP.writeFile(
    NodePath.join(output, "config.json"),
    `${JSON.stringify(renderRoutes(index), null, 2)}\n`,
    { flag: "wx" },
  );
  return index;
}

if (import.meta.main) {
  // publish.sh owns the CLI; only this process receives the signing key path.
  const [output, exported, previous, commit, publicConfigPath, ...pairs] = process.argv.slice(2);
  const {
    AVALON_UPDATES_URL: url,
    AVALON_UPDATES_CHANNEL: channel,
    AVALON_UPDATES_CODE_SIGNING_CERT: certPath,
    AVALON_UPDATES_PRIVATE_KEY: keyPath,
  } = process.env;
  if (
    !output ||
    !exported ||
    !commit ||
    !publicConfigPath ||
    !url ||
    !channel ||
    !certPath ||
    !keyPath
  ) {
    throw new Error("Call the feed builder from publish.sh.");
  }
  const runtimes = pairs.map((pair) => {
    const [platform, fingerprint] = pair.split("=");
    if (!platform || !isPlatform(platform) || !fingerprint)
      throw new Error("Invalid platform fingerprint.");
    return [platform, fingerprint] as const;
  });
  const stdin = [];
  for await (const chunk of process.stdin) stdin.push(chunk);
  await buildFeed({
    output,
    exported,
    ...(previous ? { previous } : {}),
    url,
    channel,
    commit,
    runtimes,
    appConfig: JSON.parse(Buffer.concat(stdin).toString()),
    publicConfig: JSON.parse(await NodeFSP.readFile(publicConfigPath, "utf8")),
    privateKey: await NodeFSP.readFile(keyPath),
    certificate: await NodeFSP.readFile(certPath),
  });
}
