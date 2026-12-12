// oxlint-disable effecttsgo/node-builtin-import -- kernel scope names must be unique across capture lanes.
import * as NodeModule from "node:module";
import type * as NodeCrypto from "node:crypto";
import { freezeFromEnv, install } from "../../kin-lookbook/freeze.ts";

const freeze = freezeFromEnv();
if (freeze && /apps[\\/]server[\\/]src[\\/]bin\.ts$/.test(process.argv[1] ?? "")) {
  const crypto = NodeModule.createRequire(import.meta.url)("node:crypto") as {
    randomUUID: typeof NodeCrypto.randomUUID;
  };
  const systemUuid = crypto.randomUUID;
  install(freeze, "/apps/server/src");
  const fixtureUuid = crypto.randomUUID;
  crypto.randomUUID = (options) =>
    new Error().stack?.includes("/process/agentScope.ts:")
      ? systemUuid(options)
      : fixtureUuid(options);
  NodeModule.syncBuiltinESMExports();
}
if (
  freeze &&
  /scripts[\\/](kin-verify|kin-sim)\.ts$/.test(process.argv[1] ?? "") &&
  process.argv.includes("up")
) {
  // Lookbook keys its byte stream by the first command word, not the instance's random name.
  const argv = process.argv;
  try {
    process.argv = [argv[0]!, argv[1]!, "up"];
    install(freeze, "/scripts/kin-verify");
  } finally {
    process.argv = argv;
  }
}

export const capturePreload = import.meta.url;
