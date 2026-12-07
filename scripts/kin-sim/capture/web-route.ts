import { KinChat, KinChatListEvent, KIN_TEAM_ROOM_TEAM_ID } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { ORG, readSeed } from "../../kin-verify/instance.ts";
import type { Host } from "./host.ts";
import type { Role } from "../types.ts";

const decodeChat = Schema.decodeUnknownSync(KinChat);
const decodeList = Schema.decodeUnknownSync(Schema.Array(KinChatListEvent));

export function substituteRoute(route: string, values: Readonly<Record<string, string>>) {
  if (route.startsWith("//")) throw new Error(`Expected an isolated Kin route: ${route}`);
  return route.replace(
    /\$([A-Za-z][A-Za-z0-9]*)|\{([A-Za-z][A-Za-z0-9]*)\}/g,
    (_, a: string, b: string) => {
      const name = a ?? b;
      if (!Object.hasOwn(values, name) || !values[name])
        throw new Error(`Unknown route value ${name}`);
      return encodeURIComponent(values[name]);
    },
  );
}

export function webBaseRoute(route: string, hasSetup: boolean) {
  // /kin is the Chats inbox; the environment/org prefix has no index route.
  if (
    hasSetup &&
    /^\/kin\/(?:\$environmentId|\{environmentId\})\/(?:kin-default|\$orgId|\{orgId\})\/(?:\$chatId|\{chatId\})(?:[?#].*)?$/.test(
      route,
    )
  )
    return { route: "/kin", kind: "chats-inbox" } as const;
  return { route, kind: "scenario-route" } as const;
}

export async function webUrl(
  host: Host,
  role: Role,
  route: string,
  values: Readonly<Record<string, string>>,
) {
  const seed = readSeed(host.instance);
  if (seed === undefined) throw new Error("Missing browser route seed");
  const { environmentId, agents, people } = seed;
  if (route.startsWith("chat:")) {
    const alias = route.slice(5);
    if (alias === "team") {
      const [event] = decodeList(
        await host.sim.rpc(role, "kin.chats.subscribe", { resumeFrom: null }),
      );
      if (event?._tag !== "snapshot") throw new Error("Missing seeded inbox snapshot");
      const room = event.chats.find((row) => row.teamId === KIN_TEAM_ROOM_TEAM_ID);
      if (!room) throw new Error("No seeded Team room");
      route = room.chatId;
    } else if (alias.startsWith("person/")) {
      const peer = people[alias.slice(7)];
      if (!peer) throw new Error("No seeded peer for route");
      route = decodeChat(
        await host.sim.rpc(role, "kin.chats.withPerson", { personId: peer.personId }),
      ).chatId;
    } else {
      const agent = agents[alias];
      if (!agent) throw new Error("No seeded agent for route");
      route =
        role === "owner"
          ? agent.ownerChatId
          : decodeChat(
              await host.sim.rpc(role, "kin.chats.createDirect", { agentId: agent.agentId }),
            ).chatId;
    }
  }
  const web = host.sim.web;
  const path = substituteRoute(route, {
    environmentId,
    orgId: ORG,
    chiefChat: agents.chief?.ownerChatId ?? "",
    financeChat: agents.finance?.ownerChatId ?? "",
    financeAgentId: agents.finance?.agentId ?? "",
    chiefAgentId: agents.chief?.agentId ?? "",
    ...values,
  });
  const url = new URL(path === "home" ? "/kin" : path, `${web}/kin/${environmentId}/${ORG}/`);
  if (url.origin !== new URL(web).origin) throw new Error("Expected the isolated web origin");
  return url;
}
