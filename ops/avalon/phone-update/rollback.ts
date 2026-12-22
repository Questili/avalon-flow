// oxlint-disable effecttsgo/global-date, effecttsgo/node-builtin-import -- standalone Node tool, outside an Effect runtime.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

const rollbackType = "rollBackToEmbedded";
const segment = /^[a-zA-Z0-9_-]+$/;
const outputPath = (root: string) => NodePath.join(root, ".vercel", "output");
const manifestHash = (bytes: Buffer) => NodeCrypto.createHash("sha256").update(bytes).digest("hex");

type Release = {
  readonly channel: string;
  readonly platform: string;
  readonly runtimeVersion: string;
  readonly manifestHash: string;
  readonly createdAt: string;
};

export async function writeRollbackFeed(options: {
  output: string;
  previous: string;
  url: string;
  channel: string;
  platform: string;
  runtimeVersion: string;
  commit: string;
  createdAt: string;
  sign: (payload: Buffer) => Buffer;
}) {
  const { channel, platform, runtimeVersion, commit, createdAt } = options;
  const url = new URL(options.url);
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/manifest" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !segment.test(channel) ||
    !segment.test(runtimeVersion) ||
    (platform !== "ios" && platform !== "android") ||
    !/^[a-f0-9]{40}$/.test(commit)
  ) {
    throw new Error("Expected a feed HTTPS URL, channel, platform, runtime and full Git SHA.");
  }

  // Routes already select this channel, runtime and platform. Keep the previous build output
  // intact and change only the response at that exact destination and its index entry.
  const previous = await NodeFSP.realpath(outputPath(options.previous));
  const destination = outputPath(options.output);
  const read = async (path: string) => {
    const file = NodePath.join(previous, path);
    if ((await NodeFSP.realpath(file)) !== file) {
      throw new Error("The previous prebuilt output must not contain symlinks.");
    }
    return NodeFSP.readFile(file);
  };
  const index: { version: number; url: string; updates: Release[] } = JSON.parse(
    (await read("static/index.json")).toString(),
  );
  if (index.version !== 1 || index.url !== url.href || !Array.isArray(index.updates)) {
    throw new Error("The previous prebuilt directory is not the current feed.");
  }
  const matching = index.updates.filter(
    (update) =>
      update.channel === channel &&
      update.runtimeVersion === runtimeVersion &&
      update.platform === platform,
  );
  const [prior] = matching;
  if (matching.length !== 1 || !prior)
    throw new Error("The feed has no unique update for that channel, platform and runtime.");
  if (!(Date.parse(createdAt) > Date.parse(prior.createdAt))) {
    throw new Error("Rollback time must be later than the previously published update.");
  }

  const relativeManifest = `${channel}/${runtimeVersion}/${platform}/manifest`;
  const manifest = `static/${relativeManifest}`;
  const { routes } = JSON.parse((await read("config.json")).toString()) as {
    routes: {
      src: string;
      dest?: string;
      headers?: Record<string, string>;
      has?: { type: string; key: string; value: string }[];
    }[];
  };
  const selection = {
    "expo-protocol-version": "^1$",
    "expo-channel-name": `^${channel}$`,
    "expo-runtime-version": `^${runtimeVersion}$`,
    "expo-platform": `^${platform}$`,
  };
  const route = routes.find(
    (route) =>
      route.src === "^/manifest$" &&
      route.dest === `/${relativeManifest}` &&
      route.has?.length === Object.keys(selection).length &&
      Object.entries(selection).every(([key, value]) =>
        route.has?.some(
          (filter) => filter.type === "header" && filter.key === key && filter.value === value,
        ),
      ),
  );
  const boundary = /^multipart\/mixed; boundary=([\w-]+)$/.exec(
    route?.headers?.["content-type"] ?? "",
  )?.[1];
  if (!boundary || manifestHash(await read(manifest)) !== prior.manifestHash) {
    throw new Error("The previous prebuilt manifest does not match its routes or index.");
  }

  const payload = Buffer.from(
    JSON.stringify({ type: rollbackType, parameters: { commitTime: createdAt } }),
  );
  const signature = options.sign(payload).toString("base64");
  const bytes = Buffer.concat([
    Buffer.from(
      [
        `--${boundary}`,
        'content-disposition: form-data; name="directive"',
        "content-type: application/json",
        `expo-signature: sig="${signature}", keyid="main", alg="rsa-v1_5-sha256"`,
        "",
        "",
      ].join("\r\n"),
    ),
    payload,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const update = {
    channel,
    runtimeVersion,
    platform,
    commit,
    createdAt,
    id: NodeCrypto.randomUUID(),
    directive: rollbackType,
    manifestHash: manifestHash(bytes),
  };
  await NodeFSP.mkdir(NodePath.dirname(destination), { recursive: true });
  await NodeFSP.cp(previous, destination, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: async (source) => {
      const stat = await NodeFSP.lstat(source);
      if (stat.isDirectory() || stat.isFile()) return true;
      throw new Error("The previous prebuilt output must contain only files and directories.");
    },
  });
  await NodeFSP.writeFile(NodePath.join(destination, manifest), bytes);
  index.updates[index.updates.indexOf(prior)] = update;
  await NodeFSP.writeFile(
    NodePath.join(destination, "static/index.json"),
    `${JSON.stringify(index, null, 2)}\n`,
  );
  return update;
}

if (import.meta.main) {
  const [output, previous, commit, platform, runtimeVersion] = process.argv.slice(2);
  const {
    AVALON_UPDATES_URL: url,
    AVALON_UPDATES_CHANNEL: channel,
    AVALON_UPDATES_CODE_SIGNING_CERT: certPath,
    AVALON_UPDATES_PRIVATE_KEY: keyPath,
  } = process.env;
  if (
    !output ||
    !previous ||
    !commit ||
    !platform ||
    !runtimeVersion ||
    !url ||
    !channel ||
    !certPath ||
    !keyPath
  ) {
    throw new Error("Call the feed rollback builder from publish.sh.");
  }

  const key = NodeCrypto.createPrivateKey(await NodeFSP.readFile(keyPath));
  const cert = new NodeCrypto.X509Certificate(await NodeFSP.readFile(certPath));
  const now = new Date();
  if (key.asymmetricKeyType !== "rsa" || !cert.checkPrivateKey(key)) {
    throw new Error("The RSA private key does not match the update certificate.");
  }
  if (now < new Date(cert.validFrom) || now > new Date(cert.validTo)) {
    throw new Error("The update certificate is not valid at the time of publication.");
  }
  await writeRollbackFeed({
    output,
    previous,
    commit,
    platform,
    runtimeVersion,
    url,
    channel,
    createdAt: now.toISOString(),
    sign: (payload) => NodeCrypto.sign("RSA-SHA256", payload, key),
  });
}
