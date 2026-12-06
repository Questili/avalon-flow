// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- installed only on an owned verify-kin server.
import * as NodePath from "node:path";
import { instanceOf, ROOT } from "../../kin-verify/instance.ts";
import { clockFile, readEpoch, scopedDate } from "./server-clock.ts";

const name = process.env.KIN_SIM_INSTANCE;
if (
  process.env.KIN_SIM_SCENARIO_TIME === "1" &&
  name &&
  process.argv[1] &&
  NodePath.resolve(process.argv[1]) === NodePath.join(ROOT, "apps/server/src/bin.ts")
) {
  const instance = instanceOf(name);
  const cli =
    (process.argv[2] === "pair" || process.argv[2] === "kin") &&
    process.argv[process.argv.indexOf("--base-dir", 3) + 1] === instance.home;
  const server =
    process.env.T3CODE_DEV_INSTANCE === `kin-verify-${name}` &&
    process.env.T3CODE_HOME === instance.home &&
    process.env.KIN_VERIFY_DIR === instance.meta;
  if (!cli && !server) throw new Error("Scenario clock requires the named isolated simulator home");
  const file = clockFile(instance.meta);
  readEpoch(file);
  globalThis.Date = scopedDate(file);
}
