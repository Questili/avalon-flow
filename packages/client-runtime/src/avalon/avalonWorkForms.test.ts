import { AvalonChatError, type AvalonOrgId } from "@t3tools/contracts/avalonChat";
import type {
  AvalonCompanyProfile,
  AvalonCompanyProfileSetInput,
} from "@t3tools/contracts/avalonFinance";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_COMPANY,
  avalonCompanyClash,
  avalonCompanyDraftOf,
  avalonCompanyGroups,
  avalonCompanyInput,
  type AvalonCompanyDraft,
} from "./avalonCompanyProfile.ts";
import { AVALON_WAITS_FOR_OWNER } from "./avalonWaitsForOwner.ts";
import {
  AVALON_FORM_MERGED,
  avalonSaveMerged,
  avalonWorkListView,
  avalonWorkReadState,
  rebaseAvalonDraft,
} from "./avalonWorkForms.ts";

describe("avalonWorkReadState", () => {
  // A deal page or Deals tab read again after the Clients switch went off.
  it("shows nothing it held once a read again is refused; any other failure keeps it, stale", () => {
    const previousSuccess = Option.some(AsyncResult.success("DL-1 Invented pilot"));
    const after = (reason: AvalonChatError["reason"]) =>
      avalonWorkReadState(
        AsyncResult.failure(Cause.fail(new AvalonChatError({ reason, message: "Invented" })), {
          previousSuccess,
        }),
      );
    expect(after("not_allowed")).toEqual({ _tag: "refused" });
    expect(after("not_found")).toEqual({ _tag: "gone" });
    expect(after("unavailable")).toEqual({
      _tag: "ready",
      value: "DL-1 Invented pilot",
      stale: true,
    });
  });
});

describe("avalonWorkListView", () => {
  const ready = (stale: boolean) => ({ _tag: "ready", value: [], stale }) as const;
  const failed = { _tag: "failed", cause: "Invented" } as const;
  it.each([
    [ready(false), 2, false, { gap: null, stale: false }],
    [ready(false), 0, false, { gap: "empty", stale: false }],
    [ready(true), 0, false, { gap: "empty", stale: true }],
    [ready(false), 2, true, { gap: null, stale: true }],
    [{ _tag: "loading" }, 0, false, { gap: "loading", stale: false }],
    [{ _tag: "loading" }, 0, true, { gap: "offline", stale: false }],
    [failed, 0, false, { gap: "failed", stale: false }],
    [failed, 0, true, { gap: "offline", stale: false }],
    [{ _tag: "refused" }, 0, true, { gap: "refused", stale: false }],
    [{ _tag: "refused", device: true }, 0, false, { gap: "device", stale: false }],
    [{ _tag: "gone" }, 0, false, { gap: "gone", stale: false }],
  ] as const)(
    "never reads %j as an empty list (%i here, offline: %s)",
    (state, count, offline, view) =>
      expect(avalonWorkListView(state, { count, offline })).toEqual(view),
  );
});

describe("rebaseAvalonDraft", () => {
  it("reports unchanged when watched live fields match opened", () => {
    const opened = { name: "Acme", account: "1111", quiet: "22:00" };
    const mine = { name: "Acme Ltd", account: "1111", quiet: "22:00" };
    expect(rebaseAvalonDraft(opened, mine, opened)).toEqual({ changed: false });
    expect(
      rebaseAvalonDraft(opened, mine, { ...opened, quiet: "23:00" }, ["name", "account"]),
    ).toEqual({ changed: false });
  });

  it("takes live values for untouched groups and names what was changed on both sides", () => {
    const opened = { name: "Acme", days: [1, 2], start: "09:00", end: "18:00" };
    const live = { name: "Acme Ltd", days: [], start: "09:00", end: "18:00" };
    const groups = ["name", ["days", "start", "end"]] as const;
    // One half of a group changed by each: the typed half never joins the saved one.
    expect(rebaseAvalonDraft(opened, { ...opened, start: "08:00" }, live, groups)).toEqual({
      changed: true,
      draft: { name: "Acme Ltd", days: [1, 2], start: "08:00", end: "18:00" },
      opened: live,
      clashes: ["days"],
    });
    expect(
      rebaseAvalonDraft(opened, { ...opened, name: "Mine" }, { ...live, name: "Acme" }, groups),
    ).toEqual({
      changed: true,
      draft: { name: "Mine", days: [], start: "09:00", end: "18:00" },
      opened: { ...live, name: "Acme" },
      clashes: [],
    });
    // Both typed the same thing: nothing to ask.
    expect(rebaseAvalonDraft(opened, { ...opened, name: "Acme Ltd " }, live, groups)).toMatchObject(
      { clashes: [], draft: { days: [] } },
    );
  });
});

describe("avalonSaveMerged", () => {
  const orgId = "org-1" as AvalonOrgId;
  const profile = (rev: number, change: Partial<AvalonCompanyProfile> = {}) =>
    ({
      rev,
      legalName: "Ambermill",
      tradeName: null,
      address: null,
      country: "IN",
      bank: { accountNumber: "111111", ifsc: "HDFC0000001", bankName: "HDFC" },
      ...change,
    }) as unknown as AvalonCompanyProfile;
  const opened = profile(1);
  const typed = (change: Partial<AvalonCompanyDraft>) => ({
    ...avalonCompanyDraftOf(opened),
    ...change,
  });
  /** The host holds `held`; with `busy`, someone saves again before every send. */
  const save = async (
    draft: AvalonCompanyDraft,
    held: AvalonCompanyProfile,
    { live = opened, base = opened, busy = false, answer = {} } = {},
  ) => {
    const sent: Array<AvalonCompanyProfileSetInput> = [];
    let host = held;
    const done = await avalonSaveMerged({
      base,
      draft,
      live,
      draftOf: avalonCompanyDraftOf,
      groups: avalonCompanyGroups,
      check: (latest, words) => avalonCompanyInput(orgId, latest, words),
      saved: (one) => avalonCompanyClash(one, mSource),
      m: mSource,
      send: async (input) => {
        sent.push(input);
        if (busy) host = { ...host, rev: host.rev + 1 };
        return input.rev === host.rev
          ? { ok: true, value: answer }
          : { ok: false, changed: true, problem: "Invented" };
      },
      read: async () => host,
    });
    return { done, sent };
  };

  it("saves over a teammate's other field in one go, whether or not this device had heard of it", async () => {
    const renamed = profile(2, { legalName: "Ambermill Ltd" });
    const mine = typed({ accountNumber: "222222" });
    const kept = { orgId, rev: 2, bank: { accountNumber: "222222" } };
    const heard = await save(mine, renamed, { live: renamed });
    expect(heard).toEqual({ done: { _tag: "saved", note: AVALON_FORM_MERGED }, sent: [kept] });
    const unheard = await save(mine, renamed);
    expect(unheard.done).toEqual({ _tag: "saved", note: AVALON_FORM_MERGED });
    expect(unheard.sent.at(-1)).toEqual(kept);
    // Part of it waits for an owner: that is said, whatever else is.
    const asked = await save(mine, renamed, { answer: { waitsForOwner: true } });
    expect(asked.done).toEqual({ _tag: "saved", note: AVALON_WAITS_FOR_OWNER });
  });

  it("asks once when both changed the same thing, showing theirs, then keeps what was typed", async () => {
    const theirs = profile(2, { legalName: "Ambermill Ltd" });
    const { done, sent } = await save(typed({ legalName: "Ambermill Works" }), theirs, {
      live: theirs,
    });
    expect(sent).toEqual([]);
    if (done._tag !== "clash") throw new Error(done._tag);
    expect(done.problem).toContain("Legal name: Ambermill Ltd.");
    expect(done.draft.legalName).toBe("Ambermill Works");
    // This device may still hold the older details when Save is tapped again.
    const again = await save(done.draft, theirs, { base: done.base });
    expect(again.done).toEqual({ _tag: "saved", note: null });
    expect(again.sent).toEqual([{ orgId, rev: 2, legalName: "Ambermill Works" }]);
  });

  it.each([
    [
      "an account number and another bank",
      { accountNumber: "222222" },
      { bankName: "ICICI" },
      "Bank: ICICI",
    ],
    [
      "an account number and another country",
      { accountNumber: "222222" },
      { country: "GB" },
      "Country: United Kingdom",
    ],
    [
      "another country and a tax number",
      { country: "United Kingdom" },
      { gstin: "22AAAAA0000A1Z5" },
      "22AAAAA0000A1Z5",
    ],
  ] as const)("never mixes %s", async (_name, mine, theirs, said) => {
    const { bankName, ...rest } = theirs as { readonly bankName?: string };
    const live = profile(2, {
      ...rest,
      ...(bankName === undefined ? {} : { bank: { ...opened.bank, bankName } }),
    });
    const { done, sent } = await save(typed(mine), live, { live });
    expect(sent).toEqual([]);
    expect(done).toMatchObject({ _tag: "clash", draft: mine });
    expect(done).toHaveProperty("problem", expect.stringContaining(said));
  });

  it("stops after three tries while others keep saving", async () => {
    const { done, sent } = await save(typed({ accountNumber: "222222" }), opened, { busy: true });
    expect(done).toEqual({ _tag: "failed", problem: AVALON_COMPANY.changed });
    expect(sent.map(({ rev }) => rev)).toEqual([1, 2, 3]);
  });
});
