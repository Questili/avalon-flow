import {
  AvalonChatError,
  type AvalonAgentId,
  type AvalonChatId,
  type AvalonOrgId,
  type AvalonPersonId,
  type AvalonWidget,
  type AvalonWidgetsActInput,
} from "@t3tools/contracts/avalonChat";
import {
  avalonMailRuleAscii,
  avalonMailRuleMatchLine,
  type AvalonMailRule,
  type AvalonMailRuleCardState,
  type AvalonMailRuleHistory,
  type AvalonMailRulePreview,
} from "@t3tools/contracts/avalonMailRules";
import { avalonRpcAccess } from "@t3tools/contracts/avalonRpcs";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../state/runtime.ts";
import { avalonPermission } from "./avalonAccess.ts";
import {
  AVALON_MAIL_RULES,
  AVALON_MAIL_RULE_METHODS,
  createAvalonMailRuleCardActions,
  avalonMailRuleActions,
  avalonMailRuleBreaks,
  avalonMailRuleCardView,
  avalonMailRuleHistoryRows,
  avalonMailRuleLimitDraft,
  avalonMailRuleListsAfterTurnOn,
  avalonMailRulePageView,
  avalonMailRulePermissions,
  avalonMailRulePreviewView,
  avalonMailRuleMailboxName,
  avalonMailRuleRowView,
  avalonMailRuleResumeSend,
  avalonMailRuleRunNowAnswer,
  avalonMailRuleSetLimitSend,
  avalonMailRuleSettle,
  avalonMailRulesRead,
  avalonMailRulesShown,
  avalonMailRuleState,
  avalonMailRuleWhatShort,
  avalonMailRuleList,
  avalonMailRuleResumeLine,
  avalonMailRuleRowNote,
  avalonMailRuleSwitch,
} from "./avalonMailRules.ts";

const ORG = "org_01JDCX7M4T3F9QZ8N2RVK6WB5H" as AvalonOrgId;
const FINANCE = "agt_01JDCX9P2W7R4KQ5M8T3V6YB1N" as AvalonAgentId;
const SALES = "agt_01JDCXA4N6B2C8D1E5F7G9H3JK" as AvalonAgentId;
const RHEA = "per_01JDCX5R8H2E3A9B7C4D6F1G0J" as AvalonPersonId;
const MEERA = "per_01JDCX6T9K3F4B0C8D5E7G2H1M" as AvalonPersonId;
const MAILBOX = "con_01JDCXB3M5N7P9Q2R4S6T8V0WX";
const RULE = "rule_9b1c4e7a2d5f8c3b6e9a1d4f7c2b5e8a3d6f9c1b4e7a2d5f8c3b6e9a1d4f7c2b";
const NOW = Date.UTC(2026, 10, 27, 12, 0);
const NOV_24_0942 = Date.UTC(2026, 10, 24, 9, 42);
const NOV_26_1042 = Date.UTC(2026, 10, 26, 10, 42);
const NOV_25_0815 = Date.UTC(2026, 10, 25, 8, 15);
const WORDS = { zone: "UTC", locale: "en-GB" } as const;
const LEADS = [
  { agentId: FINANCE, name: "Finance" },
  { agentId: SALES, name: "Sales", retired: true },
] as const;

const makeRule = (overrides: Partial<AvalonMailRule> = {}): AvalonMailRule => ({
  orgId: ORG,
  connectionId: MAILBOX,
  ruleId: RULE,
  match: {
    from: [{ domain: "junipercold.example" }],
    subjectHas: [],
    withFile: true,
    classes: null,
  },
  wordingChanged: false,
  what: "File the bill under Juniper Cold Chain and tell me the amount.",
  agentId: FINANCE,
  chatId: "chat_01JDCXC8D2E4F6G8H0J2K4M6N8" as AvalonChatId,
  saidBy: RHEA,
  setterName: "Rhea",
  state: "on",
  pausedWhy: null,
  monthlyCap: 30,
  month: "2026-11",
  fired: 12,
  atLimit: false,
  lastWakeAt: NOV_26_1042,
  lastRanAt: "2026-11-26T10:42:00.000Z",
  createdAt: NOV_24_0942,
  updatedAt: NOV_24_0942,
  ...overrides,
});

describe("avalonMailRuleAscii", () => {
  it("shows the punycode a look-alike domain becomes, and leaves an ASCII one as it is", () => {
    expect(avalonMailRuleAscii("bücher.example")).toBe("xn--bcher-kva.example");
    // Cyrillic і in place of the Latin i.
    expect(avalonMailRuleAscii("junіper.example")).toBe("xn--junper-rvf.example");
    expect(avalonMailRuleAscii("例え.テスト")).toBe("xn--r8jz45g.xn--zckzah");
    expect(avalonMailRuleAscii("JuniperCold.Example")).toBe("junipercold.example");
  });
});

describe("avalonMailRuleMatchLine: what a rule matches, in plain words", () => {
  const line = (match: Partial<NonNullable<AvalonMailRule["match"]>>) =>
    avalonMailRuleMatchLine({ from: [], subjectHas: [], withFile: null, classes: null, ...match });

  it.each([
    [
      { from: [{ domain: "junipercold.example" }], withFile: true },
      "From junipercold.example, with a file",
    ],
    [
      { from: [{ address: "orders@junipercold.example" }, { domain: "tidewater.example" }] },
      "From orders@junipercold.example or tidewater.example",
    ],
    [
      {
        from: [
          { address: "a@one.example" },
          { address: "b@two.example" },
          { domain: "three.example" },
        ],
      },
      "From a@one.example, b@two.example or three.example",
    ],
    [{ subjectHas: ["invoice", "bill"] }, "Subject has “invoice” or “bill”"],
    [{ from: [{ domain: "bücher.example" }] }, "From bücher.example (xn--bcher-kva.example)"],
    [
      { classes: ["automated_notice", "known_biller"] },
      "Only automated notices or mail from a sender whose bill was filed before",
    ],
    [{}, "Any mail to this mailbox"],
    [
      {
        from: [{ domain: "junipercold.example" }],
        subjectHas: ["invoice"],
        withFile: true,
        classes: ["client"],
      },
      "From junipercold.example, subject has “invoice”, with a file, only mail from a known contact",
    ],
  ] as const)("%j reads %s", (match, expected) => {
    expect(line(match)).toBe(expected);
  });

  it("says a rule whose words changed matches nothing it will act on", () => {
    expect(avalonMailRuleMatchLine(null)).toBe(AVALON_MAIL_RULES.changedTitle);
  });
});

describe("avalonMailRuleState: the state → sentence table", () => {
  const state = (overrides: Partial<AvalonMailRule>) =>
    avalonMailRuleState(makeRule(overrides), { leads: LEADS, words: WORDS });

  it.each([
    [{}, { label: "On", tone: "ok", detail: null, needsLead: false }],
    [
      { atLimit: true, fired: 30 },
      {
        label: "At its limit",
        tone: "attention",
        detail: "Held until 1 Dec: its monthly limit.",
        needsLead: false,
      },
    ],
    [
      { atLimit: true, fired: 30, month: "2026-12" },
      {
        label: "At its limit",
        tone: "attention",
        detail: "Held until 1 Jan: its monthly limit.",
        needsLead: false,
      },
    ],
    [
      { state: "paused", pausedWhy: "person" },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused by someone on the team.",
        needsLead: false,
      },
    ],
    [
      { state: "paused", pausedWhy: "left", setterName: "Meera" },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused because Meera left the team.",
        needsLead: false,
      },
    ],
    [
      { state: "paused", pausedWhy: "left", setterName: "" },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused because the person who set it up left the team.",
        needsLead: false,
      },
    ],
    [
      { state: "paused", pausedWhy: "mailbox" },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused because this mailbox was disconnected.",
        needsLead: false,
      },
    ],
    [
      { state: "paused", pausedWhy: "agent", agentId: SALES },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused because Sales was retired. Choose an agent to resume it.",
        needsLead: true,
      },
    ],
    [
      { state: "paused", pausedWhy: "person", agentId: SALES },
      {
        label: "Paused",
        tone: "quiet",
        detail: "Paused by someone on the team.",
        needsLead: true,
      },
    ],
    [
      { wordingChanged: true, match: null },
      {
        label: "Won't run",
        tone: "error",
        detail:
          "This mail rule was changed outside Avalon Flow, so it won't run. Remove it and set it up again.",
        needsLead: false,
      },
    ],
    [
      {
        match: { from: [], subjectHas: [], withFile: null, classes: ["known_biller"] },
      },
      {
        label: "This rule can't run",
        tone: "error",
        detail: "Edit this rule to choose another condition, or remove it.",
        needsLead: false,
      },
    ],
    [
      {
        state: "removed",
        match: { from: [], subjectHas: [], withFile: null, classes: ["known_biller"] },
      },
      {
        label: "Removed",
        tone: "quiet",
        detail: null,
        needsLead: false,
      },
    ],
    [
      { setterDemoted: true, setterName: "Meera" },
      {
        label: "Held",
        tone: "attention",
        detail: "Held: Meera set it up and can no longer read this mailbox.",
        needsLead: false,
      },
    ],
    [
      { setterDemoted: true, setterName: "Meera", atLimit: true, fired: 30 },
      {
        label: "Held",
        tone: "attention",
        detail: "Held: Meera set it up and can no longer read this mailbox.",
        needsLead: false,
      },
    ],
    [
      { setterDemoted: true, setterName: " " },
      {
        label: "Held",
        tone: "attention",
        detail: "Held: the person who set it up can no longer read this mailbox.",
        needsLead: false,
      },
    ],
    [
      { editorDemoted: true, setterName: "Meera" },
      {
        label: "Held",
        tone: "attention",
        detail: "Held: the person who last changed it can no longer read this mailbox.",
        needsLead: false,
      },
    ],
    [
      { state: "proposed" },
      {
        label: "Not on yet",
        tone: "quiet",
        detail: "It waits for a tap on Turn on in chat.",
        needsLead: false,
      },
    ],
  ] as const)("%j", (overrides, expected) => {
    expect(state(overrides)).toEqual(expected);
  });
});

describe("avalonMailRuleRowView: one line per rule under its mailbox", () => {
  it("says what it matches, which lead does what, this month's runs and the last run", () => {
    expect(avalonMailRuleRowView(makeRule(), { leads: LEADS, now: NOW, words: WORDS })).toEqual({
      ruleId: RULE,
      title: "From junipercold.example, with a file",
      does: "Finance: File the bill under Juniper Cold Chain and tell me the amount.",
      counts: "12 of 30 this month · last ran 26 Nov, 10:42",
      by: null,
      state: { label: "On", tone: "ok", detail: null, needsLead: false },
    });
  });

  it("says whose a rule is only to someone who didn't set it", () => {
    const rule = makeRule();
    const row = (viewer: AvalonPersonId) =>
      avalonMailRuleRowView(rule, { leads: LEADS, now: NOW, words: WORDS, viewer }).by;
    expect(row(rule.saidBy)).toBeNull();
    expect(row("someone-else" as AvalonPersonId)).toBe(`Set by: ${rule.setterName}`);
  });

  it("names the lead and mailbox the host gives when the reader can't list them", () => {
    const rule = makeRule({
      agentId: "agt_unlisted" as AvalonAgentId,
      state: "paused",
      pausedWhy: "person",
      lead: { name: "Dispatch" },
      mailboxLabel: "ops@tidewater.example",
    });
    const row = avalonMailRuleRowView(rule, { leads: [], now: NOW, words: WORDS });
    expect(row.does.startsWith("Dispatch: ")).toBe(true);
    expect(row.state.needsLead).toBe(false);
    expect(avalonMailRuleMailboxName(rule.connectionId, [], [rule])).toBe("ops@tidewater.example");
    expect(avalonMailRuleMailboxName("gone", [], [rule])).toBe("A mailbox no longer connected");
  });

  it("says a rule that never ran hasn't, and names a lead it can't find plainly", () => {
    const row = avalonMailRuleRowView(
      makeRule({
        lastWakeAt: null,
        lastRanAt: undefined,
        fired: 0,
        agentId: "agt_gone" as AvalonAgentId,
      }),
      { leads: LEADS, now: NOW, words: WORDS },
    );
    expect(row.counts).toBe("0 of 30 this month · hasn't run yet");
    expect(row.does.startsWith("An agent no longer here: ")).toBe(true);
  });

  it("says a rule whose only wake was held hasn't run, whatever its last wake was", () => {
    const row = avalonMailRuleRowView(
      makeRule({
        state: "paused",
        pausedWhy: "person",
        fired: 0,
        monthlyCap: 1,
        lastRanAt: undefined,
      }),
      { leads: LEADS, now: NOW, words: WORDS },
    );
    expect(row.counts).toBe("0 of 1 this month · hasn't run yet");
  });

  it("says when the newest run really started, not when the rule last woke", () => {
    const row = avalonMailRuleRowView(
      makeRule({ lastWakeAt: NOW, lastRanAt: "2026-11-25T08:15:00.000Z" }),
      { leads: LEADS, now: NOW, words: WORDS },
    );
    expect(row.counts).toBe("12 of 30 this month · last ran 25 Nov, 08:15");
  });

  it("shortens long words on the list at a word edge; the rule's page has them whole", () => {
    const what = `${"Check the bill against the purchase order and ".repeat(5)}tell me.`;
    const short = avalonMailRuleWhatShort(what);
    expect(short.length).toBeLessThanOrEqual(141);
    expect(short.endsWith("…")).toBe(true);
    expect(what.startsWith(short.slice(0, -1))).toBe(true);
    expect(short.slice(0, -1).endsWith(" ")).toBe(false);
    expect(avalonMailRuleWhatShort("File it.")).toBe("File it.");
  });

  it("says when a removed rule was removed, under the Removed group", () => {
    const row = avalonMailRuleRowView(makeRule({ state: "removed", updatedAt: NOV_25_0815 }), {
      leads: LEADS,
      now: NOW,
      words: WORDS,
    });
    expect(row).toEqual({
      ruleId: RULE,
      title: "From junipercold.example, with a file",
      does: "Finance: File the bill under Juniper Cold Chain and tell me the amount.",
      counts: "Removed 25 Nov",
      by: null,
      // The group and the date say it, so the row carries no second "Removed".
      state: { label: "Removed", tone: "ok", detail: null, needsLead: false },
    });
  });
});

describe("avalonMailRulePageView: one rule's page", () => {
  it("lays out the filters, the words whole, who set it and when, and the limit", () => {
    const view = avalonMailRulePageView(
      makeRule({
        match: {
          from: [{ address: "orders@junipercold.example" }, { domain: "junіper.example" }],
          subjectHas: ["invoice"],
          withFile: null,
          classes: ["client", "automated_file"],
        },
      }),
      { leads: LEADS, mailbox: "billing@tidewater.example", now: NOW, words: WORDS },
    );
    expect(view.facts).toEqual([
      { label: "Mailbox", value: "billing@tidewater.example" },
      {
        label: "From",
        value: "orders@junipercold.example or junіper.example (xn--junper-rvf.example)",
      },
      { label: "Subject has", value: "“invoice”" },
      { label: "With a file", value: "Not needed" },
      {
        label: "Kinds of mail",
        value: "Mail from a known contact or automated mail with a file",
      },
      { label: "Agent", value: "Finance" },
      { label: "Set by", value: "Rhea" },
      { label: "Created", value: "24 Nov" },
      { label: "Monthly limit", value: "Runs at most 30 times a month · 12 this month" },
    ]);
    expect(view.what).toBe("File the bill under Juniper Cold Chain and tell me the amount.");
  });

  it("says a removed rule's runs stay 30 days; an active rule says nothing of it", () => {
    const options = { leads: LEADS, mailbox: "billing@tidewater.example", now: NOW, words: WORDS };
    expect(
      avalonMailRulePageView(makeRule({ state: "removed", updatedAt: NOV_25_0815 }), options)
        .removed,
    ).toBe("Removed 25 Nov. Its runs stay here for 30 days after removal.");
    expect(avalonMailRulePageView(makeRule(), options).removed).toBeNull();
  });

  it("says any sender, subject or kind when a filter is left out", () => {
    const view = avalonMailRulePageView(
      makeRule({ match: { from: [], subjectHas: [], withFile: true, classes: null } }),
      { leads: LEADS, mailbox: "billing@tidewater.example", now: NOW, words: WORDS },
    );
    expect(view.facts.slice(1, 5)).toEqual([
      { label: "From", value: "Anyone" },
      { label: "Subject has", value: "Any subject" },
      { label: "With a file", value: "Yes" },
      { label: "Kinds of mail", value: "Any kind" },
    ]);
  });

  it("shows no filters for a rule whose words changed, only that it won't run", () => {
    const view = avalonMailRulePageView(makeRule({ wordingChanged: true, match: null }), {
      leads: LEADS,
      mailbox: "billing@tidewater.example",
      now: NOW,
      words: WORDS,
    });
    expect(view.facts.map((fact) => fact.label)).toEqual([
      "Mailbox",
      "Agent",
      "Set by",
      "Created",
      "Monthly limit",
    ]);
  });
});

describe("mail rule permissions: owner level sees and acts, a teammate sees nothing", () => {
  it("guards every RPC Settings calls at owner level, a person's own rules aside", () => {
    const own = ["list", "pause", "remove"];
    const holders = ["resume", "history"];
    for (const [name, method] of Object.entries(AVALON_MAIL_RULE_METHODS))
      expect(avalonRpcAccess(method), method).toBe(
        own.includes(name) ? "person" : holders.includes(name) ? "handover:mailbox" : "owner_level",
      );
    expect(Object.values(AVALON_MAIL_RULE_METHODS)).toContain("avalon.mailRules.create");
    expect(Object.values(AVALON_MAIL_RULE_METHODS)).toContain("avalon.mailRules.setLimit");
    expect(Object.values(AVALON_MAIL_RULE_METHODS)).toContain("avalon.mailRules.update");
  });

  it.each([
    ["owner", [], "granted", "granted"],
    ["co_owner", [], "granted", "granted"],
    ["member", [], "granted", "refused"],
    ["member", [{ thing: "mailbox", scope: "conn_ops" }], "granted", "granted"],
  ] as const)("%s holding %j: list is %s, resume is %s", (kind, handovers, list, resume) => {
    const permission = (method: string) =>
      avalonPermission({
        sessionKnown: true,
        scopesGranted: true,
        kind,
        access: avalonRpcAccess(method),
        handovers,
        failed: false,
      });
    expect(permission(AVALON_MAIL_RULE_METHODS.list)).toBe(list);
    expect(permission(AVALON_MAIL_RULE_METHODS.resume)).toBe(resume);
  });

  const all = {
    create: true,
    pause: true,
    resume: true,
    remove: true,
    history: true,
    preview: true,
    runNow: true,
    setLimit: true,
    update: true,
  };
  it.each([
    [
      "granted",
      all,
      {
        visible: true,
        ready: true,
        create: true,
        pause: true,
        resume: true,
        remove: true,
        history: true,
        preview: true,
        runNow: true,
        setLimit: true,
        update: true,
      },
    ],
    [
      "unknown",
      all,
      {
        visible: true,
        ready: false,
        create: false,
        pause: false,
        resume: false,
        remove: false,
        history: false,
        preview: false,
        runNow: false,
        setLimit: false,
        update: false,
      },
    ],
    [
      "refused",
      all,
      {
        visible: false,
        ready: false,
        create: false,
        pause: false,
        resume: false,
        remove: false,
        history: false,
        preview: false,
        runNow: false,
        setLimit: false,
        update: false,
      },
    ],
    [
      "granted",
      { ...all, create: false, remove: false, runNow: false, setLimit: false },
      {
        visible: true,
        ready: true,
        create: false,
        pause: true,
        resume: true,
        remove: false,
        history: true,
        preview: true,
        runNow: false,
        setLimit: false,
        update: true,
      },
    ],
  ] as const)("list %s with %j", (list, commands, expected) => {
    expect(avalonMailRulePermissions({ list, ...commands })).toEqual(expected);
  });

  const granted = avalonMailRulePermissions({ list: "granted", ...all });
  it.each([
    [
      {},
      {
        pause: true,
        resume: false,
        remove: true,
        open: true,
        runNow: true,
        preview: true,
        history: true,
        setLimit: true,
        update: true,
      },
    ],
    [
      { state: "paused" as const, pausedWhy: "person" as const },
      {
        pause: false,
        resume: true,
        remove: true,
        open: true,
        runNow: false,
        preview: true,
        history: true,
        setLimit: true,
        update: true,
      },
    ],
    [
      { atLimit: true },
      {
        pause: true,
        resume: false,
        remove: true,
        open: true,
        runNow: true,
        preview: true,
        history: true,
        setLimit: true,
        update: true,
      },
    ],
    [
      { setterDemoted: true as const },
      {
        pause: true,
        resume: false,
        remove: true,
        open: true,
        runNow: false,
        preview: true,
        history: true,
        setLimit: true,
        update: true,
      },
    ],
    [
      { wordingChanged: true, match: null },
      {
        pause: true,
        resume: false,
        remove: true,
        open: true,
        runNow: false,
        preview: false,
        history: false,
        setLimit: false,
        update: false,
      },
    ],
    [
      { wordingChanged: true, match: null, state: "paused" as const, pausedWhy: "person" as const },
      {
        pause: false,
        resume: false,
        remove: true,
        open: true,
        runNow: false,
        preview: false,
        history: false,
        setLimit: false,
        update: false,
      },
    ],
    // A removed rule is read-only: its words and its runs, and nothing to do.
    [
      { state: "removed" as const },
      {
        pause: false,
        resume: false,
        remove: false,
        open: true,
        runNow: false,
        preview: false,
        history: true,
        setLimit: false,
        update: false,
      },
    ],
    [
      { state: "proposed" as const },
      {
        pause: false,
        resume: false,
        remove: true,
        open: true,
        runNow: false,
        preview: true,
        history: true,
        setLimit: false,
        update: false,
      },
    ],
  ])("a rule %j offers %j", (overrides, expected) => {
    expect(avalonMailRuleActions(makeRule(overrides), granted)).toEqual(expected);
  });

  it("offers the limit only to a level that may change it", () => {
    const noLimit = avalonMailRulePermissions({ list: "granted", ...all, setLimit: false });
    expect(avalonMailRuleActions(makeRule(), noLimit).setLimit).toBe(false);
    expect(avalonMailRuleActions(makeRule({ state: "paused" }), noLimit).setLimit).toBe(false);
  });

  it("offers nothing on a rule while the viewer's level is not known", () => {
    const unknown = avalonMailRulePermissions({ list: "unknown", ...all });
    expect(Object.values(avalonMailRuleActions(makeRule(), unknown)).some(Boolean)).toBe(false);
  });

  it("shows a maker's own rules without a mailbox, and no empty list to someone without one", () => {
    const noMailbox = avalonMailRulePermissions({ list: "granted", ...all, resume: false });
    const ready = { _tag: "ready", rules: [makeRule()], limitsOn: true } as const;
    expect(avalonMailRulesShown(ready, noMailbox)).toBe(true);
    expect(avalonMailRulesShown({ _tag: "empty" }, noMailbox)).toBe(false);
    expect(avalonMailRulesShown({ _tag: "empty" }, granted)).toBe(true);
    expect(avalonMailRulesShown({ _tag: "absent" }, granted)).toBe(false);
  });

  it("offers Resume and History only for an owner or for the mailbox a teammate holds", () => {
    const support = "con_01JDCXB3M5N7P9Q2R4S6T8V0WY";
    const memberCommands = {
      create: false,
      pause: true,
      resume: true,
      remove: true,
      history: true,
      preview: false,
      runNow: false,
      setLimit: false,
      update: false,
    };
    const teammate = avalonMailRulePermissions({
      list: "granted",
      ...memberCommands,
      viewer: { access: "member", handovers: [{ thing: "mailbox", scope: support }] },
    });
    // Old Sales rule: still listed with Pause and Remove, never Resume or History.
    const salesPaused = avalonMailRuleActions(
      makeRule({ state: "paused", pausedWhy: "person" }),
      teammate,
    );
    expect(salesPaused).toMatchObject({
      open: true,
      pause: false,
      resume: false,
      remove: true,
      history: false,
    });
    expect(avalonMailRuleSwitch(salesPaused)).toBeNull();
    const salesOn = avalonMailRuleActions(makeRule(), teammate);
    expect(salesOn).toMatchObject({
      open: true,
      pause: true,
      resume: false,
      remove: true,
      history: false,
    });
    expect(avalonMailRuleSwitch(salesOn)).toEqual({ on: true });
    // Support rule, which they do look after: Resume and History stay available.
    const supportPaused = avalonMailRuleActions(
      makeRule({ connectionId: support, state: "paused", pausedWhy: "person" }),
      teammate,
    );
    expect(supportPaused).toMatchObject({
      open: true,
      resume: true,
      remove: true,
      history: true,
    });
    expect(avalonMailRuleSwitch(supportPaused)).toEqual({ on: false });
    // An owner still reads history on a rule whose setter lost the mailbox.
    const owner = avalonMailRulePermissions({
      list: "granted",
      ...all,
      viewer: { access: "owner", handovers: [] },
    });
    expect(avalonMailRuleActions(makeRule({ setterDemoted: true }), owner).history).toBe(true);
  });

  it("hides Resume, Preview and Run now when the rule's mailbox is unavailable, while keeping Pause, Remove, limits and history", () => {
    const activeUnavailable = avalonMailRuleActions(
      makeRule({ mailboxUnavailable: true }),
      granted,
    );
    expect(activeUnavailable).toEqual({
      open: true,
      pause: true,
      resume: false,
      remove: true,
      runNow: false,
      preview: false,
      history: true,
      setLimit: true,
      update: true,
    });
    const pausedUnavailable = avalonMailRuleActions(
      makeRule({ state: "paused", pausedWhy: "person", mailboxUnavailable: true }),
      granted,
    );
    expect(pausedUnavailable).toEqual({
      open: true,
      pause: false,
      resume: false,
      remove: true,
      runNow: false,
      preview: false,
      history: true,
      setLimit: true,
      update: true,
    });
    expect(avalonMailRuleSwitch(pausedUnavailable)).toBeNull();
    // An older host omits mailboxUnavailable; buttons stay available.
    expect(
      avalonMailRuleActions(makeRule({ state: "paused", pausedWhy: "person" }), granted),
    ).toMatchObject({ resume: true, preview: true });
  });

  it("offers an owner no Resume that the host refuses: a teammate's rule whose agent is retired", () => {
    const takenBack = makeRule({
      state: "paused",
      pausedWhy: "agent",
      lead: { name: "Sales", retired: true },
    });
    const rule = { ...takenBack, setterReads: true } as const;
    const asSeenBy = (personId: AvalonPersonId, shown: AvalonMailRule = rule) => {
      const can = avalonMailRulePermissions({
        list: "granted",
        ...all,
        viewer: { access: "owner", handovers: [], personId },
      });
      return [
        avalonMailRuleActions(shown, can).resume,
        avalonMailRuleState(shown, { leads: [], viewer: personId }),
        avalonMailRuleResumeLine(shown, personId),
      ] as const;
    };
    const [resume, state, line] = asSeenBy(MEERA);
    expect(resume).toBe(false);
    expect(state.detail).toBe(
      "Paused because Sales was retired. Only Rhea can choose another agent for it.",
    );
    expect(line).toBe("Turns it on again. It keeps running for Rhea.");
    expect(asSeenBy(RHEA)[0]).toBe(true);
    expect(asSeenBy(RHEA)[1].detail).toContain("Choose an agent to resume it.");
    // Once its setter can't read the mailbox, whoever resumes it takes it over.
    expect(asSeenBy(MEERA, takenBack)[0]).toBe(true);
    // Its agent restored, it resumes with that one and asks for no other.
    expect(asSeenBy(MEERA, { ...rule, lead: { name: "Sales" } })).toMatchObject([
      true,
      { needsLead: false, detail: "Paused because Sales was retired. Sales is back now." },
      line,
    ]);
  });

  it("says a count past the limit as one, not as more runs than it allows", () => {
    const words = { leads: LEADS, now: NOW, words: WORDS };
    const over = makeRule({ monthlyCap: 1, fired: 2 });
    expect(avalonMailRuleRowView(over, words).counts).toContain(
      "2 this month, past its limit of 1",
    );
    expect(
      avalonMailRulePageView(over, { ...words, mailbox: "accounts@invented.example" }).facts,
    ).toContainEqual({
      label: "Monthly limit",
      value: "Runs at most once a month · 2 this month, past its limit",
    });
  });
});

describe("avalonMailRulesRead: loading, empty, error and an older server", () => {
  const rules = { rules: [makeRule()] };
  it.each([
    ["refused", AsyncResult.success(rules), { _tag: "absent" }],
    ["unknown", AsyncResult.initial(), { _tag: "loading" }],
    ["granted", AsyncResult.initial(), { _tag: "loading" }],
    ["granted", AsyncResult.success({ rules: [] }), { _tag: "empty" }],
    ["granted", AsyncResult.success(rules), { _tag: "ready", rules: rules.rules, limitsOn: true }],
    [
      "granted",
      AsyncResult.failure(Cause.die("Unknown request tag: avalon.mailRules.list")),
      { _tag: "absent" },
    ],
    [
      "granted",
      AsyncResult.failure(Cause.die(new Error("Unknown request tag: avalon.mailRules.list"))),
      { _tag: "absent" },
    ],
    [
      "granted",
      AsyncResult.failure(
        Cause.fail(
          new AvalonChatError({
            reason: "not_allowed",
            message: "Only an owner can manage mail rules.",
          }),
        ),
      ),
      { _tag: "absent" },
    ],
    [
      "granted",
      AsyncResult.failure(
        Cause.fail(
          new AvalonChatError({
            reason: "unavailable",
            message: "Avalon Flow couldn't load or save mail rules. Try again.",
          }),
        ),
      ),
      {
        _tag: "failed",
        text: "Couldn't load mail rules. Avalon Flow isn't answering right now. Try again in a moment.",
      },
    ],
    [
      "failed",
      AsyncResult.initial(),
      {
        _tag: "failed",
        text: "Couldn't load mail rules. Check your connection to the server and try again.",
      },
    ],
  ] as const)("list %s, read %j", (permission, result, expected) => {
    expect(
      avalonMailRulesRead(permission, result as Parameters<typeof avalonMailRulesRead>[1]),
    ).toEqual(expected);
  });

  it("keeps the rules it has while a read again is waiting", () => {
    expect(avalonMailRulesRead("granted", AsyncResult.success(rules, { waiting: true }))).toEqual({
      _tag: "ready",
      rules: rules.rules,
      limitsOn: true,
    });
  });

  it("says when the host switches limits off, and an older host that doesn't say still has them", () => {
    const read = (limitsOn?: boolean) =>
      avalonMailRulesRead(
        "granted",
        AsyncResult.success(limitsOn === undefined ? rules : { ...rules, limitsOn }),
      );
    expect(
      [read(false), read(true), read()].map((block) => "limitsOn" in block && block.limitsOn),
    ).toEqual([false, true, true]);
  });
});

describe("a rule while the host switches limits off", () => {
  const all = {
    create: true,
    pause: true,
    resume: true,
    remove: true,
    history: true,
    preview: true,
    runNow: true,
    setLimit: true,
    update: true,
  };
  const granted = avalonMailRulePermissions({ list: "granted", ...all });
  const options = {
    leads: LEADS,
    mailbox: "bills@juniper.example",
    now: NOV_26_1042,
    words: WORDS,
  };
  const limitFact = (view: ReturnType<typeof avalonMailRulePageView>) =>
    view.facts.find((fact) => fact.label === AVALON_MAIL_RULES.facts.limit)?.value;

  it("offers no limit to change, though one would be offered with limits on", () => {
    expect(avalonMailRuleActions(makeRule(), granted, false).setLimit).toBe(false);
    expect(avalonMailRuleActions(makeRule({ state: "paused" }), granted, false).setLimit).toBe(
      false,
    );
    expect(avalonMailRuleActions(makeRule(), granted, true).setLimit).toBe(true);
    expect(avalonMailRuleActions(makeRule(), granted).setLimit).toBe(true);
  });

  it("says no limit", () => {
    expect(
      limitFact(avalonMailRulePageView(makeRule(), { ...options, limitsOn: false })),
    ).toBeUndefined();
    expect(limitFact(avalonMailRulePageView(makeRule(), options))).toBe(
      "Runs at most 30 times a month · 12 this month",
    );
  });

  it("counts a row's runs without a limit beside them", () => {
    const counts = (limitsOn?: boolean) =>
      avalonMailRuleRowView(makeRule(), { leads: LEADS, now: NOW, words: WORDS, limitsOn }).counts;
    expect(counts(false)).toMatch(/^12 this month · /);
    expect(counts(true)).toMatch(/^12 of 30 this month · /);
    expect(counts()).toMatch(/^12 of 30 this month · /);
  });
});

describe("avalonMailRuleHistoryRows: what matched, when, and what happened", () => {
  type Entry = AvalonMailRuleHistory["entries"][number];
  const mail = (overrides: Partial<Extract<Entry, { kind: "mail" }>>): Entry => ({
    kind: "mail",
    arrivalId: "arr_01JDCXD5E7F9G1H3J5K7M9N1P3",
    fromAddress: "orders@junipercold.example",
    receivedAt: NOV_26_1042,
    noticedAt: NOV_26_1042 + 60_000,
    state: "woke",
    outcome: null,
    eventId: "evt_01JDCXE2F4G6H8J0K2M4N6P8Q0",
    wakeupId: null,
    settledAt: null,
    refs: null,
    ...overrides,
  });
  const row = (entry: Entry) => avalonMailRuleHistoryRows([entry], { now: NOW, words: WORDS })[0];

  it.each([
    [{}, "Running", "ok"],
    [{ settledAt: NOV_26_1042 + 120_000 }, "Ran", "ok"],
    [{ outcome: "draft" as const }, "Drafted a reply; the card waits for you", "ok"],
    [
      { outcome: "task" as const, refs: { records: [{ list: "tasks", key: "W-3" }] } },
      "Made task W-3",
      "ok",
    ],
    [{ outcome: "task" as const }, "Made a task", "ok"],
    [
      { outcome: "filed" as const, refs: { records: [{ list: "expenses", key: "EXP-12" }] } },
      "Filed EXP-12",
      "ok",
    ],
    [{ outcome: "filed" as const, refs: { records: "not a list" } }, "Filed it", "ok"],
    [{ outcome: "nothing" as const }, "Nothing needed doing", "ok"],
    [{ state: "batched" as const }, "Joined a run with other mail", "ok"],
    [
      { state: "batched" as const, countedOnly: true as const },
      "In a long run: the agent was told how many, not which",
      "ok",
    ],
    [
      { state: "held_cap" as const, eventId: null, ruleChanged: true as const },
      "Held: limit reached, then the rule was changed",
      "attention",
    ],
    [{ state: "held_cap" as const, eventId: null }, "Held: limit reached", "attention"],
    [
      { state: "held_unverified" as const, eventId: null },
      "Held: sender not verified",
      "attention",
    ],
    [{ state: "held_paused" as const, eventId: null }, "Held: paused", "attention"],
    // A host with the run ledger says why each mail was held and what each run did.
    [
      { state: "held_paused" as const, holdReason: "paused" as const, runOutcome: "held" as const },
      "Held: the rule was paused",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "removed" as const,
        runOutcome: "held" as const,
      },
      "Held: the rule was removed",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "setter_left" as const,
        runOutcome: "held" as const,
      },
      "Held: the person who set it up left the team",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "setter_demoted" as const,
        runOutcome: "held" as const,
      },
      "Held: the person who set it up couldn't read this mailbox",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "mailbox_unavailable" as const,
        runOutcome: "held" as const,
      },
      "Held: the mailbox was no longer connected",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "destination_unavailable" as const,
        runOutcome: "held" as const,
      },
      "Held: its agent or chat was no longer available",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "wording_changed" as const,
        runOutcome: "held" as const,
      },
      "Held: the rule was changed outside Avalon Flow",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "monthly_limit" as const,
        runOutcome: "held" as const,
      },
      "Held: limit reached",
      "attention",
    ],
    [
      {
        state: "held_paused" as const,
        holdReason: "sender_unverified" as const,
        runOutcome: "held" as const,
      },
      "Held: sender not verified",
      "attention",
    ],
    [{ runOutcome: "posted_message" as const }, "Ran: the agent answered in the rule's chat", "ok"],
    [
      { outcome: "draft" as const, runOutcome: "raised_card" as const },
      "Ran: a card waits for a tap",
      "ok",
    ],
    [{ outcome: "nothing" as const, runOutcome: "nothing" as const }, "Nothing needed doing", "ok"],
    [{ runOutcome: null, holdReason: null }, "Running", "ok"],
    // Run now, not a mail arriving, started it.
    [
      { manual: true as const, runOutcome: "posted_message" as const },
      "Run now · Ran: the agent answered in the rule's chat",
      "ok",
    ],
    [{ manual: true as const, settledAt: NOV_26_1042 + 120_000 }, "Run now · Ran", "ok"],
  ] as const)("%j says %s", (overrides, happened, tone) => {
    expect(row(mail(overrides))).toEqual({
      key: expect.stringMatching(/^arr_01JDCXD5E7F9G1H3J5K7M9N1P3:/),
      title: "orders@junipercold.example",
      detail: `26 Nov, 10:42 · ${happened}`,
      tone,
    });
  });

  it("names a sender it has no address for, and dates by when Avalon noticed it if need be", () => {
    expect(row(mail({ fromAddress: null, receivedAt: null }))).toMatchObject({
      title: "Unknown sender",
      detail: "26 Nov, 10:43 · Running",
    });
  });

  it("keeps a Run now on mail that already ran apart from that first run", () => {
    const rows = avalonMailRuleHistoryRows(
      [
        mail({ eventId: "pulse-run-now" }),
        mail({ state: "held_paused", eventId: "pulse-first", holdReason: "paused" }),
      ],
      { now: NOW, words: WORDS },
    );
    expect(new Set(rows.map((one) => one.key)).size).toBe(2);
  });

  const HOURS_5 = 5 * 3_600_000;
  const DEC_2_1042 = Date.UTC(2026, 11, 2, 10, 42);
  const read = "Couldn't read accounts@ambermill.example 24–26 Nov.";
  const rest = "other mail from then wasn't looked at.";
  const unread = "other mail from then hasn't been looked at.";
  it.each([
    [{}, `${read} Nothing from then has been looked at.`],
    [{ catchUp: { state: "looking" } }, `${read} Checking approved senders' mail now; ${unread}`],
    [
      { catchUp: { state: "retrying" } },
      `${read} Still trying to check approved senders' mail; ${unread}`,
    ],
    [
      { catchUp: { state: "done", bills: 2, bankAlerts: 0 } },
      `${read} Found 2 bill emails since; ${rest}`,
    ],
    [
      { catchUp: { state: "done", bills: 1, bankAlerts: 3 } },
      `${read} Found 1 bill email and 3 bank alerts since; ${rest}`,
    ],
    [
      { catchUp: { state: "done", bills: 0, bankAlerts: 0 } },
      `${read} Looked for bills and bank alerts since, found none; ${rest}`,
    ],
    [
      { catchUp: { state: "done", bankAlerts: 0 } },
      `${read} Looked for bank alerts since, found none; ${rest}`,
    ],
    [
      { catchUp: { state: "done", bills: null, bankAlerts: null } },
      `${read} Looked for bills and bank alerts since; ${rest}`,
    ],
    [{ catchUp: { state: "done" } }, `${read} Nothing from then has been looked at.`],
    [
      { catchUp: { state: "stopped" } },
      `${read} Couldn't check approved senders' mail; nothing from then has been looked at.`,
    ],
    [
      { catchUp: { state: "stopped", bills: 0 } },
      `${read} Couldn't finish looking for bills; nothing else from then has been looked at.`,
    ],
    [
      { catchUp: { state: "stopped", bills: 1 } },
      `${read} Found 1 bill email but couldn't finish, so more may be missed; nothing else from then has been looked at.`,
    ],
    [
      { to: NOV_24_0942 + HOURS_5 },
      "Couldn't read accounts@ambermill.example 24 Nov, 09:42–14:42. Nothing from then has been looked at.",
    ],
    [
      { from: NOV_26_1042 - HOURS_5 * 3, to: NOV_26_1042 },
      "Couldn't read accounts@ambermill.example 25 Nov, 19:42 – 26 Nov, 10:42. Nothing from then has been looked at.",
    ],
    [
      { to: DEC_2_1042 },
      "Couldn't read accounts@ambermill.example 24 Nov – 2 Dec. Nothing from then has been looked at.",
    ],
    [
      { mailbox: undefined },
      "Couldn't read this mailbox 24–26 Nov. Nothing from then has been looked at.",
    ],
    [
      {},
      "Couldn't read accounts@ambermill.example Nov 24–26. Nothing from then has been looked at.",
      "en-US",
    ],
    [
      { from: NOV_26_1042 - HOURS_5 * 3, to: NOV_26_1042 },
      "Couldn't read accounts@ambermill.example Nov 25, 7:42 PM – Nov 26, 10:42 AM. Nothing from then has been looked at.",
      "en-US",
    ],
  ] as const)(
    "shows a blind stretch so it isn't passed off as quiet: %j",
    (overrides, title, locale: string = "en-GB") => {
      expect(
        avalonMailRuleHistoryRows(
          [
            {
              kind: "gap",
              arrivalId: "arr_gap01JDCXF",
              from: NOV_24_0942,
              to: NOV_26_1042,
              mailbox: "accounts@ambermill.example",
              ...overrides,
            },
          ],
          { now: NOW, words: { zone: "UTC", locale } },
        )[0],
      ).toEqual({ key: "arr_gap01JDCXF", title, detail: null, tone: "attention" });
    },
  );
});

describe("avalonMailRulePreviewView: which recent mail would have matched", () => {
  const preview = (overrides: Partial<AvalonMailRulePreview> = {}): AvalonMailRulePreview => ({
    matches: [
      {
        arrivalId: "arr_01JDCXG1",
        fromAddress: "orders@junipercold.example",
        receivedAt: NOV_26_1042,
        subject: "Invoice INV/26-27/004",
        state: "match",
      },
      {
        arrivalId: "arr_01JDCXG2",
        fromAddress: "orders@junipercold.example",
        receivedAt: NOV_24_0942,
        subject: null,
        state: "held_cap",
      },
      {
        arrivalId: "arr_01JDCXG3",
        fromAddress: null,
        receivedAt: null,
        subject: null,
        state: "held_unverified",
      },
    ],
    subjectCheckLimit: null,
    partial: false,
    ...overrides,
  });

  it("lists each match with what would have happened; nothing runs", () => {
    expect(avalonMailRulePreviewView(preview(), { now: NOW, words: WORDS })).toEqual({
      rows: [
        {
          key: "arr_01JDCXG1",
          title: "orders@junipercold.example",
          detail: "26 Nov, 10:42 · Invoice INV/26-27/004 · Would have run",
          tone: "ok",
        },
        {
          key: "arr_01JDCXG2",
          title: "orders@junipercold.example",
          detail: "24 Nov, 09:42 · Would have waited: monthly limit",
          tone: "attention",
        },
        {
          key: "arr_01JDCXG3",
          title: "Unknown sender",
          detail: "Would have been held: sender not verified",
          tone: "attention",
        },
      ],
      empty: null,
      note: null,
    });
  });

  it.each([
    [{ subjectCheckLimit: 200 as const }, "Subject words checked on the latest 200."],
    [
      { subjectCheckLimit: 200 as const, partial: true },
      "Subject words checked on the latest 200. Some mail may be missing.",
    ],
  ])("says how far subject words were checked: %j", (overrides, note) => {
    expect(avalonMailRulePreviewView(preview(overrides), { now: NOW, words: WORDS }).note).toBe(
      note,
    );
  });

  it("says when nothing would have matched", () => {
    expect(avalonMailRulePreviewView(preview({ matches: [] }), { now: NOW, words: WORDS })).toEqual(
      {
        rows: [],
        empty: "No mail in the last 30 days would have matched.",
        note: null,
      },
    );
  });
});

describe("avalonMailRuleRunNowAnswer", () => {
  it("shows the host's own sentence for each answer, so a later answer just works", () => {
    expect(
      avalonMailRuleRunNowAnswer({
        status: "not_yet",
        arrivalId: "arr_01JDCXG1",
        message: "Avalon Flow can't run mail rules yet. Nothing ran.",
      }),
    ).toEqual({ text: "Avalon Flow can't run mail rules yet. Nothing ran.", ran: false });
    expect(
      avalonMailRuleRunNowAnswer({
        status: "no_match",
        message: "No mail in the last 30 days matches this rule.",
      }),
    ).toEqual({ text: "No mail in the last 30 days matches this rule.", ran: false });
    // An answer a later host adds, such as a queued run.
    expect(
      avalonMailRuleRunNowAnswer({
        status: "queued",
        message: "Finance is on it; its reply comes in your chat.",
      } as never),
    ).toEqual({ text: "Finance is on it; its reply comes in your chat.", ran: true });
    expect(avalonMailRuleRunNowAnswer({ status: "queued", message: " " } as never)).toEqual({
      text: AVALON_MAIL_RULES.runNowDone,
      ran: true,
    });
  });

  it("says a queued run plainly; the host's queued answer carries ids and no sentence", () => {
    expect(
      avalonMailRuleRunNowAnswer({
        status: "queued",
        arrivalId: "arr_01JDCXG1",
        eventId: "evt_01JDCXG2",
      }),
    ).toEqual({
      text: "Queued. The agent answers in the chat where this rule's runs post.",
      ran: true,
    });
  });
});

describe("avalonMailRuleBreaks: addresses never cut, broken only after @ and .", () => {
  it.each([
    [
      "From orders@junipercold.example or tidewater.example",
      ["From orders@", "junipercold.", "example or tidewater.", "example"],
    ],
    ["Paused by an owner.", ["Paused by an owner."]],
    ["Filed it. Then tell me", ["Filed it. Then tell me"]],
  ])("%s", (text, parts) => {
    expect(avalonMailRuleBreaks(text)).toEqual(parts);
    expect(avalonMailRuleBreaks(text).join("")).toBe(text);
  });
});

describe("avalonMailRuleLimitDraft: a monthly limit typed in", () => {
  it.each([
    ["45", 45],
    [" 7 ", 7],
    ["1", 1],
    ["1000", 1000],
  ])("%j is %i", (text, cap) => {
    expect(avalonMailRuleLimitDraft(text)).toEqual({ ok: true, cap });
  });

  it.each(["", "0", "1001", "2.5", "-3", "abc", "1e3", "10 times"])("refuses %j", (text) => {
    expect(avalonMailRuleLimitDraft(text)).toEqual({
      ok: false,
      problem: "Enter a whole number from 1 to 1000.",
    });
  });
});

describe("avalonMailRuleSetLimitSend: a new limit, or the host's reason it wasn't taken", () => {
  const sending = (text: string, answer: () => AtomCommandResult<AvalonMailRule, unknown>) => {
    const sent: Array<unknown> = [];
    const outcome = avalonMailRuleSetLimitSend({
      rule: makeRule(),
      text,
      online: () => true,
      send: async (input) => {
        sent.push(input);
        return answer();
      },
    });
    return { sent, outcome };
  };

  it("sends the number and gives back the host's view of the rule", async () => {
    const changed = makeRule({ monthlyCap: 12, atLimit: true });
    const { sent, outcome } = sending("12", () => AsyncResult.success(changed));
    expect(await outcome).toEqual({ ok: true, rule: changed });
    expect(sent).toEqual([{ orgId: ORG, ruleId: RULE, monthlyCap: 12 }]);
  });

  it("sends nothing for a number out of range, or the limit it already has", async () => {
    const bad = sending("0", () => AsyncResult.success(makeRule()));
    expect(await bad.outcome).toEqual({
      ok: false,
      problem: "Enter a whole number from 1 to 1000.",
    });
    const same = sending("30", () => AsyncResult.success(makeRule()));
    expect(await same.outcome).toEqual({ ok: true, rule: makeRule() });
    expect([...bad.sent, ...same.sent]).toEqual([]);
  });

  it("keeps the old limit and says the host's reason when it refuses", async () => {
    const { outcome } = sending("12", () =>
      AsyncResult.failure(
        Cause.fail(
          new AvalonChatError({
            reason: "invalid_state",
            message: "Turn on the mail rule before running it.",
          }),
        ),
      ),
    );
    expect(await outcome).toEqual({
      ok: false,
      problem: "Turn on the mail rule before running it.",
    });
  });
});

describe("avalonMailRuleResumeSend: the viewer's own chat with the lead, then Resume", () => {
  const CHAT = "chat_01JDCXH7J9K1M3N5P7Q9R1S3T5" as AvalonChatId;
  const paused = makeRule({ state: "paused", pausedWhy: "person" });

  it("opens the chat first, then resumes with a fresh tap that makes the viewer its setter", async () => {
    const calls: Array<unknown> = [];
    const outcome = await avalonMailRuleResumeSend({
      rule: paused,
      agentId: FINANCE,
      newId: () => "tap_01JDCXJ2K4M6N8P0Q2R4S6T8V0",
      online: () => true,
      openChat: async (input) => {
        calls.push(["chat", input]);
        return AsyncResult.success({ chatId: CHAT });
      },
      resume: async (input) => {
        calls.push(["resume", input]);
        return AsyncResult.success(makeRule({ saidBy: RHEA }));
      },
    });
    expect(outcome).toEqual({ ok: true });
    expect(calls).toEqual([
      ["chat", { orgId: ORG, agentId: FINANCE }],
      [
        "resume",
        {
          orgId: ORG,
          ruleId: RULE,
          agentId: FINANCE,
          chatId: CHAT,
          tapId: "tap_01JDCXJ2K4M6N8P0Q2R4S6T8V0",
        },
      ],
    ]);
  });

  it("resumes nothing when the chat can't open, and says the host's reason", async () => {
    let resumed = false;
    const outcome = await avalonMailRuleResumeSend({
      rule: paused,
      agentId: FINANCE,
      newId: () => "tap_x",
      online: () => true,
      openChat: async () =>
        AsyncResult.failure(
          Cause.fail(
            new AvalonChatError({
              reason: "invalid_state",
              message: "Choose an active agent and your direct chat with that agent.",
            }),
          ),
        ),
      resume: async () => {
        resumed = true;
        return AsyncResult.success(makeRule());
      },
    });
    expect(resumed).toBe(false);
    expect(outcome).toEqual({
      ok: false,
      problem: "Choose an active agent and your direct chat with that agent.",
    });
  });

  it("sends nothing while offline", async () => {
    let sent = false;
    const outcome = await avalonMailRuleResumeSend({
      rule: paused,
      agentId: FINANCE,
      newId: () => "tap_x",
      online: () => false,
      openChat: async () => {
        sent = true;
        return AsyncResult.success({ chatId: CHAT });
      },
      resume: async () => AsyncResult.success(makeRule()),
    });
    expect(sent).toBe(false);
    expect(outcome).toEqual({ ok: false, problem: "You're offline. Try again when you're back." });
  });
});

describe("avalonMailRuleSettle: busy while it runs, the list read again, then any failure", () => {
  const settle = async (
    outcome: { readonly ok: true } | { readonly ok: false; readonly problem: string },
  ) => {
    const said: Array<unknown> = [];
    const done = await avalonMailRuleSettle({
      key: RULE,
      failed: AVALON_MAIL_RULES.pauseFailed,
      send: async () => {
        said.push("send");
        return outcome;
      },
      setBusy: (key) => said.push(["busy", key]),
      setProblem: (problem) => said.push(["problem", problem]),
      reload: () => said.push("reload"),
    });
    return { done, said };
  };

  it("clears the last failure, then reads the list again once it is done", async () => {
    expect(await settle({ ok: true })).toEqual({
      done: true,
      said: [["busy", RULE], ["problem", null], "send", ["busy", null], "reload"],
    });
  });

  it("says the host's reason after a refusal, or its own line when the host gave none", async () => {
    expect((await settle({ ok: false, problem: "Not yours to pause." })).said.at(-1)).toEqual([
      "problem",
      "Not yours to pause.",
    ]);
    const silent = await settle({ ok: false, problem: "" });
    expect(silent.done).toBe(false);
    expect(silent.said.slice(-2)).toEqual(["reload", ["problem", AVALON_MAIL_RULES.pauseFailed]]);
  });
});

describe("avalonMailRuleCardView: a lead's proposal card in chat", () => {
  const EXPIRES = Date.UTC(2026, 10, 28, 12, 0);
  const cardState = (
    overrides: Partial<AvalonMailRuleCardState> = {},
  ): AvalonMailRuleCardState => ({
    mailbox: { connectionId: MAILBOX, label: "Accounts" },
    lead: { agentId: FINANCE, name: "Finance" },
    match: {
      from: [{ domain: "junipercold.example" }, { address: "Billing@Bücher.example" }],
      subjectHas: ["invoice"],
      withFile: true,
      classes: null,
    },
    fromAscii: ["junipercold.example", "billing@xn--bcher-kva.example"],
    what: "File the bill under Juniper Cold Chain\nand tell me the amount.",
    monthlyCap: 30,
    contentSha256: "9f".repeat(32),
    expiresAt: EXPIRES,
    decision: { status: "proposed" },
    ...overrides,
  });
  const cardWidget = (
    state: unknown = cardState(),
    overrides: Partial<Pick<AvalonWidget, "closedAt" | "revision">> = {},
  ) =>
    ({
      orgId: ORG,
      chatId: "chat_01JDCXC8D2E4F6G8H0J2K4M6N8",
      widgetId: "wid_01JDCXK2M4P6R8T0V2X4Z6B8D0",
      messageId: "msg_01JDCXK3N5Q7S9U1W3Y5A7C9E1",
      widgetClass: "native",
      type: "mail_rule",
      revision: 1,
      state,
      source: null,
      feed: null,
      awaiting: [],
      pinnedAt: null,
      closedAt: null,
      updatedAt: "2026-11-27T12:00:00.000Z",
      ...overrides,
    }) as unknown as AvalonWidget;
  const view = (
    widget: AvalonWidget,
    options: {
      readonly nowMs?: number;
      readonly readOnly?: boolean;
      readonly viewerPersonId?: AvalonPersonId | null;
    } = {},
  ) => avalonMailRuleCardView(widget, { nowMs: NOW, words: WORDS, ...options });
  const BUTTONS = [
    { id: "turn_on", label: "Turn on", kind: "yes" },
    { id: "not_now", label: "Not now", kind: "no" },
  ];

  it("names no cap on a card proposed while the host switched limits off, and the cap otherwise", () => {
    const off = view(cardWidget(cardState({ limitsOn: false })));
    expect(off?.facts).toEqual([
      { label: "Mailbox", value: "Accounts" },
      { label: "Agent", value: "Finance" },
    ]);
    for (const on of [{}, { limitsOn: true }])
      expect(view(cardWidget(cardState(on)))?.facts.at(-1)).toEqual({
        label: "Monthly limit",
        value: "Runs at most 30 times a month",
      });
  });

  it("shows the mailbox, the match in plain words, the lead, the limit and the words whole", () => {
    expect(view(cardWidget())).toEqual({
      orgId: ORG,
      widgetId: "wid_01JDCXK2M4P6R8T0V2X4Z6B8D0",
      revision: 1,
      connectionId: MAILBOX,
      eyebrow: "Mail rule",
      title:
        "From junipercold.example or Billing@Bücher.example (billing@xn--bcher-kva.example), subject has “invoice”, with a file",
      facts: [
        { label: "Mailbox", value: "Accounts" },
        { label: "Agent", value: "Finance" },
        { label: "Monthly limit", value: "Runs at most 30 times a month" },
      ],
      whatLabel: "What the agent is asked to do",
      what: "File the bill under Juniper Cold Chain\nand tell me the amount.",
      status: null,
      actions: BUTTONS,
      accessibilityLabel:
        "Mail rule: From junipercold.example or Billing@Bücher.example (billing@xn--bcher-kva.example), subject has “invoice”, with a file. Mailbox: Accounts. Agent: Finance. Monthly limit: Runs at most 30 times a month. What the agent is asked to do: File the bill under Juniper Cold Chain and tell me the amount.",
    });
  });

  it("shows the IDNA spelling the host sent, not one this device works out", () => {
    const card = view(
      cardWidget(
        cardState({
          match: {
            from: [{ domain: "bücher.example" }],
            subjectHas: [],
            withFile: null,
            classes: null,
          },
          fromAscii: ["xn--bcher-kva.example"],
        }),
      ),
    );
    expect(card?.title).toBe("From bücher.example (xn--bcher-kva.example)");
    const odd = view(
      cardWidget(
        cardState({
          match: {
            from: [{ domain: "bücher.example" }],
            subjectHas: [],
            withFile: null,
            classes: null,
          },
          fromAscii: ["xn--host-spelling.example"],
        }),
      ),
    );
    expect(odd?.title).toBe("From bücher.example (xn--host-spelling.example)");
  });

  it("keeps a long instruction whole and makes hidden characters visible", () => {
    const what = `${"Check the bill against the purchase order and ".repeat(40)}tell me.`;
    expect(view(cardWidget(cardState({ what })))?.what).toBe(what);
    const sneaky = view(
      cardWidget(
        cardState({
          what: "Reply that we got it\u202E.lla ti dnes\u200B\r\nthen file it.",
          match: { from: [], subjectHas: ["inv\u200Boice"], withFile: null, classes: null },
          fromAscii: [],
        }),
      ),
    );
    expect(sneaky?.what).toBe("Reply that we got it[U+202E].lla ti dnes[U+200B]\nthen file it.");
    expect(sneaky?.title).toBe("Subject has “inv[U+200B]oice”");
  });

  it.each([
    ["whoever may write in the chat it was drawn in (the host decides)", {}, BUTTONS],
    ["a viewer who may only read the chat", { readOnly: true }, []],
  ] as const)("offers Turn on and Not now to %s", (_who, options, actions) => {
    expect(view(cardWidget(), options)?.actions).toEqual(actions);
  });

  it.each([
    [
      "turned on, with when (older card without by)",
      cardWidget(cardState({ decision: { status: "on", ruleId: RULE } }), {
        closedAt: "2026-11-27T09:15:00.000Z",
        revision: 2,
      }),
      { viewerPersonId: RHEA },
      "Turned on 27 Nov, 09:15.",
    ],
    [
      "turned on by another person, with when",
      cardWidget(
        cardState({
          decision: {
            status: "on",
            ruleId: RULE,
            by: { personId: RHEA, name: "Rhea Kapoor" },
          },
        }),
        { closedAt: "2026-11-27T09:15:00.000Z", revision: 2 },
      ),
      { viewerPersonId: MEERA },
      "Turned on by Rhea Kapoor 27 Nov, 09:15.",
    ],
    [
      "turned on by the viewer, with when",
      cardWidget(
        cardState({
          decision: {
            status: "on",
            ruleId: RULE,
            by: { personId: RHEA, name: "Rhea Kapoor" },
          },
        }),
        { closedAt: "2026-11-27T09:15:00.000Z", revision: 2 },
      ),
      { viewerPersonId: RHEA },
      "Turned on by you 27 Nov, 09:15.",
    ],
    [
      "turned on by the viewer, without closedAt",
      cardWidget(
        cardState({
          decision: {
            status: "on",
            ruleId: RULE,
            by: { personId: RHEA, name: "Rhea Kapoor" },
          },
        }),
        { closedAt: null, revision: 2 },
      ),
      { viewerPersonId: RHEA },
      "Turned on by you.",
    ],
    [
      "turned on by another person, then removed",
      cardWidget(
        cardState({
          decision: {
            status: "on",
            ruleId: RULE,
            by: { personId: RHEA, name: "Rhea Kapoor" },
            removedAt: "2026-11-28T08:00:00.000Z",
          },
        }),
        { closedAt: "2026-11-27T09:15:00.000Z", revision: 3 },
      ),
      { viewerPersonId: MEERA },
      "Turned on by Rhea Kapoor 27 Nov, 09:15. Removed 28 Nov, 08:00, so it no longer runs.",
    ],
    [
      "turned on by the viewer, then removed",
      cardWidget(
        cardState({
          decision: {
            status: "on",
            ruleId: RULE,
            by: { personId: RHEA, name: "Rhea Kapoor" },
            removedAt: "2026-11-28T08:00:00.000Z",
          },
        }),
        { closedAt: "2026-11-27T09:15:00.000Z", revision: 3 },
      ),
      { viewerPersonId: RHEA },
      "Turned on by you 27 Nov, 09:15. Removed 28 Nov, 08:00, so it no longer runs.",
    ],
    [
      "turned on (older card without by), then removed",
      cardWidget(
        cardState({
          decision: { status: "on", ruleId: RULE, removedAt: "2026-11-28T08:00:00.000Z" },
        }),
        { closedAt: "2026-11-27T09:15:00.000Z", revision: 3 },
      ),
      {},
      "Turned on 27 Nov, 09:15. Removed 28 Nov, 08:00, so it no longer runs.",
    ],
    [
      "not now, with when",
      cardWidget(cardState({ decision: { status: "dismissed" } }), {
        closedAt: "2026-11-27T09:15:00.000Z",
        revision: 2,
      }),
      {},
      "Not now was tapped 27 Nov, 09:15, so nothing was turned on.",
    ],
    [
      "expired without an answer",
      cardWidget(cardState({ expiresAt: NOW })),
      {},
      "This card expired, so nothing was turned on. Ask the agent for a new one.",
    ],
    [
      "closed without an answer",
      cardWidget(cardState(), { closedAt: "2026-11-27T09:15:00.000Z" }),
      {},
      "This card closed, so nothing was turned on.",
    ],
    [
      "replaced by a newer card",
      cardWidget(cardState({ decision: { status: "replaced" } }), {
        closedAt: "2026-11-27T09:15:00.000Z",
        revision: 2,
      }),
      {},
      "A newer card replaced this one, so nothing was turned on.",
    ],
  ] as const)("settles %s, with no buttons", (_state, widget, options, status) => {
    const card = view(widget, options);
    expect(card?.status).toBe(status);
    expect(card?.actions).toEqual([]);
    expect(card?.accessibilityLabel.endsWith(status)).toBe(true);
  });

  it("draws nothing from a state it can't read", () => {
    expect(view(cardWidget({ ...cardState(), what: "" }))).toBeNull();
    expect(view(cardWidget({ mailbox: "Accounts" }))).toBeNull();
  });

  it("names the Settings lists to read again once a rule is turned on", () => {
    const card = view(cardWidget());
    expect(card === null ? [] : avalonMailRuleListsAfterTurnOn(card)).toEqual([
      { orgId: ORG, connectionId: MAILBOX },
      { orgId: ORG },
    ]);
  });
});

describe("createAvalonMailRuleCardActions: a tap posts once, through the card's action queue", () => {
  type Reply = { ok: true } | { ok: false; cause: unknown };
  const CARD = {
    widgetId: "wid_01JDCXK2M4P6R8T0V2X4Z6B8D0",
    revision: 3,
  } as const;
  const setup = (respond: (call: number) => Promise<Reply>) => {
    const posted: AvalonWidgetsActInput[] = [];
    const turnedOn: string[] = [];
    let id = 0;
    const act = createAvalonMailRuleCardActions({
      newId: () => `client-${++id}`,
      post: (input) => {
        posted.push(input);
        return respond(posted.length);
      },
      onTurnedOn: () => turnedOn.push("lists"),
    });
    return { posted, turnedOn, act };
  };
  const ok = () => Promise.resolve({ ok: true } as const);
  const dropped = () => Promise.reject(new Error("socket hang up ECONNRESET"));
  const refused = (reason: "widget_changed" | "not_allowed" | "invalid_state", message: string) =>
    Promise.resolve({ ok: false, cause: new AvalonChatError({ reason, message }) } as const);

  it.each(["turn_on", "not_now"] as const)(
    "%s posts one action with no value",
    async (actionId) => {
      const { posted, turnedOn, act } = setup(ok);
      expect(await act(CARD as never, actionId)).toEqual({
        revision: 3,
        notice: null,
        holding: true,
      });
      expect(posted).toEqual([{ ...CARD, actionId, clientActionId: "client-1" }]);
      expect(turnedOn).toEqual(actionId === "turn_on" ? ["lists"] : []);
    },
  );

  it("posts a double tap once, Turn on and Not now together included", async () => {
    let release: (value: { ok: true }) => void = () => undefined;
    const { posted, act } = setup(() => new Promise((resolve) => (release = resolve)));
    const first = act(CARD as never, "turn_on");
    expect(await act(CARD as never, "turn_on")).toBeNull();
    expect(await act(CARD as never, "not_now")).toBeNull();
    release({ ok: true });
    await first;
    expect(posted).toHaveLength(1);
  });

  it("retries a dropped send with the same id, so the host takes it once", async () => {
    const replies = [dropped, ok];
    const { posted, turnedOn, act } = setup((call) => replies[call - 1]!());
    const failed = await act(CARD as never, "turn_on");
    expect(failed?.notice?.kind).toBe("error");
    expect(failed?.holding).toBe(false);
    expect(turnedOn).toEqual([]);
    await act(CARD as never, "turn_on");
    expect(posted.map((input) => input.clientActionId)).toEqual(["client-1", "client-1"]);
    expect(turnedOn).toEqual(["lists"]);
  });

  it.each([
    [
      "widget_changed",
      "This mail rule card no longer matches what Avalon Flow showed, so nothing was turned on.",
      { kind: "stale", holding: true },
    ],
    [
      "widget_changed",
      "This mail rule card has expired, so ask for a new one.",
      { kind: "stale", holding: true },
    ],
    [
      "not_allowed",
      "Only an owner can answer this mail rule card.",
      { kind: "error", holding: false },
    ],
    [
      "invalid_state",
      "This company mailbox is no longer connected.",
      { kind: "error", holding: false },
    ],
  ] as const)(
    "a %s refusal says the host's sentence verbatim: %s",
    async (reason, message, shown) => {
      const { turnedOn, act } = setup(() => refused(reason, message));
      expect(await act(CARD as never, "turn_on")).toEqual({
        revision: 3,
        notice: { kind: shown.kind, text: message },
        holding: shown.holding,
      });
      expect(turnedOn).toEqual([]);
    },
  );
});

describe("avalonMailRuleList: every mailbox's rules as one list", () => {
  const rules = [
    makeRule({ ruleId: "r1", state: "on", what: "Draft a reply with the press kit" }),
    makeRule({ ruleId: "r2", state: "paused" }),
    makeRule({ ruleId: "r3", state: "proposed" }),
    makeRule({ ruleId: "r4", state: "on", connectionId: "box_2" }),
  ];
  const ids = (list: ReadonlyArray<AvalonMailRule>) => list.map((rule) => rule.ruleId);
  const mailboxName = (id: string) =>
    id === "box_2" ? "press@studio.example" : "hello@studio.example";

  it("puts what waits first, and keeps a paused rule in its place among the rest", () => {
    const list = avalonMailRuleList(rules, { query: "", leads: LEADS, mailboxName });
    expect([ids(list.waiting), ids(list.rules), list.shown]).toEqual([
      ["r3"],
      ["r1", "r2", "r4"],
      4,
    ]);
  });

  it("keeps only rules with every typed word, in what they ask or their mailbox", () => {
    expect(
      ids(avalonMailRuleList(rules, { query: "PRESS kit", leads: LEADS, mailboxName }).rules),
    ).toEqual(["r1"]);
    const byMailbox = avalonMailRuleList(rules, { query: "press@", leads: LEADS, mailboxName });
    expect([ids(byMailbox.rules), byMailbox.shown]).toEqual([["r4"], 1]);
  });
});

describe("a rule's row: one switch, and why it is off when nobody here switched it", () => {
  const row = (overrides: Partial<AvalonMailRule>, may = true) => {
    const rule = makeRule(overrides);
    const actions = {
      pause: may && rule.state === "on",
      resume: may && rule.state === "paused",
      update: may,
      remove: may,
    };
    return [
      avalonMailRuleSwitch(actions),
      avalonMailRuleRowNote(rule, avalonMailRuleState(rule, { leads: LEADS }), actions),
    ];
  };

  it("switches what may be paused or resumed, and nothing else", () => {
    expect(row({})).toEqual([{ on: true }, null]);
    expect(row({ state: "paused", pausedWhy: "person" })).toEqual([{ on: false }, null]);
    expect(row({ state: "proposed" })).toEqual([null, null]);
    expect(row({}, false)).toEqual([null, null]);
  });

  it("says why Avalon paused it, and what is wrong only to someone who can fix it", () => {
    expect(row({ state: "paused", pausedWhy: "mailbox" })[1]).toBe(
      "Paused because this mailbox was disconnected.",
    );
    expect(row({ setterDemoted: true, setterName: "Meera" })[1]).toMatch(/^Held: Meera/);
    expect(row({ wordingChanged: true })[1]).toMatch(/changed outside/);
    expect(row({ wordingChanged: true }, false)[1]).toBeNull();
  });
});
