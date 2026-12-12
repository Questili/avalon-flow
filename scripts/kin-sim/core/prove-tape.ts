// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date -- real web tape proof.
import * as NodeAssert from "node:assert/strict";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { agentOf, directChat, rpcAs, runTurn } from "../../kin-verify/actors.ts";
import { ORG, type Instance } from "../../kin-verify/instance.ts";
import { routeUrl, snapshot } from "../../kin-verify/web.ts";
import { addresses, controlRequest } from "./instance.ts";
import { proofSession } from "./prove-web.ts";

export async function proveTape(instance: Instance) {
  const { control } = addresses(instance);
  const session = await proofSession(instance);
  const { page } = session;
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "kin-sim-tape-proof-"));
  const path = NodePath.join(dir, "chat.ndjson");
  const owner = await rpcAs(instance, "owner");
  const chat = await directChat(owner, agentOf(instance, "chief").agentId).finally(() =>
    owner.close(),
  );
  const reply = `Tape proof ${Date.now()}: the invented studio's paper catalogue is ready.`;
  const story = page.getByText(reply, { exact: true }).first();
  const openChat = () => page.goto(routeUrl(session, chat), { waitUntil: "domcontentloaded" });
  let wireReply = false;
  try {
    await controlRequest(control, "tape/record", "POST", { action: "start", path });
    await openChat();
    await page
      .getByRole("heading", { name: "Chief of staff", exact: true })
      .first()
      .waitFor({ timeout: 20_000 });
    await runTurn(instance, {
      agent: "chief",
      person: "owner",
      calls: [],
      reply,
      say: "How is the paper catalogue?",
    });
    await story.waitFor({ timeout: 20_000 });
    const live = await snapshot(session, false);
    const line = live.split("\n").find((one) => one.includes(reply));
    NodeAssert.ok(line, "The live browser snapshot must include the scripted reply");
    await controlRequest(control, "tape/record", "POST", { action: "stop" });
    await controlRequest(control, "tape/load", "POST", { path });
    await controlRequest(control, "rules", "PUT", [
      { id: "tape-only", match: { method: "*" }, action: { kind: "tape" } },
    ]);
    await controlRequest(control, "clock", "POST", { scale: 10 });
    page.on("websocket", (socket) => {
      socket.on("framereceived", ({ payload }) => {
        if (String(payload).includes(reply)) wireReply = true;
      });
    });
    await openChat();
    await story.waitFor({ timeout: 30_000 });
    const recorded = await snapshot(session, false);
    NodeAssert.ok(
      recorded.split("\n").includes(line),
      "Tape changed the scripted reply's rendered accessibility line",
    );
    NodeAssert.equal(
      wireReply,
      true,
      "The reloaded client must receive the reply over the taped WebSocket",
    );
    const uncaptured = await rpcAs(instance, "zoya");
    try {
      await NodeAssert.rejects(
        uncaptured.call("kin.access.me", { orgId: ORG }),
        /No taped request matches kin.access.me/,
      );
    } finally {
      uncaptured.close();
    }
    console.log(
      `recorded ${NodeFS.readFileSync(path, "utf8").trimEnd().split("\n").length - 1} entries at ${path}`,
    );
    console.log(`live and tape: ${line.trim()}`);
    console.log(
      "reloaded client received the reply over /ws; uncaptured person/RPC faulted, no live fallback",
    );
  } finally {
    await controlRequest(control, "tape/record", "POST", { action: "stop" });
    await controlRequest(control, "rules", "PUT", []);
    await controlRequest(control, "clock", "POST", { scale: 1 });
    await controlRequest(control, "tape/unload", "POST");
    await page.context().browser()?.close();
  }
}
