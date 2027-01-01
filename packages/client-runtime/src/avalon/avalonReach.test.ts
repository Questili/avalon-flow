import { AvalonAgentId, AvalonPersonId } from "@t3tools/contracts/avalonChat";
import { avalonWhenFormat } from "@t3tools/contracts/avalonWhen";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_REACH_COPY,
  avalonAgentReach,
  avalonPersonReach,
  avalonReachPairKey,
  avalonReachAgents,
  avalonReachProblem,
  avalonReachRows,
  avalonReachShared,
  avalonTeamAgentDetail,
  type AvalonReachInput,
} from "./avalonReach.ts";

const rhea = AvalonPersonId.make("rhea");
const meera = AvalonPersonId.make("meera");
const dev = AvalonPersonId.make("dev");
const zoya = AvalonPersonId.make("zoya");
const arjun = AvalonPersonId.make("arjun");
const finance = AvalonAgentId.make("finance");
const chief = AvalonAgentId.make("chief");
const person = (personId: AvalonPersonId) => ({ kind: "person", personId }) as const;
const agent = (agentId: AvalonAgentId) => ({ kind: "agent", agentId }) as const;

const ambermill = (limits: AvalonReachInput["reach"]["limits"]): AvalonReachInput => ({
  // Rhea owns the company and Meera is a co-owner: neither can be restricted.
  reach: { limits, restrictable: [dev, zoya, arjun] },
  people: [
    { personId: rhea, displayName: "Rhea Kapoor" },
    { personId: meera, displayName: "Meera Iyer" },
    { personId: dev, displayName: "Dev Malhotra" },
    { personId: zoya, displayName: "Zoya Sheikh" },
    { personId: arjun, displayName: "Arjun Rao" },
  ],
  agents: [
    { agentId: chief, name: "Chief of staff" },
    { agentId: finance, name: "Finance" },
  ],
});
const setAt = "2026-11-20T08:00:00.000Z";
// "20 Nov" in the reader's own locale and zone.
const day = avalonWhenFormat("date").format(Date.parse(setAt));

describe("who can message whom", () => {
  it("lists an agent's people, offers only those who can be restricted, and moves one to Restricted", () => {
    const open = avalonAgentReach(ambermill([]), finance);
    expect(open.canMessage.map((one) => one.name)).toEqual([
      "Arjun Rao",
      "Dev Malhotra",
      "Zoya Sheikh",
    ]);
    expect(open.restricted).toEqual([]);
    expect(AVALON_REACH_COPY.agentBody("Finance", open.restricted.length > 0)).toBe(
      "Everyone here can message Finance.",
    );

    const input = ambermill([{ one: agent(finance), other: person(dev), setBy: rhea, setAt }]);
    const shut = avalonAgentReach(input, finance);
    expect(shut.canMessage.map((one) => one.name)).toEqual(["Arjun Rao", "Zoya Sheikh"]);
    expect(shut.restricted).toEqual([{ personId: dev, name: "Dev Malhotra", party: person(dev) }]);
    // Another agent's restriction is not this one's.
    expect(avalonAgentReach(input, chief).restricted).toEqual([]);
    // Over a Restricted list, the opening line says so.
    expect(AVALON_REACH_COPY.agentBody("Finance", shut.restricted.length > 0)).toBe(
      "Everyone here can message Finance, except the people under Restricted.",
    );
    // So does the Team page's line for the team agent, only while a pair with it is restricted.
    expect(avalonTeamAgentDetail(input.reach, finance)).toBe(
      "Everyone on your team can chat with this agent, except the people restricted from it under Who can message. It sees only what each person may see.",
    );
    for (const teamAgent of [chief, null])
      expect(avalonTeamAgentDetail(input.reach, teamAgent)).toBe(
        "Everyone on your team can chat with this agent. It sees only what each person may see.",
      );
    expect(avalonTeamAgentDetail(null, finance)).toBe(
      "Everyone on your team can chat with this agent. It sees only what each person may see.",
    );
  });

  it("reads a person's agents and the people they can't message, and offers the rest", () => {
    const input = ambermill([
      { one: agent(chief), other: person(dev), setBy: rhea, setAt },
      { one: person(dev), other: person(zoya), setBy: meera, setAt },
    ]);
    const devs = avalonPersonReach(input, dev)!;
    expect(devs.agents.map(({ name, restricted }) => [name, restricted])).toEqual([
      ["Chief of staff", true],
      ["Finance", false],
    ]);
    expect(devs.cantMessage.map((one) => one.name)).toEqual(["Zoya Sheikh"]);
    expect(devs.offered.map((one) => one.name)).toEqual(["Arjun Rao"]);
    // The pair holds both ways.
    expect(avalonPersonReach(input, zoya)!.cantMessage.map((one) => one.name)).toEqual([
      "Dev Malhotra",
    ]);
    // An owner or a co-owner can't be restricted: their page offers nothing.
    expect(avalonPersonReach(input, meera)).toBeNull();
    expect(avalonPersonReach(input, rhea)).toBeNull();
  });

  it("names agents for a teammate handed people, whose agent list holds only who they may message", () => {
    const { agents } = ambermill([]);
    expect(avalonReachAgents({ leads: agents })).toEqual(agents);
    // Someone who manages agents names the ones they have no chat with too.
    expect(avalonReachAgents({ leads: [], unopened: agents })).toEqual(agents);
    // A people holder's `leads` is empty: their messageable agents name the restrictions.
    expect(avalonReachAgents({ leads: [], messageable: agents, contacts: [] })).toEqual(agents);
    expect(avalonReachAgents({ leads: [], contacts: agents })).toEqual(agents);
    expect(avalonReachAgents({ leads: [] })).toEqual([]);
  });

  it("lists every restriction in the company with who set it and when, a person first", () => {
    const rows = avalonReachRows(
      ambermill([
        { one: agent(finance), other: person(dev), setBy: rhea, setAt },
        { one: person(arjun), other: person(zoya), setBy: meera, setAt },
      ]),
    );
    expect(rows.map(({ names, detail }) => [names, detail])).toEqual([
      [["Dev Malhotra", "Finance"], `Restricted by Rhea Kapoor on ${day}`],
      [["Arjun Rao", "Zoya Sheikh"], `Restricted by Meera Iyer on ${day}`],
    ]);
    expect(rows[0]!.a).toEqual(person(dev));
    expect(rows[0]!.key).toBe(avalonReachPairKey(agent(finance), person(dev)));
  });

  it("names the groups a restricted pair shares, and what still happens there", () => {
    const input = ambermill([
      { one: agent(finance), other: person(dev), setBy: rhea, setAt, groups: ["Shoot crew"] },
      {
        one: person(zoya),
        other: person(dev),
        setBy: rhea,
        setAt,
        groups: ["Shoot crew", "Studio", "Weekend"],
      },
      { one: agent(chief), other: person(dev), setBy: rhea, setAt, groups: [] },
      { one: agent(chief), other: person(arjun), setBy: rhea, setAt },
    ]);
    expect(avalonReachShared(input, agent(finance), person(dev))).toBe(
      "In Shoot crew, Dev Malhotra and Finance still see each other's messages, but none of Dev Malhotra's requests there reach Finance.",
    );
    // Either side first; a person-to-person pair has no requests to pass.
    expect(avalonReachShared(input, person(dev), person(zoya))).toBe(
      "In Shoot crew, Studio and Weekend, Zoya Sheikh and Dev Malhotra still see each other's messages.",
    );
    // No group shared, a host too old to say, or no such restriction: nothing to say.
    expect(avalonReachShared(input, agent(chief), person(dev))).toBeNull();
    expect(avalonReachShared(input, agent(chief), person(arjun))).toBeNull();
    expect(avalonReachShared(input, agent(finance), person(zoya))).toBeNull();
  });

  it("says in the confirm that it holds both ways and leaves the chat to read", () => {
    expect(AVALON_REACH_COPY.confirmTitle("Dev Malhotra", "Finance")).toBe(
      "Restrict Dev Malhotra and Finance?",
    );
    expect(AVALON_REACH_COPY.confirmAgent("Dev Malhotra", "Finance")).toBe(
      "Neither can message the other until you lift this. Dev Malhotra keeps their chat with Finance to read.",
    );
    expect(AVALON_REACH_COPY.confirmPeople("Dev Malhotra", "Zoya Sheikh")).toBe(
      "Neither can message the other until you lift this. Dev Malhotra and Zoya Sheikh keep their chat to read.",
    );
  });

  it.each([
    ["not_owner", "Only an owner can restrict who messages whom."],
    ["conflict", "Owners can always message everyone."],
    ["not_found", "That person or agent is no longer here."],
  ])("explains a %s refusal", (reason, text) => {
    expect(avalonReachProblem({ reason })).toBe(text);
  });
});
