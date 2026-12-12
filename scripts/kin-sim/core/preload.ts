// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- preloaded only by the simulator's isolated dev host.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { database } from "../../kin-verify/actors.ts";
import {
  ROOT,
  instanceOf,
  readJson,
  readSeed,
  readState,
  writeJson,
} from "../../kin-verify/instance.ts";
import { installHttpFaults } from "./http.ts";
import { controlPort, startControl } from "./control.ts";
import { interpose, type WebSocketFactory } from "./protocol.ts";
import { Simulator } from "./state.ts";

const name = process.env.KIN_SIM_INSTANCE;
const entry = process.argv[1];
if (
  name !== undefined &&
  entry !== undefined &&
  NodePath.resolve(entry) ===
    NodePath.join(process.env.KIN_SIM_APP_ROOT ?? ROOT, "apps/server/src/bin.ts") &&
  process.env.T3CODE_DEV_INSTANCE === `kin-verify-${name}`
) {
  const instance = instanceOf(name, process.env.KIN_SIM_CHECKOUT_ROOT);
  if (process.env.T3CODE_HOME !== instance.home || process.env.KIN_VERIFY_DIR !== instance.meta) {
    throw new Error("Simulator needs an isolated kin-verify home");
  }
  const sim = new Simulator(name);
  const path = NodePath.join(instance.meta, "sim-control.json");
  const fileKey = NodeCrypto.randomBytes(32).toString("hex");
  let tapeDir: string | undefined;
  const server = await startControl(
    sim,
    readJson<{ port: number }>(path)?.port,
    () => {
      tapeDir ??= NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), `kin-sim-${name}-tapes-`));
      return {
        path: NodePath.join(tapeDir, `${new Date().toISOString().replaceAll(":", "-")}.ndjson`),
        seed: readSeed(instance)?.name ?? "unknown",
        commit: readState(instance)?.commit ?? "unknown",
      };
    },
    instance,
    fileKey,
  );
  writeJson(path, {
    port: controlPort(server),
    pid: process.pid,
    fileKey,
    environmentLabel: process.env.T3CODE_ENVIRONMENT_LABEL?.trim(),
  });
  server.unref();

  const seam = new URL("apps/server/src/kin/simProtocol.ts", new URL("../../../", import.meta.url));
  const { installKinSimProtocol } = (await import(seam.href)) as {
    installKinSimProtocol: (
      install: (original: WebSocketFactory, id: string) => WebSocketFactory,
    ) => void;
  };
  installHttpFaults(sim, Number(process.env.T3CODE_PORT));
  installKinSimProtocol((factory, sessionId) => {
    let people: ReadonlyArray<string> = [];
    let surface: string | undefined;
    try {
      using db = database(instance);
      const row = db
        .prepare("SELECT person_id, surface FROM kin_client_builds WHERE session_id = ?")
        .get(sessionId);
      const person = row?.person_id;
      if (row?.surface === "mobile") surface = "phone";
      else if (row?.surface === "web" || row?.surface === "desktop") surface = row.surface;
      if (typeof person === "string") {
        const known = Object.entries(readSeed(instance)?.people ?? {}).find(
          ([, entry]) => entry.personId === person,
        );
        people = known === undefined ? [person] : [person, known[1].displayName, known[0]];
      }
    } catch {
      // The first socket can arrive before the seed has written its identity records.
    }
    return interpose(factory, sim, people, undefined, surface);
  });
}
