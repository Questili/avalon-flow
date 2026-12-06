import "../../kin-lookbook/preload.ts";
import { freezeFromEnv, install } from "../../kin-lookbook/freeze.ts";

const freeze = freezeFromEnv();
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
