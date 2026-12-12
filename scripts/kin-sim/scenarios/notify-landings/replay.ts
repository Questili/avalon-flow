// oxlint-disable effecttsgo/node-builtin-import -- local simulator evidence and its owned fixture.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { acceptInvite, personIdOf, rpcAs } from "../../../kin-verify/actors.ts";
import { instanceOf, isAlive, logPath, ORG, readState } from "../../../kin-verify/instance.ts";
import { hostAudit } from "../../capture/host-audit.ts";
import { ensureOutsideProtected } from "../../capture/manifest.ts";
import { device } from "../../kit/phone/device.ts";

const instance = instanceOf("notif");
const [mode, argument, keyArgument] = process.argv.slice(2);
const print = (line: string) => process.stdout.write(`${line}\n`);

async function main() {
  if (mode === "capture") {
    if (!argument || !process.env.KIN_SIM_AGENT_DEVICE) {
      throw new Error("Give an external PNG path and set KIN_SIM_AGENT_DEVICE from device_open");
    }
    const out = await ensureOutsideProtected(argument);
    await using temp = await NodeFSP.mkdtempDisposable(
      NodePath.join(NodePath.dirname(out), ".audit-"),
    );
    const raw = NodePath.join(temp.path, "screen.png");
    const audit = await hostAudit();
    const run = device(process.env.KIN_SIM_AGENT_DEVICE);
    run(["screenshot", raw]);
    const png = await NodeFSP.readFile(raw);
    await audit(png);
    await NodeFSP.writeFile(out, png, { flag: "wx" });
    print(`Host-name audit passed: ${out}`);
  } else {
    const state = readState(instance);
    if (
      !state ||
      !isAlive(state.pid) ||
      state.serverPort === undefined ||
      state.serverPort === 3773 ||
      state.origin !== `http://127.0.0.1:${state.serverPort}`
    ) {
      throw new Error("Start the isolated notif simulator first");
    }
    const captureFile = NodePath.join(instance.userdata, "kin-push-capture.jsonl");
    if (
      !(await NodeFSP.readFile(logPath(instance), "utf8")).includes(
        `Kin pushes go to ${captureFile}, not APNs or FCM`,
      )
    ) {
      throw new Error("Refusing an instance without its local push capture transport");
    }
    if (mode === "payloads") {
      const lines = (await NodeFSP.readFile(captureFile, "utf8")).trim().split("\n");
      for (const line of lines) {
        const row = JSON.parse(line);
        const alert = row.payload?.aps?.alert;
        if (alert && (!argument || alert.body.includes(argument))) {
          print(
            JSON.stringify({
              at: row.at,
              alert,
              category: row.payload.aps.category,
              data: row.payload.body,
            }),
          );
        }
      }
    } else if (mode === "device" || mode === "task-event") {
      const teammate = await rpcAs(instance, "zoya");
      const owner = await rpcAs(instance, "owner");
      const zoya = { _tag: "person", personId: personIdOf(instance, "zoya") };
      try {
        await teammate.call("kin.push.registerDevice", {
          orgId: ORG,
          token: "2c".repeat(32),
          platform: "ios",
          apsEnvironment: "development",
          deviceLabel: "Paper studio teammate fixture",
          withdraws: true,
        });
        if (mode === "task-event") {
          if (argument === "project-member" || argument === "project-lead") {
            const result = await owner.call("kin.work.createProject", {
              orgId: ORG,
              name: `Invented letterpress ${argument}`,
              clientRequestId: NodeCrypto.randomUUID(),
              ...(argument === "project-lead" ? { owner: zoya } : { members: [zoya] }),
            });
            print(JSON.stringify(result));
          } else if (argument === "take" || argument === "nudge") {
            if (!keyArgument)
              throw new Error(`Give an existing teammate-held fixture task key to ${argument}`);
            await owner.call(argument === "take" ? "kin.work.assign" : "kin.work.nudge", {
              orgId: ORG,
              key: keyArgument,
              ...(argument === "take" ? { to: null } : {}),
            });
            print(JSON.stringify({ key: keyArgument }));
          } else if (argument === "give" || argument === "hand-back") {
            const { key } = (await owner.call("kin.work.create", {
              orgId: ORG,
              title: `Invented paper dispatch ${argument}`,
              clientRequestId: NodeCrypto.randomUUID(),
              ...(argument === "give" ? { owner: zoya } : {}),
            })) as { key: string };
            if (argument === "hand-back") {
              await owner.call("kin.work.assign", { orgId: ORG, key, to: zoya });
              await teammate.call("kin.work.handBack", {
                orgId: ORG,
                key,
                note: "Invented paper sample is finished.",
              });
            }
            print(JSON.stringify({ key }));
          } else {
            throw new Error("Use give, take, hand-back, nudge, project-member, or project-lead");
          }
        } else {
          const { secret } = (await teammate.call("kin.people.linkDevice", {
            orgId: ORG,
          })) as { secret: string };
          await acceptInvite(instance, secret, "Invented audit tablet");
        }
      } finally {
        owner.close();
        teammate.close();
      }
    } else if (mode === "message") {
      const teammate = await rpcAs(instance, "zoya");
      try {
        const { chatId } = (await teammate.call("kin.chats.withPerson", {
          orgId: ORG,
          personId: personIdOf(instance, "owner"),
        })) as { chatId: string };
        const body = argument ?? "The invented violet proofs are ready at the north desk.";
        const message = await teammate.call("kin.messages.send", {
          chatId,
          body,
          clientMessageId: NodeCrypto.randomUUID(),
        });
        print(JSON.stringify({ chatId, message }, null, 2));
      } finally {
        teammate.close();
      }
    } else if (mode === "comments" || mode === "single-comment") {
      const count = mode === "comments" ? 6 : 1;
      const owner = await rpcAs(instance, "owner");
      const teammate = await rpcAs(instance, "zoya");
      try {
        await owner.call("kin.push.registerDevice", {
          orgId: ORG,
          token: "1b".repeat(32),
          platform: "ios",
          apsEnvironment: "development",
          deviceLabel: "Paper studio notification fixture",
          withdraws: true,
        });
        const fixtures = [];
        for (let number = 1; number <= count; number++) {
          const title = `Sort invented paper proofs ${number} of ${count}`;
          const { key } = (await owner.call("kin.work.create", {
            orgId: ORG,
            title,
            clientRequestId: NodeCrypto.randomUUID(),
            alsoOn: [{ _tag: "person", personId: personIdOf(instance, "zoya") }],
          })) as { key: string };
          const body = `Invented comment ${number} of ${count}: the sample paper is ready.`;
          fixtures.push({ key, title, body });
        }
        for (const { key, body } of fixtures) {
          await teammate.call("kin.work.comment", {
            orgId: ORG,
            key,
            body,
            clientRequestId: NodeCrypto.randomUUID(),
          });
        }
        print(JSON.stringify(fixtures, null, 2));
      } finally {
        teammate.close();
        owner.close();
      }
    } else {
      throw new Error(
        "Use comments, single-comment, device, task-event <event>, message [body], payloads [body fragment], or capture <PNG path>",
      );
    }
  }
}

if (import.meta.main) await main();
