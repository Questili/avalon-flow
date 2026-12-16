// Loaded with `--import` into every process a look book instance starts; only the server freezes.
import { isVerifyServerEntry } from "../kin-verify/instance.ts";
import { freezeFromEnv, install } from "./freeze.ts";

const freeze = freezeFromEnv();
if (freeze !== undefined && isVerifyServerEntry(process.argv[1]))
  install(freeze, "/apps/server/src");
