// @effect-diagnostics nodeBuiltinImport:off globalConsole:off -- local simulator CLI.
import * as NodeUtil from "node:util";
import { readHost } from "../capture/host.ts";
import type { Role } from "../types.ts";
import { connectPhone, disconnectPhone, phoneSession, selectFixtureHost } from "./connection.ts";

const roles: ReadonlyArray<Role> = ["owner", "co-owner", "lead", "teammate"];

export async function runPhoneCli(args: readonly string[]) {
  const { positionals, values } = NodeUtil.parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      instance: { type: "string" },
      as: { type: "string", default: "owner" },
      cold: { type: "boolean" },
    },
  });
  const role = roles.find((candidate) => candidate === values.as);
  if (
    !values.instance ||
    !role ||
    positionals.length !== 1 ||
    !["connect", "disconnect"].includes(positionals[0] ?? "")
  ) {
    throw new Error(
      "Usage: node scripts/kin-sim/phone/run.ts --instance <name> connect [--as owner|co-owner|lead|teammate] [--cold] | disconnect",
    );
  }
  const host = await readHost(values.instance, process.env, true);
  const session = phoneSession();
  if (positionals[0] === "disconnect") {
    await disconnectPhone(host, session);
    console.log(`Disconnected ${values.instance} from the phone.`);
    return;
  }
  if (values.cold) await session.launch();
  const connection = await connectPhone(host, session, role);
  await selectFixtureHost(host, session);
  console.log(`Connected to ${values.instance} as ${role} (phone socket ${connection.conn}).`);
}

if (import.meta.main) await runPhoneCli(process.argv.slice(2));
