import { KIN_MONEY_PARTS } from "@t3tools/contracts";
import { moneyAmount } from "../../../scenarios/money/fixtures.ts";
import type { PhoneStep } from "../chat-shell.ts";
import type { SimScenario } from "../../../types.ts";
import type { PhoneWitness } from "../../witness.ts";
import type { PhoneOverride } from "../chat-shell.ts";
import {
  authoredRecipe,
  authoredSteps,
  confirm,
  contains,
  finance,
  held,
  moneyTab as money,
  moreMoney as more,
  moneyView as onMoney,
  reveal,
  root,
  tap,
  type,
  view as on,
  type RecipeView,
} from "./steps.ts";

const invoices = `${root}/lists/invoices`;
const expenses = `${root}/lists/expenses`;
const invoice = `${root}/work/INV-1`;
const company = `${root}/company`;
const look = [...money, ...reveal("To look at")];
const rates = [...more, ...reveal("Exchange rates")];
const budgets = [...more, ...reveal("Budgets")];
const receipts = [...more, ...reveal("Receipts")];
const applyReceipt = [...receipts, ...reveal("Set against invoice")];
const forecastLabel = "Next 30 days";
const forecast = [...money, ...reveal(forecastLabel)];
const changed = "This changed while you were looking at it.";
const invalid = "This money request did not complete.";
const notSaved =
  "That didn't go through. Avalon Flow isn't answering right now. Try again in a moment.";
const heldMoneyWrites: Readonly<Record<string, string>> = {
  "expense.save-pending": "hold.kin.work.newExpense",
  "invoice.credit-applying": "hold.kin.work.makeReceipt",
  "invoice.unvoid-pending": "hold.kin.work.unvoid",
  "look.suggested-decline": "hold.kin.work.decline",
  "look.suggested-keep": "hold.kin.work.confirm",
  "invoice.issue-number-loading": "hold.kin.work.nextNumber",
  "invoice.templates-loading": "hold.kin.docs.recipes",
  "payment.unapply-pending": "hold.kin.work.unapplyCredit",
  "payment.undo-split-pending": "hold.kin.work.undoCreditPayment",
  "quote.accept-pending": "hold.kin.work.update",
  "quote.decline-pending": "hold.kin.work.void",
};
const forecastPart = KIN_MONEY_PARTS[2];
const forecastRead: Readonly<Record<string, PhoneWitness>> = {
  [`${forecastPart}.loading`]: { text: "Loading…", exact: true },
  [`${forecastPart}.read-conflict`]: { text: changed },
  [`${forecastPart}.read-invalid`]: { text: invalid },
};
const invoicePdf = [tap("More"), tap("Make its PDF")];
const add = (label: string): readonly PhoneStep[] => [
  ...money,
  tap("Add"),
  { do: "tap", target: contains(label) },
];
const expense = add("Expense");
const newReceipt = add("Receipt");
const expenseFields = [
  ...expense,
  type("What it was", "Draft stock for the proof run"),
  type("Amount", "1250"),
];
const billBatch = `${root}/bills?batch=sim-paper-week`;
const openBillFix = reveal("Fix and keep: Moss Paperworks,");
const seek = (label: string): PhoneStep => ({ do: "scroll", target: contains(label) });
const sayWho = [...money, ...reveal("Say who paid"), tap("Meera Iyer")];
const namePartner = [...sayWho, tap("Still owed")];
const alert = (text: string): PhoneWitness => ({
  text,
  exact: true,
  alongside: [{ text: "Cancel", type: "Button", inViewport: true }],
});
const partialPayment = moneyAmount(120_000);
const unapplyTitle = `Un-apply the ${partialPayment} credit?`;
const undoSplitTitle = "Undo everything B-28 paid?";
const openUndoSplit = [seek("From B-28 with other invoices"), tap("Undo")];

const bankList = on(company, [seek("Couldn't load bank alert addresses")], {
  text: "Couldn't load bank alert addresses",
  type: "Button",
  alongside: [{ text: "Try again", type: "Button", inViewport: true }],
});
const addAddressButton = 'label="Add address" role="button"';
const bankAdd: readonly PhoneStep[] = [
  { do: "scroll", target: addAddressButton },
  { do: "tap", target: addAddressButton },
];
const invoiceDeclares = on(invoice, []);
const preview = on(invoice, [...invoicePdf, tap("Preview")]);
const entryList = on(invoices, []);
const invoiceListRetry = (detail: string) =>
  on(invoices, [], {
    text: detail,
    alongside: [
      { text: "Couldn't load this list", inViewport: true },
      { text: "Try again", type: "Button", inViewport: true },
    ],
  });
const quoted = (key: string, steps: readonly PhoneStep[] = [], witness?: string | PhoneWitness) =>
  on(`${root}/work/${key}`, steps, witness);

const exactViews: Readonly<Record<string, RecipeView>> = {
  "receipts.empty-fold-hidden": onMoney([...more, seek("Upload a statement")], {
    text: "Upload a statement",
    alongside: [{ text: "More", exact: true }],
    withoutText: ["Receipts"],
  }),
  "bank-senders.add-failed": on(company, [
    ...bankAdd,
    type("Alert email address", "alerts@birch-bank.example"),
    type("Bank name", "Birch Bank"),
    type("Account endings", "7142"),
    tap("Add address"),
  ]),
  "bank-senders.add-form": on(company, bankAdd, "Nothing is marked paid without a tap."),
  "bank-senders.busy": bankList,
  "bank-senders.conflict": on(company, [], {
    text: "This changed while you were looking at it.",
    scroll: "down",
    minimumHeight: 28,
    withoutText: ["Couldn't load bank alert addresses. Try again."],
  }),
  "bank-senders.invalid": on(company, [seek("This money request did not complete.")]),
  "bank-senders.loading": on(
    company,
    [seek("Loading bank alert addresses")],
    "Loading bank alert addresses",
  ),
  "bank-senders.offline": bankList,
  "bank-senders.one": on(company, [seek("balance-notifications@cedar-mutual.example")]),
  "bank-senders.ready": on(company, [seek("Waiting for the owner")]),
  "bank-senders.remove-confirm": on(company, [...reveal("Remove")], {
    text: "Remove balance-notifications@cedar-mutual.example?",
    alongside: [
      { text: "Remove address", type: "Button" },
      { text: "Cancel", type: "Button" },
    ],
  }),
  "bank-senders.remove-refused": on(company, [...reveal("Remove"), tap("Remove address")]),
  "bank.reconciliation": on(finance, []),
  "bank.reconciliation-superseded": on(finance, []),
  "bank.statements-not-counted": onMoney([
    ...money,
    ...reveal("In the bank"),
    seek("Not counted yet"),
  ]),
  "behind.empty": onMoney([...money, ...reveal("Rhea Kapoor is owed")]),
  "behind.many": onMoney([...money, ...reveal("Rhea Kapoor is owed")], {
    text: "160 expenses they paid",
    alongside: [{ text: "Paper swatches – order 1", inViewport: true }],
  }),
  "behind.one": onMoney([...money, ...reveal("Rhea Kapoor is owed")]),
  "bills.batch-fix": on(billBatch, openBillFix, {
    text: "Still needed: date",
    alongside: [{ text: "Keep", type: "Button", inViewport: true }],
  }),
  "bills.fix-date-required": on(billBatch, [...openBillFix, tap("Keep")]),
  "bills.fix-discard": on(billBatch, [...openBillFix, type("Amount", "740"), tap("Close")], {
    text: "Discard this expense?",
    alongside: [{ text: "Discard", type: "Button" }],
  }),
  "bills.fix-save-refused": on(billBatch, [
    ...openBillFix,
    ...reveal("Date"),
    ...reveal("Today"),
    tap("Keep"),
  ]),
  "budget.form": onMoney(add("Set a budget")),
  "budget.form-problem": onMoney([...add("Set a budget"), tap("Save budget")]),
  "budget.read-conflict": onMoney(budgets, {
    text: "This changed while you were looking at it.",
    alongside: [{ text: "Budgets", type: "Button", expanded: true, inViewport: true }],
    minimumHeight: 28,
  }),
  "budget.read-invalid": onMoney(budgets, {
    text: "This money request did not complete.",
    alongside: [{ text: "Budgets", type: "Button", expanded: true, inViewport: true }],
  }),
  "budget.remove-confirm": onMoney(
    [...budgets, ...reveal("Paper Room"), ...reveal("Remove budget")],
    {
      text: "Remove this budget?",
      alongside: [
        { text: "Remove budget", type: "Button" },
        { text: "Cancel", type: "Button" },
      ],
    },
  ),
  "expense.discard": onMoney([...expenseFields, tap("Close")], {
    text: "Discard this expense?",
    alongside: [{ text: "Discard", type: "Button" }],
  }),
  "expense.new": onMoney(expense, "What it was"),
  "expense.save-pending": onMoney([...expenseFields, tap("Save expense")], {
    text: "What it was",
    valueIncludes: "Draft stock for the proof run",
    rendered: { host: "ActivityIndicatorView" },
    alongside: [{ text: "New expense", exact: true }],
  }),
  "expense.save-refused": onMoney([...expenseFields, tap("Save expense")], {
    text: notSaved,
    scroll: "up",
    minimumHeight: 14,
  }),
  "home.bank-conflict": onMoney(money, {
    text: "This changed while you were looking at it.",
    scroll: "down",
    minimumHeight: 28,
  }),
  "home.bank-invalid": onMoney(money, {
    text: "This money request did not complete.",
    scroll: "down",
  }),
  "home.bank-estimate": onMoney(money, "Estimate"),
  "home.goals": onMoney([...more, ...reveal("Goals")], {
    text: "Goals",
    type: "Button",
    expanded: true,
  }),
  "home.not-read": onMoney(money),
  "home.nothing-owed": onMoney(money, {
    text: "Nothing owed either way",
    exact: true,
    scroll: "down",
  }),
  "home.partners-many": onMoney([...money, seek("Meera Iyer holds")]),
  "home.recent": onMoney([...money, seek("North Orchard sample deposit")]),
  "invoice.credit-applying": on(invoice, [tap("Apply"), tap("Apply")], held("Apply")),
  "invoice.credit-available": on(invoice, [seek("Apply")], {
    text: "Apply",
    type: "Button",
    enabled: true,
  }),
  "invoice.credit-confirm": on(invoice, [...reveal("Apply")]),
  "invoice.documents-empty": on(invoice, [...reveal("Details")]),
  "invoice.documents-one": on(invoice, [seek("December retainer, issued PDF copy 1")], {
    text: "December retainer, issued PDF copy 1",
    type: "Button",
    scroll: "down",
    minimumHeight: 30,
  }),
  "invoice.draft": invoiceDeclares,
  "invoice.file-pending": on(
    invoice,
    [
      ...invoicePdf,
      tap("Preview"),
      { do: "wait", target: "Actions Menu" },
      tap("Close"),
      tap("File it"),
    ],
    { ...held("File it"), rendered: { host: "ActivityIndicatorView" } },
  ),
  "invoice.foreign-estimate": on(invoice, [...reveal("Total about")]),
  "invoice.foreign-missing": invoiceDeclares,
  "invoice.foreign-set-rate": on(invoice, [...reveal("Set a rate for AED")], {
    text: "Currency",
    valueIncludes: "AED",
    scroll: "down",
  }),
  "invoice.foreign-settled": invoiceDeclares,
  "invoice.issue-number-loading": on(invoice, [...reveal("Issue invoice")], {
    ...held("Issue invoice"),
    rendered: { host: "ActivityIndicatorView" },
  }),
  "invoice.issue-refused": on(invoice, [...reveal("Issue invoice"), tap("Issue")]),
  "invoice.line-invalid": on(invoice, [
    ...invoicePdf,
    tap("Add line"),
    type("What, line 1", "Proof reprint"),
    tap("Preview"),
  ]),
  "invoice.lines-loading": on(invoice, invoicePdf),
  "invoice.new": on(invoices, [tap("New invoice")]),
  "invoice.new-discard": on(
    invoices,
    [tap("New invoice"), type("What it's for", "Proof reprint"), tap("Close")],
    alert("Discard this invoice?"),
  ),
  "invoice.new-no-client": on(invoices, [tap("New invoice"), tap("Save draft")]),
  "invoice.no-payments": on(invoice, [seek("No payments yet.")]),
  "invoice.preview-no-file": preview,
  "invoice.preview-pending": preview,
  "invoice.preview-ready": on(invoice, [...invoicePdf, tap("Preview")], {
    text: "Actions Menu",
    type: "Button",
    exact: true,
    alongside: [{ text: "Ambermill Studio LLP", inViewport: true }],
  }),
  "invoice.preview-refused": preview,
  "invoice.sent": on(invoice, [seek("Sent to accounts+1@orbitdental.example")]),
  "invoice.templates-empty": on(invoice, invoicePdf, {
    text: "No invoice template yet",
    alongside: [{ text: "Ask an agent to set one up.", inViewport: true }],
  }),
  "invoice.templates-loading": on(invoice, invoicePdf, {
    text: "Make its PDF",
    rendered: { host: "ActivityIndicatorView" },
    withoutText: ["Preview", "Couldn't load your templates", "No invoice template yet"],
  }),
  "invoice.unvoid-pending": on(invoice, [...reveal("Undo void")], held("Undo void")),
  "invoice.void-confirm": on(invoice, [tap("More"), tap("Void")], alert("Void this invoice?")),
  "list.expenses-bills-added": on(expenses, []),
  "list.invalid-link": on(`${root}/lists/INVALID`, []),
  "list.invoices-client-narrowed": on(
    invoices,
    [...reveal("Any client"), ...reveal("Orbit Dental Care")],
    "Showing Orbit Dental Care",
  ),
  "list.invoices-busy": invoiceListRetry(
    "Avalon Flow isn't answering right now. Try again in a moment.",
  ),
  "list.invoices-offline": invoiceListRetry("Check your connection to the server and try again."),
  "list.invoices-by-month": on(invoices, [tap("Filters"), tap("Group by"), tap("Month")]),
  "list.invoices-loading": on(invoices, [], {
    text: "Loading entries",
    rendered: { host: "ActivityIndicatorView" },
  }),
  "list.invoices-table": on(invoices, [tap("Filters"), tap("View"), tap("Table")], "Date"),
  "look.suggested": onMoney([...look, seek("Printed sample pack")]),
  "look.suggested-decline": onMoney(
    [...look, ...reveal("Not needed: Printed sample pack")],
    held("Not needed: Printed sample pack"),
  ),
  "look.suggested-keep": onMoney(
    [...look, ...reveal("Keep: Printed sample pack")],
    held("Keep: Printed sample pack"),
  ),
  "look.suggested-refuse": onMoney([...look, ...reveal("Keep: Printed sample pack")]),
  "month.categories": onMoney([...money, ...reveal("This month"), seek("Spent by category")]),
  "partners.match-chooser": onMoney([...money, ...reveal("Who is this?")]),
  "partners.match-pending": onMoney([...money, ...reveal("Who is this?"), tap("Meera Iyer")], {
    text: "printing-reimbursements@moss-paperworks.example",
    rendered: {
      text: "An imported address no teammate is matched to yet · Saving…",
      minimumHeight: 14,
    },
  }),
  "partners.say-chooser": onMoney(sayWho, "Still owed"),
  "partners.say-dialog": onMoney(namePartner),
  "partners.say-conflict": onMoney([...namePartner, tap("Confirm")]),
  "partners.say-pending": onMoney([...namePartner, tap("Confirm")], {
    text: "personally-paid-for-paper-stock@north-orchard-printing-workshop.example",
    scroll: "down",
    rendered: {
      text: "1 imported expense since Wed, Dec 2, counted as the company's own until you say · Saving…",
      minimumHeight: 14,
    },
  }),
  "partners.to-name": onMoney([...money, seek("Partners to name")]),
  "payment.receipted": on(invoice, [seek("RCT-SIM-050")]),
  "payment.refused": on(invoice, [
    ...reveal("Record payment"),
    type("Amount received", "1200"),
    tap(`Record ${partialPayment} received`),
  ]),
  "payment.unapply-credit": on(invoice, [...reveal("Un-apply")]),
  "payment.unapply-pending": on(
    invoice,
    [...reveal("Un-apply"), confirm(unapplyTitle, "Un-apply")],
    held("Un-apply"),
  ),
  "payment.undo-split-confirm": on(invoice, openUndoSplit, alert(undoSplitTitle)),
  "payment.undo-split-pending": on(invoice, [...openUndoSplit, confirm(undoSplitTitle, "Undo")], {
    ...held("Undo"),
    alongside: [{ text: "From B-28 with other invoices", inViewport: true }],
  }),
  "quote.accept-pending": quoted("QT-2", [...reveal("Mark accepted")], held("Mark accepted")),
  "quote.decline-pending": quoted("QT-2", [...reveal("Mark declined")], held("Mark declined")),
  "quote.ready": quoted("QT-1", [seek("Make invoice")]),
  "quote.invoice-refused": quoted("QT-1", [...reveal("Make invoice")]),
  "quote.invoiced": quoted("QT-1", [...reveal("Make invoice")]),
  "quote.list": onMoney([...more, ...reveal("Quotes")], {
    text: "Quotes",
    type: "Button",
    expanded: true,
  }),
  "quote.send-confirm": quoted("QT-2", [...reveal("Mark sent")], alert("Mark this quote sent?")),
  "quote.send-pending": quoted(
    "QT-2",
    [...reveal("Mark sent"), confirm("Mark this quote sent?", "Mark sent")],
    held("Mark sent"),
  ),
  "quote.unaccept-pending": quoted("QT-1", [...reveal("Not accepted")], held("Not accepted")),
  "quote.undecline-pending": quoted("QT-2", [...reveal("Undo declined")], held("Undo declined")),
  "rates.invalid": onMoney([...rates, tap("Save rate")]),
  "rates.remove-pending": onMoney([...rates, ...reveal("Remove")], held("Remove")),
  "receipts.new": onMoney(newReceipt),
  "receipts.new-refused": onMoney([...newReceipt, type("Amount", "1320"), tap("Make receipt")], {
    text: notSaved,
    scroll: "up",
    minimumHeight: 14,
  }),
  "subscriptions.many": on(`${root}/subscriptions`, [seek("Press scheduling")]),
};

function sharedView(name: string): RecipeView | undefined {
  if (name.startsWith("budget.")) return onMoney(budgets);
  if (name.startsWith("home.bank-")) return onMoney(money);
  if (name.startsWith("invoice.templates-")) return on(invoice, invoicePdf);
  if (name.startsWith("list.invoices-") && name !== "list.invoices-client-narrowed")
    return entryList;
  if (name.startsWith("rates.")) return onMoney(rates);
  if (name.startsWith("receipts.apply-")) return onMoney(applyReceipt);
  if (name.startsWith("receipts.") && name !== "receipts.empty-fold-hidden")
    return onMoney(receipts);
  if (name.startsWith("subscriptions.")) return on(`${root}/subscriptions`, []);
  switch (name) {
    case "statement.applying":
      return on(finance, [tap("Scroll to end"), tap("Confirm all 1")], held("Confirm all 1"));
    case "statement.password-locked":
      return on(finance, [], {
        text: "The password goes to Avalon Flow only.",
        alongside: [{ text: "Password for Cedar-December.pdf", inViewport: true }],
      });
    case "statement.password-sending":
      return on(
        finance,
        [type("Password for Cedar-December.pdf", "fictional-statement-password"), tap("Open")],
        held("Open"),
      );
    case "statement.rereading":
      return on(finance, [tap("Read again")], held("Read again"));
    case "statement.undone":
      return on(finance, [tap("Scroll to end")], {
        text: "Undone: nothing from this statement is recorded. Confirm again when it's right.",
        minimumHeight: 12,
      });
    case "statement.undoing":
      return on(finance, [tap("Undo this statement")], held("Undo this statement"));
    default:
      return name.startsWith("statement.") ? on(finance, []) : undefined;
  }
}

export function moneyOverride(scenario: SimScenario): PhoneOverride | undefined {
  if (!scenario.id.startsWith("money.")) return undefined;
  const name = scenario.id.slice("money.".length);
  if (scenario.open.phone === `Money → ${forecastLabel}`) {
    const witness = forecastRead[name];
    const recipe = authoredRecipe(
      scenario,
      onMoney(
        [...forecast, ...authoredSteps(scenario)],
        witness === undefined
          ? undefined
          : { ...witness, alongside: [{ text: forecastLabel, exact: true, inViewport: true }] },
      ),
    );
    return recipe && "route" in recipe && witness
      ? { ...recipe, ruleHits: scenario.rules?.map(({ id }) => id) ?? [] }
      : recipe;
  }
  if (name === "rates.save-pending") {
    const edit = authoredSteps(scenario).slice(1);
    return authoredRecipe(scenario, onMoney([...rates, ...edit], held("Save rate")));
  }
  const view = exactViews[name] ?? sharedView(name);
  const recipe = view && authoredRecipe(scenario, view);
  if (!recipe || !("route" in recipe)) return recipe;
  const heldWrite = heldMoneyWrites[name];
  if (heldWrite !== undefined) return { ...recipe, ruleHits: [heldWrite] };
  if (
    name === "bank-senders.busy" ||
    name === "bank-senders.conflict" ||
    name === "home.bank-conflict" ||
    name === "home.bank-invalid" ||
    name === "invoice.file-pending" ||
    name === "expense.save-refused" ||
    name === "receipts.new-refused" ||
    name === "partners.match-pending" ||
    name === "partners.say-pending" ||
    name === "bank-senders.offline" ||
    name === "receipts.empty-fold-hidden"
  ) {
    return { ...recipe, ruleHits: scenario.rules?.map(({ id }) => id) ?? [] };
  }
  return recipe;
}
