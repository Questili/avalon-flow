// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - manual real-client simulator proof.
import * as NodeAssert from "node:assert/strict";
import { type Instance, instanceOf, mintPairing, readState } from "../../kin-verify/instance.ts";
import { deviceInvite } from "../../kin-verify/actors.ts";
import { openWeb, routeUrl, snapshot } from "../../kin-verify/web.ts";
import type { SimRule } from "../types.ts";
import { addresses, controlRequest } from "./instance.ts";

export const proofSession = (instance: Instance) =>
  openWeb(instance, "owner", {
    pairingUrl: () =>
      `${readState(instance)!.web}/pair#token=${mintPairing(instance, "kin-sim web proof").token}`,
    inviteSecret: () => deviceInvite(instance, "owner"),
  });

export async function proveWeb(instance: Instance) {
  const { control } = addresses(instance);
  const session = await proofSession(instance);
  const { page } = session;
  const rule = (action: SimRule["action"]) =>
    controlRequest(control, "rules", "PUT", [
      { id: "web-proof", match: { method: "kin.work.list", person: "owner" }, action },
    ]);
  const loaded = page.getByRole("button", { name: /^Design the booking flow screens\./ });
  const loading = page.getByRole("status", { name: "Loading tasks" });
  const retry = page.getByRole("button", { name: "Try again", exact: true }).first();
  const tasks = () => page.goto(routeUrl(session, "tasks"), { waitUntil: "domcontentloaded" });
  try {
    await rule({ kind: "delay", ms: 4_000 });
    const started = performance.now();
    await tasks();
    await loading.waitFor({ timeout: 12_000 });
    NodeAssert.equal(await loaded.count(), 0);
    await loaded.waitFor({ timeout: 12_000 });
    const elapsed = Math.round(performance.now() - started);
    NodeAssert.ok(elapsed >= 3_900, `tasks loaded before delay elapsed: ${elapsed}ms`);
    console.log(`delay: Loading tasks → seeded task after ${elapsed}ms`);

    await rule({
      kind: "fail",
      error: {
        _tag: "KinChatError",
        reason: "unavailable",
        message: "Avalon Flow is unavailable.",
      },
    });
    await tasks();
    await retry.waitFor({ timeout: 12_000 });
    NodeAssert.equal(await loaded.count(), 0);
    const failed = await snapshot(session, false);
    NodeAssert.match(failed, /load tasks|connect|wrong/i);
    console.log(
      "fail:",
      failed
        .split("\n")
        .filter((line) => /alert|Try again|load tasks/.test(line))
        .join("\n"),
    );

    await rule({ kind: "defect", message: "simulated task defect" });
    await tasks();
    await retry.waitFor({ timeout: 12_000 });
    NodeAssert.equal(await loaded.count(), 0);
    console.log("defect: client error and Try again, no seeded task");

    await rule({ kind: "hang" });
    await tasks();
    await loading.waitFor({ timeout: 12_000 });
    NodeAssert.equal(await loaded.count(), 0);
    NodeAssert.equal(await retry.count(), 0);
    console.log("hang: Loading tasks, neither rows nor Try again");
  } finally {
    await controlRequest(control, "rules", "PUT", []);
    await page.context().browser()?.close();
  }
}

if (import.meta.main) {
  const [flag, name] = process.argv.slice(2);
  if (flag !== "--instance" || name === undefined) {
    throw new Error("Usage: node scripts/kin-sim/core/prove-web.ts --instance <simulator>");
  }
  await proveWeb(instanceOf(name));
}
