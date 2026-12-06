import {
  concern,
  dealKey,
  dealRoute,
  fail,
  fill,
  hold,
  ids,
  phoneDeal,
  scene,
  scrollTo,
  see,
  tap,
} from "./shared.ts";
import {
  date,
  deal,
  dealConcern,
  dealTitle,
  loss,
  pageReply,
  promise,
  promiseTitle,
  quote,
  quoteTitle,
  step,
  stepTitle,
} from "./deal-fixtures.ts";

const open = { web: dealRoute, phone: phoneDeal };
const page = (...states: string[]) => ids("web.deal-page", ...states);
const button = (name: string) => `role=button[name="${name}"]`;
const disabledButton = (name: string) => `${button(name)}[disabled=true]`;
const move = "kin.work.moveDeal";
const update = "kin.work.updateDeal";
const moveRefusal = "This deal cannot move until the quote is reviewed.";
const accepted = pageReply({ deal: deal(0, { quote, next: step() }), steps: [step()] });
const lost = pageReply({ deal: deal(0, { state: "lost", closedAt: date, lostReason: loss }) });
const won = pageReply({ deal: deal(0, { state: "won", closedAt: date, quote }) });

export const first = scene("deal-page-open", {
  title: "An open deal with no next step yet",
  covers: [
    ...page(
      "badge-pill-deal-state",
      "variant-deal-state-open",
      "empty-page-steps-length-0",
      "variant-deal-state-open-next-null",
    ),
    "phone.deal.open",
  ],
  open,
  rules: [pageReply()],
  settle: "No next step",
});

export const followUp = scene("deal-page-one-step", {
  title: "An open deal with one next step",
  covers: page("empty-page-steps-length-0.one"),
  open,
  rules: [pageReply({ deal: deal(0, { next: step() }), steps: [step()] })],
  settle: button(stepTitle),
});

export const manySteps = scene("deal-page-huge-steps", {
  title: "An open deal with 180 follow-ups",
  covers: page("empty-page-steps-length-0.huge"),
  open,
  rules: [
    pageReply({
      deal: deal(0, { next: step() }),
      steps: Array.from({ length: 180 }, (_, index) => ({
        ...step(index),
        title:
          index === 0
            ? "Sample review: " +
              "confirm the recycled paper and binding specification ".repeat(4).trim()
            : step(index).title,
      })),
    }),
  ],
  steps: [scrollTo("Sample follow-up 4")],
  settle: "Sample follow-up 4",
});

export const lostWithReason = scene("deal-page-lost", {
  title: "A lost deal with its reason",
  covers: page("badge-pill-deal-state", "variant-deal-state-lost-deal-lostreason-undefined"),
  open,
  rules: [lost],
  settle: `Why: ${loss}`,
});

export const wonWithQuote = scene("deal-page-won", {
  title: "A won deal with project and invoice actions",
  covers: [
    ...page("variant-props-onstartproject-null-caninvoice-deal-quote-unde"),
    "phone.deal.actions",
  ],
  open,
  rules: [won],
  settle: "Start a project",
});

export const movePending = scene("deal-page-move-pending", {
  title: "A stage change with the move controls disabled",
  covers: page(
    "pending-kin-deals-movetostage",
    "pending-kin-deals-won",
    "pending-kin-deals-lost",
    "pending",
  ),
  open,
  rules: [pageReply(), hold(move)],
  steps: [
    tap("Move to In talks"),
    see(disabledButton("Lost")),
    see(disabledButton(`Move to… ${dealTitle}`)),
  ],
  settle: disabledButton("Won"),
});

export const moveFailed = scene("deal-page-move-refused", {
  title: "A deal move is refused",
  covers: [...page("banner-error"), "phone.deal.problem"],
  open,
  rules: [pageReply(), fail(move, "not_allowed", moveRefusal)],
  steps: [tap("Move to In talks")],
  settle: moveRefusal,
});

export const reopenPending = scene("deal-page-reopen-pending", {
  title: "Reopening a lost deal while the host waits",
  covers: page("pending-kin-deals-reopen"),
  open,
  rules: [lost, hold(move)],
  steps: [tap("Reopen")],
  settle: disabledButton("Reopen"),
});

export const acceptedQuote = scene("deal-page-accepted-quote", {
  title: "An accepted quote offers to mark the deal won",
  covers: page("variant-deal-state-open-deal-quote-accepted-true-deal-can-mo"),
  open,
  rules: [accepted],
  settle: `${quoteTitle} was accepted. Mark the deal won?`,
});

export const markWonPending = scene("deal-page-mark-won-pending", {
  title: "The accepted quote's Mark won action is still pending",
  covers: page("pending-kin-deals-markwon"),
  open,
  rules: [accepted, hold(move)],
  steps: [tap("Mark won")],
  settle: disabledButton("Mark won"),
});

const invoiceButton = `Invoice from ${quoteTitle}`;
const invoiceProblem = "The quote currency is no longer valid for this client.";
export const invoicePending = scene("deal-page-invoice-pending", {
  title: "Creating an invoice from the won deal",
  covers: page("pending-2"),
  open,
  rules: [won, hold("kin.work.invoiceFromQuote")],
  steps: [tap(invoiceButton)],
  settle: disabledButton(invoiceButton),
});

export const invoiceFailed = scene("deal-page-invoice-refused", {
  title: "The invoice from quote is refused",
  covers: page("banner-error-2"),
  open,
  rules: [won, fail("kin.work.invoiceFromQuote", "invalid_state", invoiceProblem)],
  steps: [tap(invoiceButton)],
  settle: invoiceProblem,
});

export const removeConcernPending = scene("deal-page-remove-concern-pending", {
  title: "Removing a concern while its update is pending",
  covers: page("pending-kin-deals-removeconcern"),
  open,
  rules: [pageReply({ deal: deal(0, { concerns: [dealConcern] }) }), hold(update)],
  steps: [tap(button(`Remove ${concern}`))],
  settle: disabledButton(`Remove ${concern}`),
});

export const ownerMenu = scene("deal-page-owner-menu", {
  title: "Pick who looks after this deal",
  covers: page("menu"),
  open,
  rules: [pageReply()],
  steps: [tap(button("Change who looks after it"))],
  settle: "Meera Iyer",
});

export const ownerPending = scene("deal-page-owner-pending", {
  title: "Changing the person who looks after this deal",
  covers: page("pending-kin-deals-changeowner"),
  open,
  rules: [pageReply(), hold(update)],
  steps: [tap(button("Change who looks after it")), tap("Meera Iyer")],
  settle: disabledButton("Change who looks after it"),
});

export const quoteAbsent = scene("deal-page-no-quote", {
  title: "A deal with a quote picker and no linked quote",
  covers: page("loading-deal-quote-undefined"),
  open,
  rules: [pageReply()],
  steps: [scrollTo(button("Change quote"))],
  settle: button("Change quote"),
});

export const quoteMenu = scene("deal-page-quote-menu", {
  title: "Pick a quote from this client's quotes",
  covers: page("menu-2"),
  open,
  rules: [pageReply()],
  steps: [tap(button("Change quote"))],
  settle: `${quoteTitle} · accepted`,
});

export const quotePending = scene("deal-page-quote-pending", {
  title: "Linking a quote while the update is pending",
  covers: page("pending-kin-deals-changequote"),
  open,
  rules: [pageReply(), hold(update)],
  steps: [tap(button("Change quote")), tap(`${quoteTitle} · accepted`)],
  settle: disabledButton("Change quote"),
});

export const stepPending = scene("deal-page-step-pending", {
  title: "Adding a next step with submit and cancel disabled",
  covers: page("pending-kin-deals-addstep", "pending-cancel"),
  open,
  rules: [pageReply(), hold("kin.work.dealStep")],
  steps: [
    tap("Add a next step"),
    fill('role=textbox[name="Next step"]', stepTitle),
    tap("Add a next step"),
    see(disabledButton("Cancel")),
  ],
  settle: disabledButton("Add a next step"),
});

export const editQuote = scene("deal-page-edit-quote", {
  title: "Quote picker in the Edit deal form",
  covers: page("popover"),
  open: { web: dealRoute, phone: `${phoneDeal} → Edit → Quote` },
  rules: [pageReply()],
  steps: [tap("Edit"), tap('role=combobox[name="Quote"]')],
  settle: `${quoteTitle} · accepted`,
});

export const editPending = scene("deal-page-edit-pending", {
  title: "Saving a private deal while its update waits",
  covers: page("pending-3"),
  open: { web: dealRoute, phone: `${phoneDeal} → Edit` },
  rules: [pageReply(), hold(update)],
  steps: [tap("Edit"), fill("What", "Clinic welcome packs, revised"), tap("Save")],
  settle: 'role=switch[name="Keep private"][disabled=true]',
});

export const promisesEmpty = scene("deal-page-promises-empty", {
  title: "A deal with no promises",
  covers: page("empty-rows-length-0"),
  open,
  rules: [pageReply()],
  steps: [scrollTo("No promises on this deal yet.")],
  settle: "No promises on this deal yet.",
});

export const promisesOne = scene("deal-page-promises-one", {
  title: "A deal with one promise to the client",
  covers: page("empty-rows-length-0.one"),
  open,
  rules: [pageReply({ promises: [promise()] })],
  steps: [scrollTo(promiseTitle)],
  settle: promiseTitle,
});

export const promisesHuge = scene("deal-page-promises-huge", {
  title: "A deal with 180 promises on both sides",
  covers: page("empty-rows-length-0.huge"),
  open,
  rules: [
    pageReply({
      promises: Array.from({ length: 180 }, (_, index) => ({
        ...promise(index),
        title:
          index === 0
            ? `${promiseTitle}: ${"finishes, bindings and colour samples ".repeat(5).trim()}`
            : promise(index).title,
      })),
    }),
  ],
  steps: [scrollTo("Confirm print details for edition 11")],
  settle: "Confirm print details for edition 11",
});

export const promiseMenu = scene("deal-page-promise-menu", {
  title: "Choose whether we or the client made a promise",
  covers: page("menu-kin-promises-ours"),
  open,
  rules: [pageReply()],
  steps: [tap('role=button[name="Add"]')],
  settle: "We promise",
});

export const promisesAbsent = scene("deal-page-promises-absent", {
  title: "A deal from a host that does not send promises",
  covers: page("loading-promises-null"),
  open,
  rules: [pageReply({ promises: undefined })],
  steps: [scrollTo("No next step")],
  settle: "No next step",
});

export const missing = scene("deal-page-missing", {
  title: "A valid link to a missing deal",
  covers: [...page("notice-kin-deals-title"), "phone.deal.gone"],
  open,
  rules: [fail("kin.work.deal", "not_found", "No deal by that number.", { key: dealKey })],
  settle: "This deal is gone, or no longer yours to see.",
});
