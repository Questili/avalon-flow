// oxlint-disable effecttsgo/global-date -- Fixtures build times relative to a fixed clock.
import {
  DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION,
  AvalonAgentId,
  AvalonPersonId,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonAgentRowLine,
  avalonBackgroundModel,
  avalonChatReadOnlyLine,
  avalonDomainLabel,
  avalonDomainSlug,
  avalonLeadAccounts,
  avalonLeadCreateModel,
  avalonLeadFormModel,
  avalonLeadChanges,
  avalonLeadDraftCheck,
  avalonLeadDraftOf,
  avalonLeadModelName,
  avalonLeadNoModel,
  avalonLeadStartingModel,
  avalonLeadTrackingDetail,
  avalonOtherProviderAgentsSwitch,
  avalonWorkingAgents,
} from "./avalonLeadPresentation.ts";

describe("lead domains", () => {
  it.each([
    ["Chief of staff", "chief-of-staff"],
    ["  Growth & marketing ", "growth-marketing"],
    ["2026 hiring", "hiring"],
    ["Ops!", "ops"],
    ["R&D / Labs", "r-d-labs"],
    ["Café ops", "cafe-ops"],
    ["x".repeat(60), "x".repeat(40)],
    [`${"a".repeat(39)} b`, "a".repeat(39)],
  ])("turns %j into the slug %j", (typed, slug) => {
    expect(avalonDomainSlug(typed)).toBe(slug);
  });

  it.each(["", "   ", "123", "—"])("has no slug for %j", (typed) => {
    expect(avalonDomainSlug(typed)).toBeNull();
  });

  it("says what an agent does in its list row, never its name again or its charter", () => {
    const lead = { name: "Finance", domain: "finance", intro: "", roleTags: [] };
    expect(avalonAgentRowLine(lead)).toBeNull();
    expect(avalonAgentRowLine({ ...lead, name: "Chief of staff", domain: "chief" })).toBeNull();
    expect(avalonAgentRowLine({ ...lead, name: "Asha" })).toBe("Finance");
    expect(avalonAgentRowLine({ ...lead, roleTags: ["billing", "payroll"] })).toBe(
      "billing, payroll",
    );
    expect(
      avalonAgentRowLine({ ...lead, intro: " Ask me about invoices. ", roleTags: ["billing"] }),
    ).toBe("Ask me about invoices.");
  });

  it("reads a slug back as words that make the same slug", () => {
    expect(avalonDomainLabel("chief-of-staff")).toBe("Chief of staff");
    expect(avalonDomainSlug(avalonDomainLabel("chief-of-staff"))).toBe("chief-of-staff");
  });
});

describe("lead draft", () => {
  const profile = { name: "Growth", domain: "growth", charter: "Grow signups.", intro: "" };

  it("names the first field to fix", () => {
    expect(
      avalonLeadDraftCheck({ name: " ", area: "growth", charter: "", intro: "" }),
    ).toMatchObject({
      ok: false,
      field: "name",
    });
    expect(
      avalonLeadDraftCheck({ name: "Growth", area: "42", charter: "", intro: "" }),
    ).toMatchObject({
      ok: false,
      field: "area",
    });
    expect(
      avalonLeadDraftCheck({
        name: "Growth",
        area: "growth",
        charter: "x".repeat(1_001),
        intro: "",
      }),
    ).toMatchObject({ ok: false, field: "charter" });
    expect(
      avalonLeadDraftCheck({ name: "Growth", area: "growth", charter: "", intro: "x".repeat(201) }),
    ).toMatchObject({ ok: false, field: "intro" });
  });

  it("takes a blank area from the name", () => {
    expect(
      avalonLeadDraftCheck({ name: "Hiring lead", area: " ", charter: "", intro: "" }),
    ).toMatchObject({
      ok: true,
      domain: "hiring-lead",
    });
    expect(avalonLeadDraftCheck({ name: "招聘", area: "", charter: "", intro: "" })).toMatchObject({
      ok: false,
      field: "area",
    });
  });

  it("trims what it sends", () => {
    expect(
      avalonLeadDraftCheck({
        name: " Growth ",
        area: "Growth",
        charter: " Grow. ",
        intro: " Asks about growth. ",
      }),
    ).toEqual({
      ok: true,
      name: "Growth",
      domain: "growth",
      charter: "Grow.",
      intro: "Asks about growth.",
    });
  });

  it("sends only what changed", () => {
    const same = avalonLeadDraftCheck(avalonLeadDraftOf(profile));
    if (!same.ok) throw new Error("expected a valid draft");
    expect(avalonLeadChanges(profile, same)).toBeNull();
    const edited = avalonLeadDraftCheck({
      ...avalonLeadDraftOf(profile),
      charter: "Grow revenue.",
    });
    if (!edited.ok) throw new Error("expected a valid draft");
    expect(avalonLeadChanges(profile, edited)).toEqual({ charter: "Grow revenue." });
    // A host that predates the teammate intro sends none: unset reads as empty, not as a change.
    const { intro: _intro, ...older } = profile;
    expect(avalonLeadChanges(older, same)).toBeNull();
    const introduced = avalonLeadDraftCheck({
      ...avalonLeadDraftOf(older),
      intro: "Asks about growth.",
    });
    if (!introduced.ok) throw new Error("expected a valid draft");
    expect(avalonLeadChanges(older, introduced)).toEqual({ intro: "Asks about growth." });
  });
});

describe("what a lead has in hand", () => {
  it("adds the due time when there is one", () => {
    expect(avalonLeadTrackingDetail({ kind: "work" })).toBe("Working on it now");
    expect(avalonLeadTrackingDetail({ kind: "scheduled" })).toBeNull();
    expect(
      avalonLeadTrackingDetail({ kind: "reminder", dueAt: "2026-11-13T09:00:00.000Z" }, "UTC"),
    ).toBe("Reminder, Fri, Nov 13, 9:00 AM");
    // K227: a due day is the day alone, never its end-of-day time.
    const day = { kind: "work", dueAt: "2026-11-27T23:59:59.999Z", dueAllDay: true } as const;
    expect(avalonLeadTrackingDetail(day, "UTC", new Date("2026-11-18T09:00:00.000Z"))).toBe(
      "Working on it now, due Fri, Nov 27",
    );
    // Given no zone, the company's from `names`, never this device's: Friday in Honolulu.
    const honolulu = { people: new Map(), agents: new Map(), me: null, zone: "Pacific/Honolulu" };
    const friday = { ...day, dueAt: "2026-11-28T09:59:59.999Z" };
    expect(
      avalonLeadTrackingDetail(friday, undefined, new Date("2026-11-18T09:00:00.000Z"), honolulu),
    ).toBe("Working on it now, due Fri, Nov 27");
  });

  it("says a waiting task is waiting, as the Tasks list does, never that it is under way", () => {
    const names = {
      people: new Map([["ambermill-rhea", "Rhea"]]),
      agents: new Map(),
      me: AvalonPersonId.make("ambermill-rhea"),
      zone: "UTC",
    };
    const waiting = {
      kind: "work",
      dueAt: "2026-11-19T23:59:59.999Z",
      dueAllDay: true,
      state: "waiting",
      waitingOn: { _tag: "person", personId: AvalonPersonId.make("ambermill-rhea") },
    } as const;
    const now = new Date("2026-11-18T09:00:00.000Z");
    expect(avalonLeadTrackingDetail(waiting, "UTC", now, names)).toBe(
      "Waiting on you, due tomorrow",
    );
    expect(avalonLeadTrackingDetail(waiting, "UTC", now)).toBe("Waiting, due tomorrow");
    expect(avalonLeadTrackingDetail({ ...waiting, state: "doing" }, "UTC", now, names)).toBe(
      "Working on it now, due tomorrow",
    );
    expect(avalonLeadTrackingDetail({ kind: "work", state: "open" })).toBe("Working on it now");
  });
});

describe("lead model", () => {
  const providers = [
    { models: [{ slug: "gpt-5.1-codex", name: "GPT-5.1 Codex" }] },
    { models: [{ slug: "claude-opus-4-6", name: "Claude Opus 4.6", aliases: ["opus"] }] },
  ];

  it("names a lead's model the way the model picker does, never by its raw id", () => {
    expect(avalonLeadModelName("claude-opus-4-6", providers)).toBe("Claude Opus 4.6");
    expect(avalonLeadModelName("opus", providers)).toBe("Claude Opus 4.6");
    // A model no provider lists yet, or providers that haven't loaded.
    expect(avalonLeadModelName("claude-sonnet-4-5", providers)).toBe("Claude Sonnet 4.5");
    expect(avalonLeadModelName("claude-opus-4-6", undefined)).toBe("Claude Opus 4.6");
  });
});

describe("a first agent's model", () => {
  const claude = ProviderInstanceId.make("claudeAgent");
  const model = (slug: string) => ({ instanceId: claude, model: slug });

  const account = {
    instanceId: claude,
    driver: ProviderDriverKind.make(claude),
    installed: true,
    enabled: true,
    status: "ready",
    auth: { status: "authenticated" },
  } as const;

  it("offers only signed-in instances, even for two accounts on one provider", () => {
    const out = { ...account, auth: { status: "unauthenticated" } } as const;
    const other = { ...account, instanceId: ProviderInstanceId.make("other") };
    expect(avalonLeadAccounts([account], false)).toEqual({
      signedIn: new Set([claude]),
      checking: false,
    });
    expect(avalonLeadAccounts([out], false)).toEqual({ signedIn: new Set(), checking: false });
    expect(avalonLeadAccounts([out, other], false).signedIn).toEqual(new Set([other.instanceId]));
  });

  it("waits for the snapshot and the first check, but not a provider that is off", () => {
    const unknown = { ...account, auth: { status: "unknown" } } as const;
    const waiting = { signedIn: new Set(), checking: true };
    expect(avalonLeadAccounts(null, false)).toEqual(waiting);
    expect(avalonLeadAccounts([unknown], false)).toEqual(waiting);
    expect(
      avalonLeadAccounts([{ ...unknown, installed: false, status: "warning" }], false),
    ).toEqual(waiting);
    const none = { signedIn: new Set(), checking: false };
    expect(avalonLeadAccounts([], false)).toEqual(none);
    expect(avalonLeadAccounts([{ ...account, enabled: false }], false)).toEqual(none);
    expect(avalonLeadAccounts([{ ...unknown, enabled: false }], false)).toEqual(none);
    expect(avalonLeadAccounts([{ ...account, availability: "unavailable" }], false)).toEqual(none);
  });

  it("drops a signed-out default or pick, even if a signed-in account offers the same model", () => {
    const pick = model("shared");
    const other = { ...pick, instanceId: ProviderInstanceId.make("other") };
    const unchanged = (selection: typeof pick) => selection;
    expect(avalonLeadFormModel([], pick, unchanged)).toBeNull();
    expect(avalonLeadFormModel([other], pick, unchanged)).toEqual(other);
    expect(avalonLeadFormModel([other, pick], pick, unchanged)).toEqual(pick);
  });

  it("names a new agent's model only when picked, first, or the host's default can't run", () => {
    const usual = model("usual");
    const other = { ...usual, instanceId: ProviderInstanceId.make("other") };
    const later = { firstAgent: false, picked: false };
    expect(avalonLeadCreateModel({ ...later, model: usual, hostDefault: usual })).toBeUndefined();
    expect(avalonLeadCreateModel({ ...later, model: other, hostDefault: usual })).toEqual(other);
    expect(
      avalonLeadCreateModel({ ...later, model: other, hostDefault: undefined }),
    ).toBeUndefined();
    expect(avalonLeadCreateModel({ ...later, model: other, hostDefault: null })).toBeUndefined();
    expect(avalonLeadCreateModel({ ...later, model: null, hostDefault: usual })).toBeUndefined();
    expect(
      avalonLeadCreateModel({ ...later, picked: true, model: usual, hostDefault: usual }),
    ).toEqual(usual);
    expect(
      avalonLeadCreateModel({
        firstAgent: true,
        picked: false,
        model: usual,
        hostDefault: undefined,
      }),
    ).toEqual(usual);
  });

  it("starts on the strongest offered", () => {
    expect(
      avalonLeadStartingModel([
        model("claude-sonnet-4-5"),
        model("claude-haiku-4-5"),
        model("claude-opus-4-6"),
      ]),
    ).toEqual(model("claude-opus-4-6"));
    expect(avalonLeadStartingModel([model("claude-custom")])).toEqual(model("claude-custom"));
    expect(avalonLeadStartingModel([])).toBeNull();
  });

  it("with none offered, offers sign-in only to a session that may sign an AI account in", () => {
    expect(avalonLeadNoModel(true)).toEqual({
      detail:
        "No AI account is signed in on Avalon Flow's computer yet. Sign one in and come back.",
      signIn: "Sign in to an AI account",
    });
    // A co-owner joined by invite runs the company but not the computer's AI accounts.
    expect(avalonLeadNoModel(false)).toEqual({
      detail:
        "No AI account is signed in on Avalon Flow's computer yet. Ask the owner to sign one in.",
      signIn: null,
    });
  });

  it("gates and patches the non-Claude agents switch from settings, write scope and policy", () => {
    expect(avalonOtherProviderAgentsSwitch(null, true)).toBeNull();
    expect(
      avalonOtherProviderAgentsSwitch({ settings: { avalonNonClaudeAgents: false } }, false),
    ).toBeNull();
    const open = avalonOtherProviderAgentsSwitch(
      { settings: { avalonNonClaudeAgents: false } },
      true,
    );
    expect(open).toMatchObject({ checked: false, managed: false, organization: undefined });
    expect(open?.patch(true)).toEqual({ avalonNonClaudeAgents: true });
    expect(
      avalonOtherProviderAgentsSwitch(
        {
          settings: { avalonNonClaudeAgents: true },
          managedPolicy: {
            organization: "Tidewater Freight",
            lockedSettings: ["avalonNonClaudeAgents"],
          },
        },
        true,
      ),
    ).toMatchObject({ checked: true, managed: true, organization: "Tidewater Freight" });
  });
});

describe("avalonWorkingAgents", () => {
  const row = (working: boolean | undefined, ...agents: ReadonlyArray<string>) => ({
    ...(working === undefined ? {} : { working }),
    members: [
      { principal: { _tag: "person" as const, personId: AvalonPersonId.make("owner") } },
      ...agents.map((agentId) => ({
        principal: { _tag: "agent" as const, agentId: AvalonAgentId.make(agentId) },
      })),
    ],
  });

  it.each([
    ["a direct chat with it is working", [row(true, "finance")], [], ["finance"]],
    ["its turn ended: the row says so", [row(false, "finance")], [], []],
    ["a host without the flag", [row(undefined, "finance")], [], []],
    ["another agent's chat is working", [row(true, "chief"), row(false, "finance")], [], ["chief"]],
    // A group's row names only the viewer, so it can't say which agent is on a run.
    ["a working group names nobody", [row(true)], [], []],
    // The leads list says which agents are on a run, reread when a group's flag flips.
    ["a group it works in", [row(true), row(false, "finance")], ["finance"], ["finance"]],
    ["a group's turn ended", [row(false), row(false, "finance")], ["finance"], []],
    ["a stale lead flag with no group working", [row(false, "finance")], ["finance"], []],
  ] as const)("%s", (_, chats, leads, working) => {
    const listed = leads.map((agentId) => ({
      agentId: AvalonAgentId.make(agentId),
      working: true,
    }));
    expect([...avalonWorkingAgents(chats, listed)]).toEqual(working);
  });

  it("knows nobody is working before the chat list has loaded", () => {
    expect(avalonWorkingAgents(null).size).toBe(0);
  });
});

describe("avalonChatReadOnlyLine", () => {
  it("names the agent, or the person in a chat between two people", () => {
    expect(avalonChatReadOnlyLine({ kind: "agent", name: "Finance" })).toBe(
      "You can read this chat, but you can no longer message Finance.",
    );
    expect(avalonChatReadOnlyLine({ kind: "agent", name: null })).toBe(
      "You can read this chat, but you can no longer message this agent.",
    );
    expect(avalonChatReadOnlyLine({ kind: "person", name: "Zoya Sheikh" })).toBe(
      "You can read this chat, but you and Zoya Sheikh can no longer message each other.",
    );
    expect(avalonChatReadOnlyLine({ kind: "person", name: null })).toBe(
      "You can read this chat, but you two can no longer message each other.",
    );
    // Opening a chat with them says it too (`avalonPeopleChatProblem`).
    expect(avalonChatReadOnlyLine({ kind: "person", name: "Arjun Rao", gone: true })).toBe(
      "That person is no longer on the team.",
    );
  });
});

describe("background checks model", () => {
  const chosen = { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6.2-sol" };
  const offered = [DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION, chosen];
  it.each([
    [
      "absent",
      undefined,
      offered,
      { kind: "default", selection: DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION, runs: true },
    ],
    ["chosen", chosen, offered, { kind: "chosen", selection: chosen, runs: true }],
    ["each agent's own", null, offered, { kind: "each" }],
    [
      "chosen, not offered",
      chosen,
      [DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION],
      { kind: "chosen", selection: chosen, runs: false },
    ],
    [
      "default, not offered",
      undefined,
      [chosen],
      { kind: "default", selection: DEFAULT_AVALON_BACKGROUND_MODEL_SELECTION, runs: false },
    ],
    ["models not loaded yet", chosen, null, { kind: "chosen", selection: chosen, runs: true }],
  ] as const)("reads the setting when %s", (_label, setting, list, expected) => {
    expect(avalonBackgroundModel(setting, list)).toEqual(expected);
  });
});
