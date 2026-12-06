import {
  KinAgentId,
  KinMemberId,
  KinMessageId,
  KinPersonId,
  ThreadId,
  type KinWhyEntry,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_DEVELOPER_SECTION_COPY,
  KIN_DEVELOPER_SECTIONS,
  kinDeveloperSection,
  kinDeveloperUnanswered,
  kinWhySectionRows,
  kinWhyWords,
} from "./kinDeveloper.ts";

const agent = {
  _tag: "agent" as const,
  agentId: KinAgentId.make("growth"),
  memberId: KinMemberId.make("m-growth"),
  ownerPersonId: KinPersonId.make("owner"),
  threadId: ThreadId.make("thread"),
};
const person = {
  _tag: "human" as const,
  personId: KinPersonId.make("owner"),
  memberId: KinMemberId.make("m-owner"),
};
const said = (id: string, author: typeof agent | typeof person) => ({
  messageId: KinMessageId.make(id),
  author,
});

describe("the developer panel's words", () => {
  it("names every section and reads back only a known one", () => {
    for (const section of KIN_DEVELOPER_SECTIONS) {
      expect(KIN_DEVELOPER_SECTION_COPY[section].label.length).toBeGreaterThan(0);
      expect(kinDeveloperSection(section)).toBe(section);
    }
    expect(kinDeveloperSection("who_can")).toBeNull();
    expect(kinDeveloperSection(null)).toBeNull();
  });

  it("explains a why code from the catalog, and shows an unknown one as itself", () => {
    expect(kinWhyWords("no_device")).toEqual({
      title: "No registered device",
      explanation: "There was no registered phone to send this push to.",
    });
    expect(kinWhyWords("later_code")).toEqual({ title: "later_code", explanation: null });
    expect(kinWhyWords("constructor")).toEqual({ title: "constructor", explanation: null });
  });

  it("splits the turns read into turns and messages that started none", () => {
    const row = (kind: KinWhyEntry["kind"], code: KinWhyEntry["code"]) =>
      ({ kind, code }) as KinWhyEntry;
    const rows = [
      row("turn", "no_reply"),
      row("message", "no_turn"),
      row("event", "queued"),
      row("turn", "reach_restricted"),
      row("turn", "person_turn_limit"),
    ];
    const codes = (section: "turns" | "messages") =>
      kinWhySectionRows(section, rows).map((one) => one.code);
    expect(codes("turns")).toEqual(["no_reply", "queued"]);
    expect(codes("messages")).toEqual(["no_turn", "reach_restricted", "person_turn_limit"]);
  });

  it("finds people's messages no agent answered before the next one", () => {
    expect([
      ...kinDeveloperUnanswered(
        [
          said("m-1", person),
          said("m-2", agent),
          said("m-3", person),
          said("m-4", person),
          said("m-5", agent),
          said("m-6", person),
        ],
        false,
      ),
    ]).toEqual(["m-3", "m-6"]);
    expect(kinDeveloperUnanswered([said("m-1", agent)], false).size).toBe(0);
  });

  it("leaves out the messages since the last reply while an agent is working on them", () => {
    const feed = [
      said("m-1", person),
      said("m-2", person),
      said("m-3", agent),
      said("m-4", person),
      said("m-5", person),
    ];
    expect([...kinDeveloperUnanswered(feed, true)]).toEqual(["m-1"]);
    expect([...kinDeveloperUnanswered(feed, false)]).toEqual(["m-1", "m-4", "m-5"]);
  });
});
