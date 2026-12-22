import { KinAgentId, KinChatId, KinOrgId } from "@t3tools/contracts";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  kinAskAgents,
  kinAskPendingRef,
  kinAskRecordDraft,
  kinAskRecordRef,
  kinAskSpaceRef,
  kinReachableMainAgent,
} from "./kinAskRecord.ts";
import { kinDocRefInput, kinDocRefLabel } from "./kinDocs.ts";
import { kinPendingRefAbout } from "./kinPendingRef.ts";

describe("kinAskRecordDraft", () => {
  it.each([
    ["a project", { key: "P-3", title: "Website relaunch" }],
    ["a record with no name", { key: "P-4", title: "  " }],
    [
      "an issued invoice",
      { key: "INV-1", title: "Retainer, Orbit Dental Care", number: "INV/26-27/004" },
    ],
    ["a draft invoice", { key: "INV-2", title: "Retainer" }],
    ["an issued quote", { key: "Q-3", title: "", number: "2026-17" }],
  ])("never injects mail-derived titles into body text for %s", (_name, record) => {
    expect(kinAskRecordDraft(record)).toBe("");
  });
});

describe("kinAskRecordRef & kinAskSpaceRef", () => {
  it("builds structured record refs with inferred kinds and display labels", () => {
    const invoice = kinAskRecordRef({
      key: "INV-14",
      title: "Dolphin Die Cast",
      number: "QST/26-27/014",
    });
    expect(invoice).toEqual({
      _tag: "record",
      key: "INV-14",
      title: "Dolphin Die Cast",
      kind: "entry",
      number: "QST/26-27/014",
    });
    expect(kinDocRefLabel(invoice)).toBe("QST/26-27/014");
    expect(mSource(kinPendingRefAbout(kinDocRefLabel(invoice)))).toBe("About: QST/26-27/014");
    expect(kinDocRefInput(invoice)).toEqual({ _tag: "record", key: "INV-14" });

    const client = kinAskRecordRef({ key: "C-7", title: "Dolphin Die Cast" });
    expect(client).toEqual({
      _tag: "record",
      key: "C-7",
      title: "Dolphin Die Cast",
      kind: "client",
    });
    expect(mSource(kinPendingRefAbout(kinDocRefLabel(client)))).toBe("About: Dolphin Die Cast");

    const task = kinAskRecordRef({ key: "W-5", title: "Follow up" });
    expect(task).toMatchObject({ _tag: "record", key: "W-5", kind: "task" });

    const doc = kinAskRecordRef({ key: "D-12", title: "Launch plan" });
    expect(doc).toMatchObject({ _tag: "record", key: "D-12", kind: "doc" });

    const project = kinAskRecordRef({ key: "P-3", title: "Website relaunch" });
    expect(project).toMatchObject({ _tag: "record", key: "P-3", kind: "project" });
  });

  it("builds structured space refs and pending composer attachments", () => {
    const space = kinAskSpaceRef({ space: "sales", page: "pipeline", title: "Sales" });
    expect(space).toEqual({
      _tag: "space",
      space: "sales",
      page: "pipeline",
      title: "Sales",
    });
    expect(kinDocRefLabel(space)).toBe("Sales");
    expect(mSource(kinPendingRefAbout(kinDocRefLabel(space)))).toBe("About: Sales");
    expect(kinDocRefInput(space)).toEqual({ _tag: "space", space: "sales", page: "pipeline" });
    expect(kinAskPendingRef(space)).toEqual({ ref: space, intent: "ask" });
  });
});

describe("kinAskAgents", () => {
  const orgId = KinOrgId.make("ambermill");
  const lead = (agentId: string, retired?: true) => ({
    agentId: KinAgentId.make(agentId),
    name: agentId,
    ownerChatId: KinChatId.make(`own-${agentId}`),
    ...(retired ? { retired: { at: "2026-01-01T00:00:00.000Z" } } : {}),
  });
  const contact = (agentId: string) => ({
    orgId,
    agentId: KinAgentId.make(agentId),
    name: agentId,
    intro: "",
    chatId: KinChatId.make(`mine-${agentId}`),
  });
  const messageable = (agentId: string) => ({
    orgId,
    agentId: KinAgentId.make(agentId),
    name: agentId,
    intro: "",
    ownerName: "Rhea",
  });

  it("offers a teammate every agent the host lets them message, chat or not yet", () => {
    // Arjun has a chat with Sales, since restricted, and none with Chief of staff or Finance; the
    // host's list leaves out Sales and the retired Old.
    const result = {
      leads: [],
      contacts: [contact("sales"), contact("old")],
      messageable: [messageable("chief"), messageable("finance")],
    };
    expect(kinAskAgents(result)).toEqual([
      { agentId: "chief", name: "chief", chatId: null },
      { agentId: "finance", name: "finance", chatId: null },
    ]);
  });

  it("names the main agent only while the viewer may message it", () => {
    const main = (teamAgentId: string | null, listed: ReadonlyArray<string>) =>
      kinReachableMainAgent({
        leads: [],
        contacts: [contact("chief")],
        messageable: listed.map(messageable),
        teamAgentId: teamAgentId === null ? null : KinAgentId.make(teamAgentId),
      });
    expect(main("chief", ["sales", "chief"])).toEqual({
      agentId: "chief",
      name: "chief",
      chatId: "mine-chief",
    });
    expect(main("chief", ["sales"])).toBeNull();
    expect(main(null, ["sales"])).toBeNull();
    expect(kinReachableMainAgent(null)).toBeNull();
  });

  it("falls back to a live reachable Chief of staff when teamAgentId is null", () => {
    const finance = { ...lead("finance"), domain: "finance" };
    const maya = { ...lead("maya"), domain: "chief-of-staff" };
    const retiredChief = { ...lead("old-chief", true), domain: "chief-of-staff" };
    expect(
      kinReachableMainAgent({
        leads: [finance, maya],
        contacts: [],
        messageable: [messageable("finance"), messageable("maya")],
        teamAgentId: null,
      }),
    ).toEqual({
      agentId: "maya",
      name: "maya",
      chatId: "own-maya",
    });
    expect(
      kinReachableMainAgent({
        leads: [finance, maya],
        contacts: [],
        messageable: [messageable("finance")],
        teamAgentId: null,
      }),
    ).toBeNull();
    expect(
      kinReachableMainAgent({
        leads: [finance, retiredChief],
        contacts: [],
        messageable: [messageable("finance"), messageable("old-chief")],
        teamAgentId: null,
      }),
    ).toBeNull();
  });

  it("opens the chat the viewer already has with a listed agent", () => {
    const result = {
      leads: [lead("ops")],
      contacts: [contact("finance")],
      messageable: [messageable("ops"), messageable("finance"), messageable("chief")],
    };
    expect(kinAskAgents(result).map((agent) => agent.chatId)).toEqual([
      "own-ops",
      "mine-finance",
      null,
    ]);
  });

  it("on an older host, reaches live own agents and teammates' agents in the viewer's own chats", () => {
    const result = {
      leads: [lead("ops"), lead("old", true)],
      contacts: [contact("ops"), contact("sales")],
    };
    expect(kinAskAgents(result).map((agent) => agent.chatId)).toEqual(["own-ops", "mine-sales"]);
  });
});
