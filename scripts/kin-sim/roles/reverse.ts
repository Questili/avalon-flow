import { KinProjectPage, KinRecord } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { RpcFailure } from "../../kin-verify/rpc.ts";
import type { Role, SimScenario } from "../types.ts";
import { assertPersona, privateMessage, roleMessage } from "./seed.ts";

export const projectTitle = "Lumen Grove patient booking app";
const decodeProject = Schema.decodeUnknownSync(KinProjectPage);
const decodeRecord = Schema.decodeUnknownSync(KinRecord);

export async function expectRefusal(
  operation: Promise<unknown>,
  discriminator: "reason" | "_tag",
  expected: string,
) {
  try {
    await operation;
  } catch (failure) {
    if (
      failure instanceof RpcFailure &&
      typeof failure.error === "object" &&
      failure.error !== null &&
      discriminator in failure.error &&
      (failure.error as Readonly<Record<string, unknown>>)[discriminator] === expected
    )
      return;
    throw failure;
  }
  throw new Error(`Expected a real ${expected} refusal, got a successful RPC`);
}

export function reverseScenarios(): ReadonlyArray<SimScenario> {
  const project = (role: "lead" | "teammate"): SimScenario => {
    const edit = role === "lead";
    return {
      id: `roles.project-edit.as-${role}`,
      as: role,
      title: edit
        ? "The project lead has Edit on their own project"
        : "The project teammate reads the project but cannot edit",
      covers: edit ? ["web.project-page.role-canedit"] : [],
      open: { web: "clients?project=P-1" },
      settle: "idle",
      setup: async (sim) => {
        await assertPersona(sim, role);
        const page = decodeProject(await sim.rpc(role, "kin.work.project", { key: "P-1" }));
        if (page.project.key !== "P-1" || Boolean(page.can?.edit) !== edit)
          throw new Error("The live project capability doesn't match the fixture persona");
      },
      webProof: {
        exactPath: true,
        witness: [
          { target: `role:heading:${projectTitle}` },
          { target: "role:button:Edit", hidden: !edit },
        ],
      },
    };
  };
  const privateChat = (role: Role): SimScenario => {
    const allowed = role === "teammate";
    return {
      id: `roles.private-message.as-${role}`,
      as: role,
      title: allowed
        ? "A teammate receives a real private message"
        : `A ${role} cannot read a private message between two other teammates`,
      covers: allowed
        ? ["web.kin-chat.kind.direct-person", "web.kin-chat.message.person-text"]
        : ["web.kin-chat.screen.gone:not-found"],
      open: { web: "/kin/$environmentId/$orgId/$roleChat" },
      settle: "idle",
      setup: async (sim) => {
        await assertPersona(sim, role);
        const chatId = await privateMessage(sim);
        const history = sim.rpc(role, "kin.chat.history", { chatId, beforeSeq: 100000, limit: 10 });
        if (allowed) {
          if (!JSON.stringify(await history).includes(roleMessage))
            throw new Error("The seeded recipient cannot read the message");
        } else await expectRefusal(history, "reason", "not_found");
        return { routeValues: { roleChat: chatId } };
      },
      webProof: {
        exactPath: true,
        witness: allowed
          ? [{ target: `text:${roleMessage}` }, { target: "text:Only you two can read this." }]
          : [
              { target: "text:This chat isn't available" },
              { target: `text:${roleMessage}`, hidden: true },
            ],
      },
    };
  };
  return [
    project("lead"),
    project("teammate"),
    {
      id: "roles.task-holder.as-teammate",
      as: "teammate",
      title: "A teammate sees the real task they hold",
      covers: [],
      open: { web: "tasks?task=W-1" },
      settle: "idle",
      setup: async (sim) => {
        const { actor } = await assertPersona(sim, "teammate");
        const work = decodeRecord(await sim.rpc("teammate", "kin.work.get", { key: "W-1" }));
        if (
          work.key !== "W-1" ||
          work.owner?._tag !== "person" ||
          work.owner.personId !== actor.personId
        )
          throw new Error("The seeded teammate doesn't hold W-1");
      },
      webProof: {
        exactPath: true,
        witness: [{ target: "role:heading:Design the booking flow screens" }],
      },
    },
    ...(["co-owner", "lead", "teammate"] as const).map(privateChat),
    {
      id: "roles.money-refused.as-teammate",
      as: "teammate",
      title: "Money refuses a teammate without the Money place",
      covers: ["web.money.notice-kin-money-onlyowner"],
      open: { web: "money" },
      settle: "idle",
      setup: async (sim) => {
        await assertPersona(sim, "teammate");
        await expectRefusal(
          sim.rpc("teammate", "kin.money.subscribe"),
          "_tag",
          "EnvironmentAuthorizationError",
        );
      },
      webProof: {
        exactPath: true,
        witness: [
          { target: "text:Money isn't open to you" },
          { target: "role:button:Try again", hidden: true },
        ],
      },
    },
  ];
}

// The native place reads the viewer's work stream, not the web Money summary component.
export const nativeRoleScenarios = (): readonly SimScenario[] => [
  {
    id: "roles.money-refused.as-teammate.phone",
    as: "teammate",
    title: "The phone explains that Money is not shared",
    covers: ["phone.place.money.refused"],
    open: { phone: "kin/{environmentId}/{orgId}/money" },
    settle: { text: "Only the owner can open this" },
    setup: async (sim) => {
      await assertPersona(sim, "teammate");
      await expectRefusal(sim.rpc("teammate", "kin.work.money"), "reason", "not_allowed");
    },
  },
];
