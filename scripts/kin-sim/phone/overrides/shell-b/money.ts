import {
  KinRecordDetail,
  KinRecordKey,
  KinWorkListResult,
  KinWorkSummary,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { reject, replace } from "../../../scenarios/chat-shell/fixture.ts";
import type { SimHandle } from "../../../types.ts";
import {
  area,
  company,
  failureFamily,
  malformedHost,
  scrollTo,
  shot,
  tap,
  type,
  unavailable,
  unsetCountry,
  type Recipe,
} from "./shared.ts";

const decodeSummary = Schema.decodeUnknownSync(KinWorkSummary);
const decodeDetail = Schema.decodeUnknownSync(KinRecordDetail);
const decodeList = Schema.decodeUnknownSync(KinWorkListResult);
const decodeKey = Schema.decodeUnknownSync(Schema.Struct({ key: KinRecordKey }));
const dates = company + "/dates";
const datesRead = "kin.work.dates";
const fakeAt = "2026-12-06T10:00:00.000Z";
const seedInvoice = "Retainer, Orbit Dental Care";
const list = async (sim: SimHandle, listId: string) =>
  decodeList(
    await sim.rpc("owner", "kin.work.list", {
      list: listId,
    }),
  ).records;
const invoiceEntry = async (sim: SimHandle) => {
  const entry = (await list(sim, "invoices")).find((row) => row.title === seedInvoice);
  if (!entry) throw new Error("No seeded Orbit Dental invoice");
  return entry;
};
const invoice = async (sim: SimHandle) => (await invoiceEntry(sim)).key;
const note = async (sim: SimHandle) => {
  const source = await invoiceEntry(sim);
  if (!source.amount) throw new Error("The seeded invoice has no amount");
  const result = await sim.rpc("owner", "kin.work.draftCreditNote", {
    invoice: source.key,
    amount: { minor: 2500, currency: source.amount.currency },
    reason: "Ambermill paper adjustment",
    originKey: "phone-shell-b-ambermill-adjustment",
  });
  return decodeKey(result).key;
};
const atRecord = (
  key: (sim: SimHandle) => Promise<string>,
  text: string,
  extras: Partial<Omit<Recipe, "route">> = {},
) =>
  shot(company + "/work", text, {
    resolveRoute: async (sim, base) => base + "/" + encodeURIComponent(await key(sim)),
    ...extras,
  });

const addNote = [scrollTo("More"), tap("More"), tap("Credit note")];
const file = (text: string, extras: Partial<Omit<Recipe, "route">> = {}) =>
  atRecord(note, text, { steps: [scrollTo("Add a file"), tap("Add a file")], ...extras });
const goal = [tap("Money"), tap("Add"), tap("Add goal")];
const task = [tap("New task"), scrollTo("Due, No date")];
const reasonRow = "Ambermill paper adjustment, Reason";
const dateChange = [tap("Pick a day"), tap("No date")];

export const moneyRecipes = {
  ...area("dates", {
    "bad-link": shot(malformedHost + "/dates", "This link doesn't open anything"),
    gone: unavailable(
      "All dates accepts only environment and organisation, not a date record key. The valid route has no gone branch; request failures are collapsed upstream.",
    ),
    "lists-only-owner": shot(dates, "Lists aren't open to you", {
      rules: [reject("kin.work.subscribe", "not_allowed", "Lists are not open")],
    }),
    "money-only-owner": shot(dates, "Money isn't open to you", {
      rules: [reject(datesRead, "not_allowed", "Money is not open")],
    }),
    loading: shot(dates, "Loading dates"),
    ...failureFamily("dates", ["offline", "busy", "device-refused", "not-allowed"], (_text, kind) =>
      kind === "offline"
        ? shot(dates, "Check your connection to the server", {
            witness: {
              text: "Check your connection to the server",
              alongside: [{ text: "Couldn't load your dates", inViewport: true }],
            },
          })
        : unavailable(
            "kinReadDates drops the failure cause. Dates displays either its generic connection error or the page-level Money refusal, not this reason's distinct copy.",
          ),
    ),
    none: shot(dates, "Nothing with a date here", {
      rules: [replace(datesRead, { rows: [], total: 0, nextCursor: null, asOf: fakeAt })],
    }),
    many: shot(dates, "Booking flow ready", {
      witness: {
        text: "Booking flow ready",
        alongside: [{ text: "Design the booking flow screens", inViewport: true }],
      },
    }),
    problem: unavailable(
      "All dates has no date mutation. The cited Notice belongs to KinListWatchControls, on a list's watch settings, not this screen.",
    ),
  }),
  ...area("credit-note", {
    actions: atRecord(note, "Issue", {
      steps: [scrollTo("Issue")],
      witness: {
        text: "Issue",
        type: "Button",
        alongside: [{ text: "Credit note", inViewport: true }],
      },
    }),
    confirm: atRecord(note, "Still owed", {
      steps: [scrollTo("Issue"), tap("Issue")],
      witness: { text: "It takes", alongside: [{ text: "owes on", inViewport: true }] },
    }),
    "draft-form": atRecord(invoice, "Save draft", { steps: addNote }),
    problem: atRecord(invoice, "The fixture could not draft this credit note", {
      steps: [
        ...addNote,
        { do: "wait", target: "Save draft" },
        { do: "type", value: "25" },
        {
          do: "type",
          target: 'role=textfield label="Reason"',
          value: "Ambermill paper adjustment",
        },
        scrollTo("Save draft"),
        tap("Save draft"),
      ],
      rules: [
        reject(
          "kin.work.draftCreditNote",
          "invalid_state",
          "The fixture could not draft this credit note.",
        ),
      ],
    }),
  }),
  ...area("day-field", {
    none: shot(company + "/work", "No date", { steps: task }),
    set: shot(company + "/work", "Tomorrow", {
      steps: [...task, tap("Due, No date"), tap("Tomorrow")],
      witness: { text: "Tomorrow", absentText: ["Next month"] },
    }),
    "month-grid": shot(company + "/work", "Next month", {
      steps: [...task, tap("Due, No date")],
      witness: { text: "Next month", alongside: [{ text: "Previous month", inViewport: true }] },
    }),
  }),
  ...area("goal-form", {
    ready: shot("kin", "Money received", {
      steps: goal,
      witness: { text: "Money received", alongside: [{ text: "Tasks done", inViewport: true }] },
    }),
  }),
  ...area("country-first", {
    button: shot("kin", "Choose country", {
      setup: unsetCountry,
      steps: [tap("Money")],
      witness: { text: "Choose country", type: "Button" },
    }),
    field: shot("kin", "Choose your company's country first", {
      setup: unsetCountry,
      steps: [...goal, scrollTo("Target")],
      witness: {
        text: "Choose your company's country first",
        alongside: [{ text: "Target", inViewport: true }],
      },
    }),
  }),
  ...area("entry-edit", {
    loading: unavailable(
      "The editor has no deep link, and the only normal navigation opens it from a Work item that already holds the identical workItem query. The editor's initial-loading branch has no cold phone entry point.",
    ),

    gone: unavailable(
      "KinEntryEdit has no deep link. The route-level invalid-key check cannot be reached from any public entry editor launcher.",
    ),
    "gate-refused": unavailable(
      "The entry page removes edit actions for roles lacking update permission, and KinEntryEdit is not linked. A permission change after opening is a different workflow.",
    ),
    problem: atRecord(note, "Fixture reason not saved", {
      steps: [scrollTo(reasonRow), tap(reasonRow), type("Reason", " revised"), tap("Save")],
      rules: [reject("kin.work.update", "invalid_state", "Fixture reason not saved.")],
    }),
    "gone-after-load": atRecord(note, "This entry isn't here any more", {
      steps: [scrollTo(reasonRow), tap(reasonRow), { do: "wait", target: "Reason" }],
      afterSteps: async (sim) => {
        const key = await note(sim);
        const item = decodeDetail(await sim.rpc("owner", "kin.work.get", { key }));
        const work = decodeSummary(await sim.rpc("owner", "kin.work.summary"));
        const blocked = reject("kin.work.get", "not_found", "Fixture entry is no longer visible.");
        await sim.addRule({ ...blocked, match: { ...blocked.match, payloadContains: { key } } });
        const listeners = await sim.inject("kin.work.subscribe", {
          _tag: "removed",
          seq: Math.max(item.seq ?? 0, work.seq) + 1,
          key,
          list: item.list,
        });
        if (listeners === 0) throw new Error("The entry editor has no active Work listener");
      },
      ruleHits: ["kin.work.get:not_found"],
    }),
    discard: unavailable(
      "TypedEdit closes directly through onClose. It does not install a dirty-form guard or a discard dialog.",
    ),
    "files-none": file("No files in your chats yet", {
      rules: [replace("kin.work.files", { files: [], nextCursor: null })],
    }),
    "files-loading": file("Loading files"),
    ...failureFamily("files", ["offline", "busy", "device-refused", "not-allowed"], (text, kind) =>
      kind === "offline"
        ? file(text, {
            witness: { text, alongside: [{ text: "Couldn't load your files", inViewport: true }] },
          })
        : unavailable(
            "useKinWorkFiles stores only nullable files, not the failure cause; the editor renders the same connection text and retry for this outcome.",
          ),
    ),
    "change-problem": atRecord(note, "Fixture date not saved", {
      steps: [tap("No date"), ...dateChange],
      rules: [reject("kin.work.update", "invalid_state", "Fixture date not saved.")],
    }),
  }),
};
