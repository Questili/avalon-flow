import {
  KinChatError,
  type KinAgentId,
  type KinChatId,
  type KinMailRule,
  type KinMailRuleCreateInput,
  type KinMailRuleUpdateInput,
  type KinOrgId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import {
  KIN_MAIL_RULE_DRAFT,
  KIN_MAIL_RULE_KINDS,
  kinMailRuleCreateSend,
  kinMailRuleDraftCheck,
  kinMailRuleDraftOf,
  kinMailRuleEditOffered,
  kinMailRuleEmptyDraft,
  kinMailRuleNewOffered,
  kinMailRuleUpdateSend,
  type KinMailRuleDraft,
} from "./kinMailRuleDraft.ts";
import { KIN_MAIL_RULES } from "./kinMailRules.ts";

const orgId = "org_1" as KinOrgId;
const filled = (overrides: Partial<KinMailRuleDraft> = {}): KinMailRuleDraft => ({
  ...kinMailRuleEmptyDraft("conn_mail"),
  agentId: "agent_finance",
  what: "  File the bill and tell me if it's more than usual.  ",
  ...overrides,
});

describe("kinMailRuleDraftCheck: the card's fields, as the host takes them", () => {
  it("turns typed senders, phrases, and kinds into a rule's filters", () => {
    const checked = kinMailRuleDraftCheck(
      orgId,
      filled({
        from: "Billing@JuniperCold.example, @harbor.example\nharbor.example ,billing@JuniperCold.example",
        subjectHas: "Invoice\n\n  past due  \nInvoice",
        withFile: true,
        kinds: ["automated", "client"],
      }),
    );
    expect(checked).toEqual({
      ok: true,
      input: {
        orgId,
        connectionId: "conn_mail",
        agentId: "agent_finance",
        match: {
          from: [{ address: "Billing@JuniperCold.example" }, { domain: "harbor.example" }],
          subjectHas: ["Invoice", "past due"],
          withFile: true,
          // In the host's order of kinds, not the order they were ticked.
          classes: ["client", "automated"],
        },
        what: "File the bill and tell me if it's more than usual.",
      },
    });
  });

  it("leaves every filter open when nothing is typed or ticked", () => {
    const checked = kinMailRuleDraftCheck(orgId, filled());
    expect(checked.ok && checked.input.match).toEqual({
      from: [],
      subjectHas: [],
      withFile: null,
      classes: null,
    });
    // No limit of its own: the host gives the rule its default.
    expect(checked.ok && "monthlyCap" in checked.input).toBe(false);
  });

  it("names each field's problem and sends nothing", () => {
    const checked = kinMailRuleDraftCheck(orgId, {
      ...kinMailRuleEmptyDraft(),
      from: "billing@juniper, nobody",
      subjectHas: "a",
    });
    expect(checked).toEqual({
      ok: false,
      problems: {
        connectionId: "Choose a mailbox.",
        agentId: "Choose an agent.",
        from: "billing@juniper isn't an email address or a domain.",
        subjectHas: "Each subject phrase needs 2 to 60 characters.",
        what: "Say what the agent should do.",
      },
    });
  });

  it("holds to the host's limits on senders, phrases and the instruction", () => {
    const senders = Array.from({ length: 51 }, (_, index) => `s${index}.example`).join(",");
    const phrases = ["one", "two", "three", "four", "five", "six"].join("\n");
    const checked = kinMailRuleDraftCheck(
      orgId,
      filled({ from: senders, subjectHas: phrases, what: "x".repeat(2001) }),
    );
    expect(checked.ok ? null : checked.problems).toEqual({
      from: "Name up to 50 senders.",
      subjectHas: "Name up to five subject phrases.",
      what: "Keep the instruction under 2,000 characters.",
    });
  });
});

describe("kinMailRuleCreateSend: the lead's chat, then the rule with the form's tap id", () => {
  const rule = { ruleId: "rule_1" } as unknown as KinMailRule;
  const checked = kinMailRuleDraftCheck(orgId, filled());
  if (!checked.ok) throw new Error("draft should pass");

  it("opens the viewer's chat with the lead and creates the rule into it", async () => {
    const sent: Array<KinMailRuleCreateInput> = [];
    const outcome = await kinMailRuleCreateSend({
      rule: checked.input,
      tapId: "tap_1",
      online: () => true,
      openChat: async (chat) => {
        expect(chat).toEqual({ orgId, agentId: "agent_finance" as KinAgentId });
        return AsyncResult.success({ chatId: "chat_direct" as KinChatId });
      },
      create: async (input) => {
        sent.push(input);
        return AsyncResult.success(rule);
      },
    });
    expect(outcome).toEqual({ ok: true, rule });
    expect(sent).toEqual([{ ...checked.input, chatId: "chat_direct", tapId: "tap_1" }]);
  });

  it("says the host's reason when it refuses, and sends nothing offline", async () => {
    const refused = await kinMailRuleCreateSend({
      rule: checked.input,
      tapId: "tap_1",
      online: () => true,
      openChat: async () => AsyncResult.success({ chatId: "chat_direct" as KinChatId }),
      create: async () =>
        AsyncResult.failure(
          Cause.fail(
            new KinChatError({
              reason: "invalid_state",
              message:
                "com is a domain ending that many companies share, so a rule can't match all mail under it. Name the sender's own domain instead.",
            }),
          ),
        ),
    });
    expect(refused).toEqual({
      ok: false,
      problem:
        "com is a domain ending that many companies share, so a rule can't match all mail under it. Name the sender's own domain instead.",
    });

    let called = false;
    const offline = await kinMailRuleCreateSend({
      rule: checked.input,
      tapId: "tap_1",
      online: () => false,
      openChat: async () => {
        called = true;
        return AsyncResult.success({ chatId: "chat_direct" as KinChatId });
      },
      create: async () => AsyncResult.success(rule),
    });
    expect(offline.ok).toBe(false);
    expect(called).toBe(false);
  });
});

describe("kinMailRuleNewOffered: where New rule shows", () => {
  it("shows on a mailbox's page, and on every mailbox's list only with a mailbox that is on", () => {
    expect(kinMailRuleNewOffered({ connectionId: "conn_mail" })).toBe(true);
    expect(
      kinMailRuleNewOffered({ mailboxes: [{ connectionId: "conn_a", name: "a@ours.example" }] }),
    ).toBe(true);
    expect(kinMailRuleNewOffered({ mailboxes: [] })).toBe(false);
    expect(kinMailRuleNewOffered({})).toBe(false);
  });

  it("offers Edit where New rule shows, and on every mailbox's list only for a rule on a mailbox that is on", () => {
    const rule = { connectionId: "conn_a" };
    expect(kinMailRuleEditOffered(rule, { connectionId: "conn_a" })).toBe(true);
    expect(
      kinMailRuleEditOffered(rule, {
        mailboxes: [{ connectionId: "conn_a", name: "a@ours.example" }],
      }),
    ).toBe(true);
    expect(
      kinMailRuleEditOffered(rule, {
        mailboxes: [{ connectionId: "conn_b", name: "b@ours.example" }],
      }),
    ).toBe(false);
    expect(kinMailRuleEditOffered(rule, { mailboxes: [] })).toBe(false);
  });

  it("the phone, which has no New rule, never names it in its empty list", () => {
    expect(`${KIN_MAIL_RULES.emptyTitle}. ${KIN_MAIL_RULES.empty}`).not.toMatch(/New rule/i);
  });
});

describe("Edit: the form filled in from a rule, saved onto the same rule", () => {
  const stored = {
    ruleId: "rule_1",
    connectionId: "conn_mail",
    agentId: "agent_finance",
    match: {
      from: [{ address: "billing@junipercold.example" }, { domain: "harbor.example" }],
      subjectHas: ["invoice", "past due"],
      withFile: true,
      classes: ["client", "automated"],
    },
    what: "File the bill.",
    monthlyCap: 12,
  } as unknown as KinMailRule;

  it("fills every field from the rule, and checking it unchanged gives back its filters", () => {
    const draft = kinMailRuleDraftOf(stored);
    expect(draft).toEqual({
      connectionId: "conn_mail",
      agentId: "agent_finance",
      from: "billing@junipercold.example, harbor.example",
      subjectHas: "invoice\npast due",
      withFile: true,
      kinds: ["client", "automated"],
      what: "File the bill.",
    });
    const checked = kinMailRuleDraftCheck(orgId, draft);
    expect(checked.ok && checked.input.match).toEqual(stored.match);
  });

  it("a rule changed outside Avalon Flow opens with empty filters", () => {
    const draft = kinMailRuleDraftOf({ ...stored, match: null });
    expect(draft).toMatchObject({ from: "", subjectHas: "", withFile: false, kinds: [] });
  });

  it("sends the rule's id with the new filters, and says the host's reason when it refuses", async () => {
    const checked = kinMailRuleDraftCheck(orgId, {
      ...kinMailRuleDraftOf(stored),
      what: "File it and tell me.",
    });
    if (!checked.ok) throw new Error("draft should pass");
    const sent: Array<KinMailRuleUpdateInput> = [];
    const saved = await kinMailRuleUpdateSend({
      ruleId: "rule_1",
      rule: checked.input,
      online: () => true,
      update: async (input) => {
        sent.push(input);
        return AsyncResult.success(stored);
      },
    });
    expect(saved).toEqual({ ok: true, rule: stored });
    expect(sent).toEqual([
      {
        orgId,
        ruleId: "rule_1",
        match: checked.input.match,
        what: "File it and tell me.",
      },
    ]);

    const refused = await kinMailRuleUpdateSend({
      ruleId: "rule_1",
      rule: checked.input,
      online: () => true,
      update: async () =>
        AsyncResult.failure(
          Cause.fail(
            new KinChatError({
              reason: "invalid_state",
              message:
                "Use a company domain, such as junipercold.example, instead of a public suffix.",
            }),
          ),
        ),
    });
    expect(refused).toEqual({
      ok: false,
      problem: "Use a company domain, such as junipercold.example, instead of a public suffix.",
    });
    const offline = await kinMailRuleUpdateSend({
      ruleId: "rule_1",
      rule: checked.input,
      online: () => false,
      update: async () => {
        throw new Error("nothing is sent offline");
      },
    });
    expect(offline).toEqual({ ok: false, problem: expect.any(String) });
  });

  it("omits the retired known_biller condition and asks for a filter to replace it on edit", () => {
    expect(KIN_MAIL_RULE_KINDS).not.toContain("known_biller");
    expect(Object.keys(KIN_MAIL_RULE_DRAFT.kindNames)).not.toContain("known_biller");
    const retired = { from: [], subjectHas: [], withFile: null, classes: ["known_biller"] };
    const draft = kinMailRuleDraftOf({ ...stored, match: retired } as unknown as KinMailRule);
    expect(draft).toMatchObject({ kinds: [], retired: true });
    expect(kinMailRuleDraftCheck(orgId, draft)).toEqual({
      ok: false,
      problems: { kinds: "Choose a filter to replace the condition that isn't supported anymore." },
    });
    const replaced = kinMailRuleDraftCheck(orgId, { ...draft, from: "juniper.example" });
    expect(replaced.ok && replaced.input.match).toEqual({
      from: [{ domain: "juniper.example" }],
      subjectHas: [],
      withFile: null,
      classes: null,
    });
    // A still-valid condition beside the retired one is kept, as before.
    const mixed = kinMailRuleDraftOf({
      ...stored,
      match: { ...retired, subjectHas: ["invoice"] },
    } as unknown as KinMailRule);
    expect(mixed.retired).toBeUndefined();
    const kept = kinMailRuleDraftCheck(orgId, mixed);
    expect(kept.ok && kept.input.match.subjectHas).toEqual(["invoice"]);
  });
});
