import {
  AVALON_CONTACT_DETAILS_MAX,
  type AvalonContact,
  AvalonChatError,
  AvalonRecordId,
  AvalonRecordKey,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import type { AtomCommandResult } from "../state/runtime.ts";
import {
  AVALON_WORK_FORM_CHANGED,
  AVALON_WORK_FORM_COPY,
  createAvalonWorkForm,
  createAvalonWorkPageWatch,
  avalonClientCreateInput,
  avalonClientDraftCheck,
  avalonClientDraftOf,
  avalonClientDraftWithGstin,
  avalonClientGstinNote,
  avalonClientNamesake,
  avalonClientUpdateInput,
  avalonContactCreateInput,
  avalonContactDetailAdd,
  avalonContactDetailCanAdd,
  avalonContactDetailRemove,
  avalonContactDetailSet,
  avalonContactDraftCheck,
  avalonContactDraftOf,
  avalonContactUpdateInput,
  avalonFormTyped,
  avalonProjectCreateInput,
  avalonProjectDraftCheck,
  avalonProjectDraftOf,
  avalonProjectUpdateInput,
  avalonProjectTargetHint,
  avalonTaskProjectMenu,
  avalonWorkFormMoved,
  avalonWorkReadState,
  avalonWorkReadUnreachable,
  avalonWorkSend,
  type AvalonClientDraft,
  type AvalonWorkFormState,
} from "./avalonWorkForms.ts";

const refused = (
  reason: AvalonChatError["reason"],
  message: string,
  clientMatches?: AvalonChatError["clientMatches"],
) =>
  AsyncResult.failure(
    Cause.fail(
      new AvalonChatError({ reason, message, ...(clientMatches ? { clientMatches } : {}) }),
    ),
  ) as AtomCommandResult<string, unknown>;
const saved = (value: string): AtomCommandResult<string, unknown> => AsyncResult.success(value);

function clientForm(answers: Array<AtomCommandResult<string, unknown>>, online = true) {
  const sent: Array<unknown> = [];
  let rereads = 0;
  let state: AvalonWorkFormState<AvalonClientDraft> | null = null;
  const form = createAvalonWorkForm<AvalonClientDraft, string>({
    noun: "client",
    start: { ...avalonClientDraftOf(), name: "Invented Foods", notes: "Invented notes" },
    editing: { key: "C-1", rev: 4 },
    nameOf: (draft) => draft.name,
    check: (draft) => avalonClientDraftCheck(draft),
    send: (change) => {
      sent.push(
        change.type === "update"
          ? { rev: change.rev, ...avalonClientUpdateInput(change.changed) }
          : change,
      );
      return Promise.resolve(answers.shift() ?? saved("ok"));
    },
    online: () => online,
    reread: () => {
      rereads += 1;
    },
    onChange: (next) => {
      state = next;
    },
  });
  return { form, sent, rereads: () => rereads, state: () => state ?? form.getState() };
}

describe("createAvalonWorkForm", () => {
  it("keeps what was typed through a conflict, and saves it again over the latest", async () => {
    const { form, sent, rereads, state } = clientForm([
      refused("conflict", "C-1 changed since you read it; it is at revision 5 now. Read it again."),
    ]);
    form.edit({ terms: "Invented net 30" });
    expect(await form.save()).toEqual({ saved: false });
    expect(state().problem).toEqual({ kind: "conflict", text: AVALON_WORK_FORM_CHANGED });
    expect(state().draft.terms).toBe("Invented net 30");
    expect(rereads()).toBe(1);

    // Someone else renamed it meanwhile: shown beside the form, never typed over it.
    form.latest({ ...state().from, name: "Invented Foods Ltd" }, 5);
    expect(avalonWorkFormMoved(state())).toEqual({ name: "Invented Foods Ltd" });
    expect(state().draft.name).toBe("Invented Foods");

    expect(await form.save()).toEqual({ saved: true, value: "ok" });
    // Only the retyped field goes, so the other person's rename stays.
    expect(sent).toEqual([
      { rev: 4, terms: "Invented net 30" },
      { rev: 5, terms: "Invented net 30" },
    ]);
    // A billing address typed away clears it, rather than keeping blank lines.
    expect(avalonClientUpdateInput({ address: " \n " })).toEqual({ address: null });
  });

  it("takes a newer read while the owner types, keeps the typing and saves against the newer one", async () => {
    const { form, sent, state } = clientForm([]);
    form.edit({ terms: "Invented net 45" });
    // Every render hands the form the record as read; only a newer revision counts.
    form.latest({ ...state().from, name: "Invented Foods Pvt" }, 4);
    expect(state().latest).toBeNull();
    form.latest({ ...state().from, name: "Invented Foods Ltd" }, 6);
    form.latest({ ...state().from, name: "Invented Foods Old" }, 5);
    expect(state().draft).toMatchObject({ name: "Invented Foods", terms: "Invented net 45" });
    expect(avalonWorkFormMoved(state())).toEqual({ name: "Invented Foods Ltd" });
    expect(await form.save()).toEqual({ saved: true, value: "ok" });
    expect(sent).toEqual([{ rev: 6, terms: "Invented net 45" }]);
  });

  it("sends a prospect, where it came from and its tags, and switches prospect and client", () => {
    const draft = {
      ...avalonClientDraftOf(undefined, "prospect"),
      name: "Fennick & Daughters",
      source: " Harbour trade fair ",
      tags: "clinics, north,, clinics ",
    };
    expect(avalonClientCreateInput(draft)).toEqual({
      name: "Fennick & Daughters",
      prospect: true,
      source: "Harbour trade fair",
      tags: ["clinics", "north"],
    });
    expect(avalonClientDraftCheck({ ...draft, tags: "x".repeat(61) })).toMatch(/each tag/);
    expect(avalonClientUpdateInput({ kind: "client" })).toEqual({
      kind: "client",
      prospect: false,
    });
    expect(avalonClientUpdateInput({ kind: "prospect" })).toEqual({
      kind: "client",
      prospect: true,
    });
    expect(avalonClientUpdateInput({ kind: "vendor" })).toEqual({ kind: "vendor" });
    // Typed away, both clear.
    expect(avalonClientUpdateInput({ source: " ", tags: "" })).toEqual({ source: null, tags: [] });
    const stored = avalonClientDraftOf({
      name: "Fennick & Daughters",
      kind: "client",
      prospect: true,
      source: "Harbour trade fair",
      tags: ["clinics", "north"],
      terms: null,
      address: null,
      gstin: null,
      placeOfSupply: null,
      notes: "",
      sensitive: false,
    });
    expect([stored.kind, stored.source, stored.tags]).toEqual([
      "prospect",
      "Harbour trade fair",
      "clinics, north",
    ]);
  });

  it("takes a client's GSTIN and state, the state from the GSTIN, saying when they disagree", () => {
    const blank = { ...avalonClientDraftOf(), name: "Invented Foods" };
    const typed = avalonClientDraftWithGstin(blank, " 27bbbbb2222b1z5 ");
    expect([
      typed.placeOfSupply,
      avalonClientGstinNote(typed),
      avalonClientDraftCheck(typed),
    ]).toEqual(["Maharashtra", null, null]);
    expect(avalonClientCreateInput(typed)).toMatchObject({
      gstin: "27BBBBB2222B1Z5",
      placeOfSupply: "Maharashtra",
    });
    // A state already chosen stays, and the mismatch is said, not refused.
    const elsewhere = avalonClientDraftWithGstin(
      { ...blank, placeOfSupply: "Karnataka" },
      "27BBBBB2222B1Z5",
    );
    expect([elsewhere.placeOfSupply, avalonClientDraftCheck(elsewhere)]).toEqual([
      "Karnataka",
      null,
    ]);
    expect(avalonClientGstinNote(elsewhere)).toMatch(/registered in Maharashtra, not Karnataka/);
    expect(avalonClientDraftCheck({ ...blank, gstin: "27BBBBB" })).toMatch(/GSTIN isn't right/);
    // A stored code reads as its state; anything else is a country, an export.
    const stored = (placeOfSupply: string) =>
      avalonClientDraftOf({
        name: "Invented Foods",
        kind: "client",
        terms: null,
        address: null,
        gstin: null,
        placeOfSupply,
        notes: "",
        sensitive: false,
      });
    expect(
      [stored("29"), stored("United States")].map((one) => [one.placeOfSupply, one.abroad]),
    ).toEqual([
      ["Karnataka", false],
      ["United States", true],
    ]);
    expect(avalonClientUpdateInput({ gstin: " ", placeOfSupply: "" })).toEqual({
      gstin: null,
      placeOfSupply: null,
    });
    // Outside India: any country's tax number goes as taxNumber (never gstin), and accountsForTax needs a number.
    const uk = { ...blank, gstin: " GB123456789 ", accountsForTax: true };
    expect(avalonClientDraftCheck(uk, { india: false })).toBeNull();
    expect(avalonClientCreateInput(uk, { india: false })).toEqual({
      name: "Invented Foods",
      taxNumber: "GB123456789",
      accountsForTax: true,
    });
    expect(
      avalonClientUpdateInput({ gstin: " GB123456789 ", accountsForTax: true }, { india: false }),
    ).toEqual({ taxNumber: "GB123456789", accountsForTax: true });
    expect(
      avalonClientUpdateInput({ gstin: " ", accountsForTax: false }, { india: false }),
    ).toEqual({
      taxNumber: null,
      accountsForTax: false,
    });
    expect(avalonClientDraftCheck({ ...blank, accountsForTax: true }, { india: false })).toBe(
      "Add the client's tax number: invoices that leave the tax to the client print it.",
    );
    const patients = {
      rev: 1,
      sections: [{ id: "clients" as const, on: true, name: "Patients", noun: "patient" }],
    };
    expect(
      avalonClientDraftCheck({ ...blank, accountsForTax: true }, { india: false, shell: patients }),
    ).toBe("Add the patient's tax number: invoices that leave the tax to the patient print it.");
  });

  it("offers the one already there when the name is taken, and keeps the form", async () => {
    const legacy = clientForm([
      refused("conflict", "There is already a client named Invented Juniper: C-7."),
    ]);
    legacy.form.edit({ name: "Invented Juniper" });
    expect(await legacy.form.save()).toEqual({ saved: false });
    expect(legacy.state().problem).toMatchObject({ kind: "duplicate", existing: "C-7" });
    expect(avalonClientNamesake(legacy.state())).toBeNull();
    const { form, state, sent } = clientForm([
      refused("conflict", "There is already a client named Invented Juniper: C-7.", [
        { key: "C-7", detail: "Juniper North" },
      ]),
    ]);
    form.edit({ name: "Invented Juniper" });
    expect(await form.save()).toEqual({ saved: false });
    expect(state().problem).toEqual({
      kind: "duplicate",
      text: "There's already a client called Invented Juniper.",
      existing: "C-7",
      matches: [{ key: "C-7", title: "Juniper North" }],
    });
    expect(state().draft.name).toBe("Invented Juniper");
    form.edit({ nickname: " Juniper Pune " });
    expect(avalonClientNamesake(state())).toMatchObject({ key: "C-7", confirmed: false });
    form.edit({ distinctFrom: "C-7" });
    expect(avalonClientNamesake(state())?.confirmed).toBe(true);
    expect(await form.save()).toEqual({ saved: true, value: "ok" });
    expect(sent).toEqual([
      { rev: 4, name: "Invented Juniper" },
      { rev: 4, name: "Invented Juniper", nickname: "Juniper Pune", distinctFrom: "C-7" },
    ]);
    expect(avalonClientCreateInput(state().draft)).toMatchObject({
      name: "Invented Juniper",
      nickname: "Juniper Pune",
      distinctFrom: "C-7",
    });
    expect(avalonClientUpdateInput({ nickname: " " })).toEqual({ nickname: null });
  });

  it("sends nothing while offline, or when nothing was retyped", async () => {
    const offline = clientForm([], false);
    offline.form.edit({ notes: "Invented other notes" });
    expect(await offline.form.save()).toEqual({ saved: false });
    expect(offline.state().problem?.kind).toBe("offline");
    expect(offline.sent).toEqual([]);

    const untouched = clientForm([]);
    expect(await untouched.form.save()).toEqual({ saved: true, value: null });
    expect(untouched.sent).toEqual([]);
  });
});

describe("avalonWorkSend", () => {
  it("says what to do when closing is refused because open work points at it", async () => {
    const outcome = await avalonWorkSend({
      online: () => true,
      send: () =>
        Promise.resolve(
          refused(
            "invalid_state",
            "C-1 still has 2 open entries or projects pointing at it. Close or move them first.",
          ),
        ),
      noun: "client",
      name: "Invented Foods",
      own: "C-1",
    });
    expect(outcome).toEqual({
      ok: false,
      problem: {
        kind: "open_work",
        text: "Invented Foods still has open tasks or projects. Finish them or move them to another client, then close.",
      },
    });
  });
});

describe("createAvalonWorkPageWatch", () => {
  function watching(newest: number | null = null) {
    let rereads = 0;
    let asked = 0;
    const watch = createAvalonWorkPageWatch({
      own: "C-1" as AvalonRecordKey,
      reread: () => {
        rereads += 1;
      },
      newest: () => {
        asked += 1;
        return Promise.resolve(newest);
      },
    });
    const page = { seq: 10, held: new Set(["C-1", "CT-2", "W-5"]) };
    return { watch, page, rereads: () => rereads, asked: () => asked };
  }

  it("reads nothing for a change the page covers or another client's", () => {
    const { watch, page, rereads, asked } = watching();
    // Its own change, already read; then another client, renamed.
    watch.changed({ changed: { "W-5": 10 }, unnamed: 0 }, page);
    watch.changed({ changed: { "W-5": 10, "C-9": 11 }, unnamed: 0 }, page);
    expect([rereads(), asked()]).toEqual([0, 0]);
  });

  it("reads once for a change to something it shows, and for one with no name", () => {
    const { watch, page, rereads, asked } = watching();
    watch.changed({ changed: { "W-5": 11 }, unnamed: 0 }, page);
    // The same state again, before the read lands, costs nothing more.
    watch.changed({ changed: { "W-5": 11 }, unnamed: 0 }, page);
    expect([rereads(), asked()]).toEqual([1, 0]);
    watch.changed({ changed: { "W-5": 11 }, unnamed: 12 }, page);
    expect(rereads()).toBe(2);
  });

  it("reads once when the company's sections change, which the host's page answers with", () => {
    const { watch, page, rereads } = watching();
    watch.shell(4, page);
    watch.shell(4, page);
    expect(rereads()).toBe(0);
    watch.shell(5, page);
    watch.shell(5, page);
    expect(rereads()).toBe(1);
    // The same read, opened again after another change, is read again too.
    const reopened = watching();
    reopened.watch.shell(6, page);
    expect(reopened.rereads()).toBe(1);
  });

  it("reads a campaign's page for any client, contact or deal, which its counts read", () => {
    let rereads = 0;
    const watch = createAvalonWorkPageWatch({
      own: "P-3" as AvalonRecordKey,
      reread: () => {
        rereads += 1;
      },
      newest: () => Promise.resolve(null),
    });
    const page = { seq: 10, held: new Set(["P-3", "C-*", "CT-*", "DL-*"]) };
    watch.changed({ changed: { "P-9": 11 }, unnamed: 0 }, page);
    expect(rereads).toBe(0);
    watch.changed({ changed: { "CT-40": 12 }, unnamed: 0 }, page);
    watch.changed({ changed: { "CT-40": 12, "DL-2": 13 }, unnamed: 0 }, page);
    expect(rereads).toBe(2);
  });

  it("asks about a task it doesn't hold, and reads only when it turns out to be this client's", async () => {
    const elsewhere = watching(10);
    elsewhere.watch.changed({ changed: { "W-77": 11 }, unnamed: 0 }, elsewhere.page);
    await Promise.resolve();
    expect([elsewhere.rereads(), elsewhere.asked()]).toEqual([0, 1]);

    const here = watching(11);
    here.watch.changed({ changed: { "W-77": 11 }, unnamed: 0 }, here.page);
    await Promise.resolve();
    expect([here.rereads(), here.asked()]).toEqual([1, 1]);

    // A lead or member can't read the history: their page is read again rather than left behind.
    const teammate = watching(null);
    teammate.watch.changed({ changed: { "W-77": 11 }, unnamed: 0 }, teammate.page);
    await Promise.resolve();
    expect([teammate.rereads(), teammate.asked()]).toEqual([1, 1]);
  });

  it("resets floor and discards in-flight old-epoch newest() on reset without duplicating the query refresh", async () => {
    let rereads = 0;
    const pendingNewest: Array<(seq: number | null) => void> = [];
    const watch = createAvalonWorkPageWatch({
      own: "C-1" as AvalonRecordKey,
      reread: () => {
        rereads += 1;
      },
      newest: () =>
        new Promise((resolve) => {
          pendingNewest.push(resolve);
        }),
    });
    const page1 = { of: {}, seq: 100, held: new Set(["C-1"]) };
    watch.changed({ changed: { "W-77": 101 }, unnamed: 0, epoch: 1 }, page1);
    expect(pendingNewest).toHaveLength(1);
    expect(rereads).toBe(0);

    // Epoch 2 resets to personal seq 3 while epoch 1's newest() is still in flight.
    // Query refreshTrigger owns the reset read; the watch resets its floor and drops the old ask.
    watch.changed({ changed: {}, unnamed: 3, epoch: 2 }, page1);
    expect(rereads).toBe(0);

    // Stale epoch-1 newest() resolves late and must be discarded (no extra reread).
    pendingNewest[0]!(101);
    await Promise.resolve();
    expect(rereads).toBe(0);

    // Change to this page at seq 4 in epoch 2 triggers reread even while page1 (seq 100) is still shown.
    watch.changed({ changed: { "C-1": 4 }, unnamed: 3, epoch: 2 }, page1);
    expect(rereads).toBe(1);

    // New page object lands at seq 4; reset to identical seq 4 in epoch 3 does not duplicate refresh.
    const page2 = { of: {}, seq: 4, held: new Set(["C-1"]) };
    watch.changed({ changed: {}, unnamed: 4, epoch: 3 }, page2);
    expect(rereads).toBe(1);
    watch.changed({ changed: { "C-1": 5 }, unnamed: 4, epoch: 3 }, page2);
    expect(rereads).toBe(2);
  });
});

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

  // Money's Cash in the bank and Next 30 days offline: no "Loading…" under the page's offline line.
  it("says nothing of a read it can't reach and holds nothing of, and shows what it holds", () => {
    const waiting = avalonWorkReadState(AsyncResult.initial(true));
    const failed = avalonWorkReadState(AsyncResult.failure(Cause.fail("down")));
    const held = avalonWorkReadState(AsyncResult.success("Cash 1,200"));
    expect(avalonWorkReadUnreachable(waiting, "offline")).toBe(true);
    expect(avalonWorkReadUnreachable(failed, "offline")).toBe(true);
    expect(avalonWorkReadUnreachable(held, "offline")).toBe(false);
    expect(avalonWorkReadUnreachable(waiting, "connecting")).toBe(false);
    expect(avalonWorkReadUnreachable(failed, "connected")).toBe(false);
  });
});

describe("avalonTaskProjectMenu", () => {
  const ref = (key: string, title: string) => ({ key: AvalonRecordKey.make(key), title });
  it("a done project is offered in the menu", () => {
    const menu = avalonTaskProjectMenu({
      projects: [ref("P-1", "Shopfront")],
      doneProjects: [ref("P-2", "Spring launch")],
    });
    expect(menu).toEqual([
      { label: null, choices: [ref("P-1", "Shopfront")] },
      { label: "Done", choices: [ref("P-2", "Spring launch")] },
    ]);
  });

  it("leaves out an empty group", () => {
    expect(
      avalonTaskProjectMenu({ projects: [ref("P-1", "Shopfront")], doneProjects: [] }),
    ).toEqual([{ label: null, choices: [ref("P-1", "Shopfront")] }]);
  });
});

describe("avalonProjectDraftCheck", () => {
  it("sends hourly inputs separately without turning a previous value into an agreement", () => {
    const draft = {
      ...avalonProjectDraftOf(),
      name: "Survey",
      billing: "hourly" as const,
      value: "5000",
      billableHours: "1.5",
      hourlyRate: "USD 12",
      hourlyCap: "USD 20",
    };
    expect(avalonProjectDraftCheck(draft)).toBeNull();
    expect(avalonProjectDraftCheck({ ...draft, billableHours: "-2" })).not.toBeNull();
    expect(avalonProjectDraftCheck({ ...draft, hourlyCap: "EUR 9" })).not.toBeNull();
    expect(avalonProjectCreateInput(draft)).toEqual({
      name: "Survey",
      billing: "hourly",
      billableHours: "1.5",
      hourlyRate: { currency: "USD", minor: 1200 },
      hourlyCap: { currency: "USD", minor: 2000 },
      agreedTotal: null,
    });
    expect(avalonProjectUpdateInput({ agreedTotal: "" }, "USD")).toEqual({ agreedTotal: null });
  });
  it.each([
    ["2026-02-30", "Enter a real date."],
    ["2026-13-01", "Enter a real date."],
    ["2025-02-29", "Enter a real date."],
    ["2028-02-29", null],
    ["2026-12-31", null],
  ])("target %s", (target, problem) => {
    expect(avalonProjectDraftCheck({ ...avalonProjectDraftOf(), name: "Relaunch", target })).toBe(
      problem,
    );
  });

  it("says how to leave the target out while it is out, and nothing once a day is picked", () => {
    expect(avalonProjectTargetHint(null)).toBe("Leave it empty for no target date.");
    expect(avalonProjectTargetHint("2026-12-03")).toBeNull();
    expect(avalonProjectTargetHint("2026-02-30")).toBe("Enter a real date.");
  });
});

describe("avalonFormTyped", () => {
  const opened = { ...avalonClientDraftOf(), name: "Tallmoor Freight", tags: "freight" };
  it.each([
    ["nothing touched", {}, false],
    ["spaces only", { notes: "   ", contactName: " " }, false],
    ["an empty Add another row", { contactPhones: ["", " "] }, false],
    ["typed then erased", { name: "Tallmoor Freight " }, false],
    ["a word typed", { contactName: "Ingrid" }, true],
    ["a phone typed in a second row", { contactPhones: ["", "+47 912 34 567"] }, true],
    ["a switch moved", { private: true }, true],
    ["a kind picked", { kind: "prospect" as const }, true],
  ])("%s", (_, change, typed) => {
    expect(avalonFormTyped(opened, { ...opened, ...change })).toBe(typed);
  });
});

describe("a new client's first contact", () => {
  const draft = { ...avalonClientDraftOf(undefined, "prospect"), name: "Tallmoor Freight" };
  const blank = { contactName: "", contactRole: "", contactEmails: [""], contactPhones: [""] };
  it.each([
    ["nothing typed", {}, null, undefined],
    ["spaces only", { contactName: " ", contactPhones: ["  ", " "] }, null, undefined],
    ["a name", { contactName: " Ingrid Holm " }, null, { name: "Ingrid Holm" }],
    [
      "everything",
      {
        contactName: "Ingrid Holm",
        contactRole: " Head of buying ",
        contactEmails: [" ingrid@example.com "],
        contactPhones: ["+47 912 34 567"],
      },
      null,
      {
        name: "Ingrid Holm",
        role: "Head of buying",
        email: "ingrid@example.com",
        phone: "+47 912 34 567",
      },
    ],
    [
      "two of each",
      {
        contactName: "Ingrid Holm",
        contactEmails: ["ingrid@example.com", "", "ingrid.home@example.com"],
        contactPhones: ["+47 912 34 567", "+47 912 34 568"],
      },
      null,
      {
        name: "Ingrid Holm",
        email: "ingrid@example.com",
        emails: ["ingrid@example.com", "ingrid.home@example.com"],
        phone: "+47 912 34 567",
        phones: ["+47 912 34 567", "+47 912 34 568"],
      },
    ],
    [
      "a phone only",
      { contactPhones: ["+47 912 34 567"] },
      AVALON_WORK_FORM_COPY.party.contactNameMissing,
      undefined,
    ],
    [
      "an email only",
      { contactEmails: ["", "ingrid@example.com"] },
      AVALON_WORK_FORM_COPY.party.contactNameMissing,
      undefined,
    ],
    [
      "a role only",
      { contactRole: "Buyer" },
      AVALON_WORK_FORM_COPY.party.contactNameMissing,
      undefined,
    ],
    [
      "a bad email",
      { contactName: "Ingrid", contactEmails: ["ingrid@example.com", "ingrid at tallmoor"] },
      "Enter an email like name@example.com.",
      undefined,
    ],
    [
      "a phone with no digits",
      { contactName: "Ingrid", contactPhones: ["ask reception"] },
      "Enter a phone number with digits in it.",
      undefined,
    ],
  ] as const)("%s", (_, typed, problem, contact) => {
    const filled = { ...draft, ...blank, ...typed };
    expect(avalonClientDraftCheck(filled)).toBe(problem);
    if (problem === null) expect(avalonClientCreateInput(filled).contact).toEqual(contact);
  });
  it("starts empty, for a new one and one being edited, and an edit never sends it", () => {
    expect(avalonClientDraftOf(undefined, "client")).toMatchObject(blank);
    expect(avalonClientUpdateInput({ name: "Tallmoor" })).toEqual({ name: "Tallmoor" });
  });
});

describe("avalonContactDraftCheck", () => {
  const contact = { ...avalonContactDraftOf(), name: "Ravi" };
  it.each([
    [{ emails: ["not-an-email"] }, "Enter an email like name@example.com."],
    [
      { emails: ["rhea;ops@team"] },
      "Enter an email like name@example.com. For a second email, use Add another email.",
    ],
    [
      { emails: ["rhea, meera@team.example"] },
      "Enter an email like name@example.com. For a second email, use Add another email.",
    ],
    [{ emails: [" rhea@team "] }, null],
    [{ emails: ["ravi@example.com", "not-an-email"] }, "Enter an email like name@example.com."],
    [{ phones: ["call reception"] }, "Enter a phone number with digits in it."],
    [{ phones: ["+91 98450 12345", "call reception"] }, "Enter a phone number with digits in it."],
    [{ phones: ["x12"] }, null],
    [{ phones: ["+1 (555) 010-0199 ext. 4"] }, null],
    [{ emails: ["ravi@example.com"], phones: ["+91 98450 12345"] }, null],
    [{ emails: ["ravi@example.com", ""] }, null],
    [{}, null],
  ])("%o", (details, problem) => {
    expect(avalonContactDraftCheck({ ...contact, ...details })).toBe(problem);
  });

  it("lets an old email or phone stay as saved, and checks it once retyped", () => {
    const saved = { ...contact, emails: ["front desk"], phones: ["ask Mira"] };
    expect(avalonContactDraftCheck({ ...saved, name: "Ravi Rao" }, saved)).toBeNull();
    expect(avalonContactDraftCheck({ ...saved, emails: ["Front Desk"] }, saved)).toBeNull();
    expect(
      avalonContactDraftCheck({ ...saved, emails: ["ravi@example.com", "front desk"] }, saved),
    ).toBeNull();
    expect(avalonContactDraftCheck({ ...saved, emails: ["front desk 2"] }, saved)).toBe(
      "Enter an email like name@example.com.",
    );
    expect(avalonContactDraftCheck({ ...saved, phones: ["ask Ravi"] }, saved)).toBe(
      "Enter a phone number with digits in it.",
    );
  });

  it("points to Add another email only while another field can still be added", () => {
    const full = Array.from(
      { length: AVALON_CONTACT_DETAILS_MAX },
      (_, at) => `r${at}@team.example`,
    );
    expect(avalonContactDraftCheck({ ...contact, emails: [...full.slice(1), "a,b@team"] })).toBe(
      "Enter an email like name@example.com.",
    );
  });
});

describe("a contact's several emails and phones", () => {
  const read: AvalonContact = {
    recordId: AvalonRecordId.make("r-CT-1"),
    key: AvalonRecordKey.make("CT-1"),
    party: {
      recordId: AvalonRecordId.make("r-C-1"),
      key: AvalonRecordKey.make("C-1"),
      title: "Lumen",
    },
    name: "Ravi",
    role: null,
    email: "ravi@example.com",
    phone: "+91 98450 12345",
    emails: ["ravi@example.com", "ravi.home@example.com"],
    // An older host sends no list.
    phones: [],
    notes: "",
    active: true,
    sensitive: false,
    sensitiveFields: [],
    rev: 1,
    updatedAt: "2026-11-20T00:00:00.000Z",
  };

  it("adds one empty field at a time up to eight, and takes off any but the last one left", () => {
    let list: ReadonlyArray<string> = [""];
    for (let at = 0; at < 10; at++) list = avalonContactDetailAdd(list);
    expect(list).toHaveLength(8);
    expect(avalonContactDetailCanAdd(list)).toBe(false);
    expect(avalonContactDetailCanAdd(["a"])).toBe(true);
    expect(avalonContactDetailRemove(["a", "b", "c"], 1)).toEqual(["a", "c"]);
    expect(avalonContactDetailRemove(["a", "b"], 0)).toEqual(["b"]);
    expect(avalonContactDetailRemove(["a"], 0)).toEqual([""]);
    expect(avalonContactDetailSet(["a", "b"], 1, "c")).toEqual(["a", "c"]);
  });

  it("reads every one, main first, and from an older host that sends only the main one", () => {
    expect(avalonContactDraftOf(read)).toMatchObject({
      emails: ["ravi@example.com", "ravi.home@example.com"],
      phones: ["+91 98450 12345"],
    });
    expect(avalonContactDraftOf()).toMatchObject({ emails: [""], phones: [""] });
  });

  it("sends one of each as before, several beside the main one, and an edit the whole list", () => {
    const draft = avalonContactDraftOf(read);
    expect(
      avalonContactCreateInput({ ...draft, emails: [" ravi@example.com "], phones: [""] }),
    ).toEqual({
      name: "Ravi",
      email: "ravi@example.com",
    });
    expect(avalonContactCreateInput(draft)).toEqual({
      name: "Ravi",
      email: "ravi@example.com",
      emails: ["ravi@example.com", "ravi.home@example.com"],
      phone: "+91 98450 12345",
    });
    // Emptying the main one makes the next one main; emptying them all clears them.
    expect(avalonContactUpdateInput({ emails: ["", "ravi.home@example.com"] })).toEqual({
      email: "ravi.home@example.com",
      emails: ["ravi.home@example.com"],
    });
    expect(avalonContactUpdateInput({ phones: [""] })).toEqual({ phone: null, phones: [] });
    expect(avalonContactUpdateInput({ emails: ["Ravi@example.com", "ravi@EXAMPLE.com"] })).toEqual({
      email: "Ravi@example.com",
      emails: ["Ravi@example.com"],
    });
    expect(avalonContactUpdateInput({ name: "Ravi Rao" })).toEqual({ name: "Ravi Rao" });
    // Turning off who gets the invoices is sent, so the host clears it.
    expect(avalonContactUpdateInput({ billing: false })).toEqual({ billing: false });
    expect(avalonContactCreateInput({ ...draft, billing: true })).toMatchObject({ billing: true });
  });

  it("sends a contact's tags whole on an edit, empty to clear them, and none when it has none", () => {
    expect(avalonContactDraftOf({ ...read, tags: ["harbour"] }).tags).toEqual(["harbour"]);
    expect(
      avalonContactCreateInput({ ...avalonContactDraftOf(read), tags: [] }),
    ).not.toHaveProperty("tags");
    expect(
      avalonContactCreateInput({ ...avalonContactDraftOf(read), tags: ["harbour"] }),
    ).toMatchObject({
      tags: ["harbour"],
    });
    expect(avalonContactUpdateInput({ tags: ["harbour", "clinics"] })).toEqual({
      tags: ["harbour", "clinics"],
    });
    expect(avalonContactUpdateInput({ tags: [] })).toEqual({ tags: [] });
  });
});

describe("a campaign", () => {
  const draft = avalonProjectDraftOf();
  it("is sent with its audience only when it is one, and turned back into a project", () => {
    expect(avalonProjectCreateInput({ ...draft, name: "Fair", audience: "harbour" })).toEqual({
      name: "Fair",
    });
    expect(
      avalonProjectCreateInput({ ...draft, name: "Fair", campaign: true, audience: " harbour " }),
    ).toEqual({ name: "Fair", campaign: true, audience: "harbour" });
    expect(avalonProjectUpdateInput({ campaign: false }, "EUR")).toEqual({ campaign: false });
    expect(avalonProjectUpdateInput({ audience: " " }, "EUR")).toEqual({ audience: null });
  });
});
