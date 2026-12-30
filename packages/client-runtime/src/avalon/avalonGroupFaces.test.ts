import {
  AvalonAgentId,
  AvalonChatId,
  AvalonPersonId,
  AvalonMemberId,
  type AvalonChatSummary,
  type AvalonInboxGroup,
  type AvalonOrgId,
} from "@t3tools/contracts/avalonChat";
import { describe, expect, it } from "vite-plus/test";

import { avalonGroupCluster } from "./avalonFaces.ts";
import { applyAvalonInboxEvent, emptyAvalonInbox } from "./avalonInboxModel.ts";
import { avalonAgentAvatar, avalonAvatarView, type AvalonAvatarView } from "./avalonScreenState.ts";

const at = "2026-12-01T09:00:00.000Z";
const group = (patch: Partial<AvalonChatSummary> = {}): AvalonChatSummary => ({
  orgId: "org-a" as AvalonOrgId,
  chatId: AvalonChatId.make("launch"),
  title: "Launch",
  kind: "project_group",
  teamId: null,
  lastSeq: 1,
  lastMessageAt: at,
  createdAt: at,
  lastMessage: null,
  archivedAt: null,
  leadAgentId: null,
  unread: 0,
  working: false,
  members: [],
  ...patch,
});
const person = (id: string): AvalonAvatarView => ({ kind: "person", seed: `person:${id}` });
const meera = { _tag: "person", personId: AvalonPersonId.make("meera") } as const;
const arjun = { _tag: "person", personId: AvalonPersonId.make("arjun") } as const;
const finance = { _tag: "agent", agentId: AvalonAgentId.make("finance") } as const;

describe("avalonAvatarView for a group", () => {
  it("is its members' own faces, people and agents, in the host's order", () => {
    expect(
      avalonAvatarView(group({ faces: { shown: [finance, meera, arjun], count: 5 } }), null),
    ).toEqual({
      kind: "group",
      seed: "chat:launch",
      members: {
        shown: [avalonAgentAvatar("finance"), person("meera"), person("arjun")],
        count: 5,
      },
    });
  });

  it("keeps the members of a group the host sent as a compact row", () => {
    const row = (id: string): AvalonInboxGroup["rows"][number] => [
      AvalonChatId.make(id),
      AvalonMemberId.make(`me-${id}`),
      id,
      0,
      60_000,
      1,
      0,
      "Hi",
    ];
    const compact: AvalonInboxGroup = {
      orgId: "org-a" as AvalonOrgId,
      personId: AvalonPersonId.make("me"),
      role: "owner",
      kind: "team_group",
      since: Date.parse(at),
      rows: [row("studio"), row("lumen"), row("quiet")],
      principals: [meera, arjun, { _tag: "person", personId: AvalonPersonId.make("me") }],
      faces: [[5, 0, 1, 2], [2, 0, 2], []],
    };
    const { chats } = applyAvalonInboxEvent(emptyAvalonInbox, {
      _tag: "snapshot",
      chats: [],
      waiting: [],
      groups: [compact],
      cursor: null,
    });
    expect(chats.map((chat) => avalonAvatarView(chat, null))).toEqual([
      {
        kind: "group",
        seed: "chat:studio",
        members: { shown: [person("meera"), person("arjun"), person("me")], count: 5 },
      },
      {
        kind: "group",
        seed: "chat:lumen",
        members: { shown: [person("meera"), person("me")], count: 2 },
      },
      { kind: "group", seed: "chat:quiet" },
    ]);
  });

  it("has no members from a host that sends none", () => {
    expect(avalonAvatarView(group(), null)).toEqual({ kind: "group", seed: "chat:launch" });
  });
});

describe("avalonGroupCluster", () => {
  const avatar = (
    shown: ReadonlyArray<AvalonAvatarView>,
    count = shown.length,
  ): AvalonAvatarView => ({
    kind: "group",
    seed: "chat:launch",
    members: { shown, count },
  });
  const drawn = (cluster: ReturnType<typeof avalonGroupCluster>) =>
    cluster?.slots.map((slot) => slot.member?.seed ?? cluster.more);
  const three = [avalonAgentAvatar("finance"), person("meera"), person("arjun")];

  it("draws three members, or two and how many more", () => {
    expect(drawn(avalonGroupCluster(avatar(three), 40))).toEqual([
      "agent:finance",
      "person:meera",
      "person:arjun",
    ]);
    expect(drawn(avalonGroupCluster(avatar(three, 7), 40))).toEqual([
      "agent:finance",
      "person:meera",
      "+5",
    ]);
    expect(avalonGroupCluster(avatar(three, 400), 40)?.more).toBe("99+");
  });

  it("draws two members in a group of two, and below 32", () => {
    expect(drawn(avalonGroupCluster(avatar(three.slice(1)), 40))).toEqual([
      "person:meera",
      "person:arjun",
    ]);
    expect(drawn(avalonGroupCluster(avatar(three, 9), 28))).toEqual([
      "agent:finance",
      "person:meera",
    ]);
  });

  it("draws the people symbol for a group of one, a tiny circle, or no members", () => {
    expect(avalonGroupCluster(avatar([person("meera")]), 40)).toBeNull();
    expect(avalonGroupCluster(avatar(three), 18)).toBeNull();
    expect(avalonGroupCluster({ kind: "group", seed: "chat:launch" }, 40)).toBeNull();
  });

  it("keeps every face inside the circle", () => {
    for (const count of [2, 3, 4])
      for (const slot of avalonGroupCluster(avatar(three.slice(0, Math.min(count, 3)), count), 40)!
        .slots) {
        expect(slot.x - slot.diameter / 2).toBeGreaterThanOrEqual(0);
        expect(slot.y + slot.diameter / 2).toBeLessThanOrEqual(1);
        expect(Math.hypot(slot.x - 0.5, slot.y - 0.5) + slot.diameter / 2).toBeLessThanOrEqual(
          0.51,
        );
      }
  });
});
