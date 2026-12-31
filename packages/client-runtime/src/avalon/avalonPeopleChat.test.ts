import {
  AvalonAgentId,
  AvalonChatId,
  AvalonOrgId,
  avalonPeopleChatTeamId,
  AvalonPersonId,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { AVALON_AGENT_CHAT_PRIVACY } from "./avalonLeadPresentation.ts";
import {
  avalonDefaultPeoplePickerTab,
  avalonFilterAgents,
  avalonFilterPeople,
  avalonMessageablePeople,
  avalonNewChatList,
  avalonPeopleChatWith,
} from "./avalonPeopleChat.ts";

const zoya = AvalonPersonId.make("zoya");
const arjun = AvalonPersonId.make("arjun");
const person = (personId: AvalonPersonId) => ({ principal: { _tag: "person" as const, personId } });

describe("avalonPeopleChat", () => {
  it("names the other person in a chat between two, and nobody in any other chat", () => {
    const members = [person(zoya), person(arjun)] as never;
    const chat = {
      kind: "team_group" as const,
      teamId: avalonPeopleChatTeamId(arjun, zoya),
      members,
    };
    expect(avalonPeopleChatWith(chat, new Set([zoya]))).toBe(arjun);
    expect(avalonPeopleChatWith(chat, new Set([arjun]))).toBe(zoya);
    expect(avalonPeopleChatWith({ ...chat, teamId: "launch" }, new Set([zoya]))).toBeNull();
  });

  it("offers everyone else on the team, by name, and no one whose access was removed", () => {
    const people = [
      { personId: zoya, displayName: "Zoya" },
      { personId: arjun, displayName: "Arjun" },
      { personId: AvalonPersonId.make("meera"), displayName: "Meera" },
    ];
    expect(avalonMessageablePeople(people, zoya).map((one) => one.displayName)).toEqual([
      "Arjun",
      "Meera",
    ]);
    const removed = people.map((one) =>
      one.personId === arjun ? { ...one, removed: true as const } : one,
    );
    expect(avalonNewChatList(removed, zoya, null).people.map((one) => one.displayName)).toEqual([
      "Meera",
    ]);
  });

  it("lists people, then the agents the host says the viewer may message, headed when both show", () => {
    const orgId = AvalonOrgId.make("ambermill");
    const people = [
      { personId: zoya, displayName: "Zoya" },
      { personId: arjun, displayName: "Arjun" },
    ];
    const agent = (id: string, name: string, intro: string) => ({
      orgId,
      agentId: AvalonAgentId.make(id),
      name,
      intro,
      ownerName: "Rhea",
    });
    // The host lists only live agents the viewer isn't restricted from: Temp (retired) and
    // Finance (restricted) are not in it.
    const leads = {
      leads: [],
      contacts: [],
      messageable: [
        agent("chief", "Chief of staff", "  Keeps track of who has what. "),
        agent("ops", "Ops", " "),
      ],
    };
    const list = avalonNewChatList(people, arjun, leads);
    expect(list.people.map((one) => one.displayName)).toEqual(["Zoya"]);
    expect(list.agents).toEqual([
      { agentId: "chief", name: "Chief of staff", intro: "Keeps track of who has what." },
      { agentId: "ops", name: "Ops", intro: null },
    ]);
    expect([list.peopleTitle, list.agentsTitle]).toEqual(["People", "Agents"]);
    expect(list.agentsNote).toBe(AVALON_AGENT_CHAT_PRIVACY);
    // Alone, a kind gets no heading.
    const alone = avalonNewChatList(people.slice(1), arjun, leads);
    expect([alone.people, alone.peopleTitle, alone.agentsTitle]).toEqual([[], null, null]);
    // The owner's own agents tell her nothing about who else reads them.
    const own = {
      ...leads,
      leads: [
        {
          agentId: AvalonAgentId.make("chief"),
          name: "Chief of staff",
          ownerChatId: AvalonChatId.make("c1"),
        },
        { agentId: AvalonAgentId.make("ops"), name: "Ops", ownerChatId: AvalonChatId.make("c2") },
      ],
    };
    expect(avalonNewChatList(people, AvalonPersonId.make("rhea"), own).agentsNote).toBeNull();
    // An older host without the list: the viewer's own live agents and the chats they have.
    const temp = {
      agentId: AvalonAgentId.make("temp"),
      name: "Temp",
      ownerChatId: AvalonChatId.make("c3"),
      retired: {},
    };
    const chief = { ...agent("chief", "Chief of staff", ""), chatId: AvalonChatId.make("c4") };
    const older = avalonNewChatList(people, arjun, { leads: [temp], contacts: [chief] });
    expect(older.agents).toEqual([{ agentId: "chief", name: "Chief of staff", intro: null }]);
    expect(avalonNewChatList(people, arjun, null).agents).toEqual([]);
  });

  it("filters people and agents case-insensitively and defaults to Agents only when alone", () => {
    expect(avalonDefaultPeoplePickerTab(2, 3)).toBe("people");
    expect(avalonDefaultPeoplePickerTab(0, 2)).toBe("agents");
    expect(avalonDefaultPeoplePickerTab(0, 0)).toBe("people");
    expect(
      avalonFilterPeople(
        [
          { displayName: "Zoya Sheikh", handle: "zoya" },
          { displayName: "Arjun Patel", handle: "arjunp" },
        ],
        "PATEL",
      ).map((p) => p.displayName),
    ).toEqual(["Arjun Patel"]);
    expect(avalonFilterPeople([{ displayName: "José" }], "Jose")).toHaveLength(1);
    expect(
      avalonFilterAgents(
        [
          { name: "Chief of staff", intro: "Coordinates work" },
          { name: "Finance", intro: "Tracks invoices" },
        ],
        "invoice",
      ).map((a) => a.name),
    ).toEqual(["Finance"]);
  });
});
