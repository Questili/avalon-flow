// oxlint-disable effecttsgo/global-date -- Fixtures read change lines against a fixed day.
import type { AvalonAgentChange } from "@t3tools/contracts/avalonLead";
import { AvalonRecordKey } from "@t3tools/contracts/avalonWork";
import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  avalonAdviseEffort,
  AVALON_AGENT_CHANGES,
  avalonAgentChangeLine,
  avalonAgentChangeOffer,
  avalonAgentPageCan,
  avalonAgentPageFolds,
  avalonAgentReadyCharacterLine,
  avalonAgentUsageLine,
  avalonEffortOffAdvice,
  avalonWithMediumEffort,
} from "./avalonAgentPage.ts";

describe("avalonAgentPageCan", () => {
  it.each([
    ["owner", { access: "owner" as const }, "full", true],
    ["co-owner", { access: "co_owner" as const }, "full", true],
    ["member", { access: "member" as const }, "short", false],
    ["not yet known", { access: undefined }, "unknown", false],
    ["named no kind by the host", { access: null }, "short", false],
  ])("%s", (_who, viewer, card, edits) => {
    const can = avalonAgentPageCan(viewer);
    expect(can.card).toBe(card);
    for (const what of ["edit", "model", "character", "access", "pause", "remove"] as const)
      expect(can[what]).toBe(edits);
  });
});

describe("avalonAgentPageFolds", () => {
  const playbook = { key: AvalonRecordKey.make("D-1"), title: "Winning customers" };
  const account = { label: "Mail", account: "rhea@ambermill.test", paused: false };
  it("folds recent changes under Advanced, leaving check-ins, reach and playbooks in the main view", () => {
    const folds = avalonAgentPageFolds(
      { connections: [account, account], playbooks: [playbook], changed: [] },
      1,
    );
    expect(folds.map((fold) => [fold.id, fold.summary])).toEqual([["changed", "None"]]);
  });
  it("drops changes an older host doesn't send", () => {
    const folds = avalonAgentPageFolds({ connections: [], playbooks: [] }, null);
    expect(folds).toEqual([]);
  });
});

describe("avalonAgentReadyCharacterLine", () => {
  it.each([
    [
      { name: "Growth", area: "" },
      "Avalon Flow gives Growth a ready-made sales character; change it on your computer.",
    ],
    [
      { name: "Social", area: "" },
      "Avalon Flow gives Social a ready-made social media character; change it on your computer.",
    ],
    [
      { name: "Mira", area: "Marketing" },
      "Avalon Flow gives Mira a ready-made sales character; change it on your computer.",
    ],
    [
      { name: "Chief of staff", area: "Chief of staff" },
      "Avalon Flow gives Chief of staff a ready-made chief of staff character; change it on your computer.",
    ],
    [{ name: "Hiring", area: "" }, null],
    [{ name: "", area: "" }, null],
  ])("%o", (draft, line) => {
    expect(avalonAgentReadyCharacterLine(draft)).toBe(line);
  });
});

describe("avalonAgentUsageLine", () => {
  it.each([
    [{ turns: 0, tokens: 0 }, "No replies yet this month."],
    [{ turns: 1, tokens: 900 }, "1 reply this month."],
    [{ turns: 3, tokens: 0 }, "3 replies this month."],
    [{ turns: 12, tokens: 1_240_000 }, "12 replies this month."],
    [{ turns: 40, tokens: 1_000_000 }, "40 replies this month."],
  ])("%j", (used, line) => {
    expect(avalonAgentUsageLine(used as never)).toBe(line);
  });
});

describe("Avalon's effort advice", () => {
  // Any provider's reasoning control: Codex calls it reasoningEffort, Claude effort.
  const reasoning: ProviderOptionDescriptor = {
    id: "reasoningEffort",
    label: "Reasoning",
    type: "select",
    options: ["low", "medium", "high", "xhigh"].map((id) => ({
      id,
      label: id,
      ...(id === "high" ? { isDefault: true } : {}),
    })),
  };
  const models = [{ slug: "invented-model", capabilities: { optionDescriptors: [reasoning] } }];
  const at = (effort?: string) => ({
    instanceId: ProviderInstanceId.make("invented"),
    model: "invented-model",
    ...(effort === undefined ? {} : { options: [{ id: "reasoningEffort", value: effort }] }),
  });

  it("lists Medium and High first, marked, and keeps every other level selectable", () => {
    const advised = avalonAdviseEffort(reasoning);
    expect(advised.type === "select" ? advised.options : []).toEqual([
      { id: "medium", label: "medium", description: "Recommended" },
      { id: "high", label: "high", isDefault: true, description: "Recommended" },
      { id: "low", label: "low" },
      { id: "xhigh", label: "xhigh" },
    ]);
  });

  it.each([
    ["low", true],
    ["medium", false],
    ["high", false],
    ["xhigh", true],
    [undefined, false],
  ])("flags %s: %s", (effort, off) => {
    expect(avalonEffortOffAdvice(at(effort), models)).toBe(off);
  });

  it("starts a freshly picked model at Medium, and leaves a chosen effort alone", () => {
    expect(avalonWithMediumEffort(at(), models)).toEqual(at("medium"));
    expect(avalonWithMediumEffort(at("xhigh"), models)).toEqual(at("xhigh"));
    expect(avalonWithMediumEffort(at(), [])).toEqual(at());
  });
});

describe("avalonAgentChangeLine and avalonAgentChangeOffer", () => {
  const change = (over: Partial<AvalonAgentChange>): AvalonAgentChange => ({
    seq: 1,
    at: "2026-11-17T10:00:00.000Z",
    key: AvalonRecordKey.make("D-3"),
    title: "Invented chase notes",
    registerId: "docs",
    kind: "linked",
    fields: [{ field: "record", from: null, to: "rec-9" }],
    undo: false,
    since: false,
    ...over,
  });
  const end = { key: AvalonRecordKey.make("W-8"), title: "Invented harbour invoice" };
  const C = AVALON_AGENT_CHANGES;
  it.each([
    [
      "a live link names its other end",
      { linkedTo: end, undo: true },
      "Linked Invented chase notes to Invented harbour invoice",
      { kind: "undo", done: C.linkUndone },
    ],
    [
      "a removed link says so",
      { linkedTo: end, undone: true },
      "Linked Invented chase notes to Invented harbour invoice",
      { kind: "undone", text: C.linkGone },
    ],
    [
      "an end the viewer can't see is not named",
      { linkedTo: null, undo: true },
      `Linked Invented chase notes to ${C.unseenEnd}`,
      { kind: "undo", done: C.linkUndone },
    ],
    [
      "a long other end is shortened",
      { linkedTo: { ...end, title: "Invented harbour invoice for the long autumn season" } },
      "Linked Invented chase notes to Invented harbour invoice for the long a…",
      { kind: "none" },
    ],
    [
      "a pull request names its label",
      { fields: [{ field: "pull_request", from: null, to: "PR #12" }], undo: true },
      "Linked Invented chase notes to PR #12",
      { kind: "undo", done: C.linkUndone },
    ],
    [
      "an older host's link, said as before and never 'changed since'",
      { since: true },
      "Linked Invented chase notes",
      { kind: "none" },
    ],
    [
      "an add with only links after it",
      { kind: "created", fields: [], since: true, linkedSince: true },
      "Added Invented chase notes",
      { kind: "since", text: C.linkedSinceDetail },
    ],
    [
      "an add changed after",
      { kind: "created", fields: [], since: true },
      "Added Invented chase notes",
      { kind: "since", text: C.sinceDetail },
    ],
    [
      "an add Avalon never takes back",
      { kind: "created", fields: [] },
      "Added Invented chase notes",
      { kind: "none" },
    ],
    [
      "a field put back",
      { kind: "updated", fields: [{ field: "title", from: "Old", to: "New" }], undone: true },
      "Invented chase notes: title Old → New",
      { kind: "undone", text: C.undone },
    ],
    [
      "a field changed again after",
      { kind: "updated", fields: [{ field: "state", from: "open", to: "doing" }], since: true },
      "Invented chase notes: status open → doing",
      { kind: "since", text: C.sinceDetail },
    ],
    [
      "a move to another project, both named",
      {
        kind: "updated",
        fields: [{ field: "project", from: "P-1", to: "P-2" }],
        named: [
          { key: AvalonRecordKey.make("P-1"), title: "Invented portal" },
          { key: AvalonRecordKey.make("P-2"), title: "Invented rebrand" },
        ],
        undo: false,
      },
      "Invented chase notes: project Invented portal → Invented rebrand",
      { kind: "none" },
    ],
    [
      "a move to a client, the one the viewer can't see by its key alone",
      {
        kind: "updated",
        fields: [{ field: "party", from: "C-1", to: "C-2" }],
        named: [{ key: AvalonRecordKey.make("C-2"), title: "Invented Harbour Co" }],
      },
      "Invented chase notes: client C-1 → Invented Harbour Co",
      { kind: "none" },
    ],
    [
      "an amount Avalon can't put back",
      { kind: "updated", fields: [{ field: "amount", from: "10", to: "12" }] },
      "Invented chase notes: amount 10 → 12",
      { kind: "none" },
    ],
  ] as const)("%s", (_case, over, line, offer) => {
    const one = change(over as Partial<AvalonAgentChange>);
    expect(avalonAgentChangeLine(one, new Map())).toBe(line);
    expect(avalonAgentChangeOffer(one)).toEqual(offer);
  });

  it("names a holder as people read names everywhere, never by id", () => {
    const moved = change({
      kind: "updated",
      fields: [{ field: "owner", from: "person:p-gone", to: "agent:a-fin" }],
    });
    expect(avalonAgentChangeLine(moved, new Map([["a-fin", "Finance"]]))).toBe(
      "Invented chase notes: holder a teammate → Finance",
    );
  });

  it.each([
    ["Pacific/Honolulu", "2026-11-28T09:59:59.999Z", "2026-11-23T09:59:59.999Z"],
    ["Asia/Kolkata", "2026-11-27T18:29:59.999Z", "2026-11-22T18:29:59.999Z"],
  ])("a due moved reads the company's days in %s, whatever this device's", (zone, from, to) => {
    const moved = change({ kind: "updated", fields: [{ field: "due", from, to }] });
    expect(
      avalonAgentChangeLine(moved, new Map(), new Date("2026-11-18T09:00:00.000Z"), zone),
    ).toBe("Invented chase notes: due Nov 27 → Nov 22");
  });

  it.each([
    ["a link this person just removed", { linkedTo: end, undone: true }, true, C.linkUndone],
    ["a link someone else removed first", { linkedTo: end, undone: true }, false, C.linkGone],
    [
      "a field this person just put back",
      { kind: "updated", fields: [{ field: "title", from: "Old", to: "New" }], undone: true },
      true,
      C.undone,
    ],
  ] as const)("%s says so once read again", (_case, over, undoneHere, text) => {
    expect(avalonAgentChangeOffer(change(over as Partial<AvalonAgentChange>), undoneHere)).toEqual({
      kind: "undone",
      text,
    });
  });
});
