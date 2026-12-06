import "../../kin-lookbook/preload.ts";
import { freezeFromEnv, install } from "../../kin-lookbook/freeze.ts";

const freeze = freezeFromEnv();
if (
  freeze &&
  /scripts[\\/](kin-verify|kin-sim)\.ts$/.test(process.argv[1] ?? "") &&
  process.argv.includes("up")
) {
  install(freeze, "/scripts/kin-verify");
}

export const capturePreload = import.meta.url;
