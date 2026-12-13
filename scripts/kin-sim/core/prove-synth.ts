// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- drives the isolated real web client.
import * as NodeAssert from "node:assert/strict";
import * as NodePath from "node:path";
import * as NodeFSP from "node:fs/promises";
import { rpcAs } from "../../kin-verify/actors.ts";
import { ORG, type Instance } from "../../kin-verify/instance.ts";
import { routeUrl, snapshot } from "../../kin-verify/web.ts";
import { addresses, controlRequest } from "./instance.ts";
import { proofSession } from "./prove-web.ts";

export async function proveSynth(instance: Instance, out: string) {
  const { control } = addresses(instance);
  const session = await proofSession(instance);
  const { page } = session;
  await NodeFSP.mkdir(out, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  try {
    for (const [profile, expected] of [
      ["empty", 0],
      ["huge", 2000],
      ["long-text", 3],
    ] as const) {
      await controlRequest(control, "rules", "PUT", [
        {
          id: "synth-proof",
          match: { method: "kin.work.list", person: "owner" },
          action: { kind: "synth", profile },
        },
      ]);
      const connection = await rpcAs(instance, "owner");
      let reply: { records: ReadonlyArray<unknown>; rows?: ReadonlyArray<{ title: string }> };
      try {
        reply = (await connection.call("kin.work.list", {
          orgId: ORG,
          acceptCompactRows: true,
        })) as typeof reply;
      } finally {
        connection.close();
      }
      NodeAssert.equal(reply.rows?.length ?? reply.records.length, expected);
      await page.goto(routeUrl(session, "tasks"), { waitUntil: "domcontentloaded" });
      const team = page
        .getByRole("group", { name: "Whose list" })
        .getByRole("button", { name: /^Team/ });
      const mine = page
        .getByRole("group", { name: "Whose list" })
        .getByRole("button", { name: /^Mine/ });
      await (profile === "empty" ? mine : team).click();
      if (profile === "empty") {
        await page
          .getByText(/No tasks|Nothing here/i)
          .first()
          .waitFor();
        NodeAssert.equal(
          await page.getByText("Design the booking flow screens", { exact: true }).count(),
          0,
        );
      } else {
        const title = reply.rows![0]!.title;
        try {
          await page.getByText(title, { exact: true }).first().waitFor({ timeout: 7_500 });
        } catch (cause) {
          throw new Error((await snapshot(session, false)).slice(0, 4500), { cause });
        }
        if (profile === "long-text") NodeAssert.ok(title.length >= 80);
      }
      const lines = await snapshot(session, false);
      const matching = lines
        .split("\n")
        .find((line) =>
          profile === "empty"
            ? /No tasks|Nothing here/i.test(line)
            : line.includes(reply.rows![0]!.title),
        );
      NodeAssert.ok(matching);
      const file = NodePath.join(out, `synth-${profile}.png`);
      await page.screenshot({ path: file, animations: "disabled" });
      console.log(`${profile}: ${expected} wire rows; ${matching.trim()}; ${file}`);
    }
  } finally {
    await controlRequest(control, "rules", "PUT", []);
    await page.context().browser()?.close();
  }
}
