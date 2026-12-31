import { msg } from "gt-i18n";

type Update = readonly [revision: string, line: string | null];

const MORE_CATEGORIES = msg("There are more categories, such as groceries, health and education.");

const FROM_DEAL = msg("You can start a quote or invoice from a deal.");

/** Newest first. Prepend the definition's hash and what changed for people, or null for no visible change. */
export const avalonStarterUpdates: Readonly<Record<string, ReadonlyArray<Update>>> = {
  bank: [
    ["53df7df5f36c6ef3", msg("Bookkeepers can now see account balances.")],
    [
      "bdb8a9fd48951010",
      msg(
        "Statement lines must fall within the statement period. Remove a bank match before reversing a payment.",
      ),
    ],
    [
      "73cbcb6dd86fad8f",
      msg("New accounts start today. Bookkeepers can match bank lines to income."),
    ],
    ["75bf576828a61791", null],
    ["a9054ddc66292699", null],
    ["4a36cc0b31d7715a", msg("Your balance can now stay up to date from your bank's emails.")],
    ["a893c65e5c739d83", null],
  ],
  clients: [
    ["b92dad1326864a03", msg("You can start a task, deal, project or invoice from a client.")],
    [
      "188a5d40846c5ddd",
      msg(
        "You can keep people who are neither client nor vendor, such as a school or a donor, under Other.",
      ),
    ],
    ["09f7154a6b45dde5", null],
  ],
  deals: [
    ["70d32b1f5271a5a5", FROM_DEAL],
    ["24ff3d4483e3279d", null],
  ],
  invoices: [
    [
      "c448db9f33ace5c1",
      msg("Invoice tax notes now reflect your registration and any export undertaking on file."),
    ],
    [
      "352a9c21a562f849",
      msg(
        "Sent invoices no longer allow amount or tax edits; void and reissue or give a credit note instead. Repeating invoices follow the client's current details; clear old details on any repeat draft already waiting.",
      ),
    ],
    [
      "19b169cece117975",
      msg(
        "Credit notes now share the invoice tax down to the last coin. Voiding one leaves the others unchanged.",
      ),
    ],
    ["73a90a3cc2ca63eb", FROM_DEAL],
    [
      "2513e56689eb6006",
      msg(
        "You can split an advance across invoices. Issuing a repeating invoice prepares the next draft. Quotes start with 30 days to respond.",
      ),
    ],
    [
      "c693bafa1b9e371e",
      msg("You can record income nobody was billed for, such as a gift, a grant or a salary."),
    ],
    ["269913234e7a762d", msg("A client's terms, such as net 15, now set when an invoice is due.")],
    ["ad01c801dabc485a", null],
  ],
  overview: [
    ["c89e8449858a642b", msg("Payments in now lists and totals only money received.")],
    [
      "44642cb7c9ffa967",
      msg("What you received now counts other income too, such as a gift, a grant or a salary."),
    ],
    ["c69c2147ed45d766", null],
  ],
  plans: [
    ["4c5d9dcd84acfa83", msg("Once you end a budget, you can set a new one for the same thing.")],
    [
      "9a4e9114b6de378e",
      msg("Owners see over-budget alerts in Waiting on you and the morning check-in."),
    ],
    [
      "a7f9a2f3f2ebfccf",
      msg("A budget starts again each month by itself, and can cover everything you spend."),
    ],
    [
      "9e597f1bf298eae9",
      msg(
        "Dates repeat when finished. Goals ask for the right target, and watched numbers flag overdue readings and limits.",
      ),
    ],
    ["66e38c1929906177", msg("Money goals and what you kept now count other income too.")],
    [
      "7d461c59bfd035f5",
      msg("You can now have someone else look after the dates, as Dates keeper."),
    ],
    ["b413a14ce0880091", MORE_CATEGORIES],
    [
      "b2a0f0aff5ac5d88",
      msg("Adding a date asks only what, when and who. What was filed now says done."),
    ],
    ["92b2249d3d1f108e", msg("What you filed, reached or stopped watching now has its own list.")],
    ["0dec51f66fa565fc", null],
  ],
  projects: [
    [
      "c847bbd33a7a9de2",
      msg("Projects keep the deal’s client. You can start an invoice or expense from a project."),
    ],
    ["834e9bfbfdbcc7b6", msg("You can add a task with just its milestone.")],
    [
      "3afef63e1eb78b03",
      msg("A project asks for rates, hours and renewal only once you say how it is billed."),
    ],
    ["71058b238bd628cb", null],
  ],
  spending: [
    ["8d8f7758ec27aacc", null],
    [
      "844a6b0da8c8e66b",
      msg(
        "A subscription says who pays for it and whether they get it back. It renews when its payment is there, and asks once when nothing came.",
      ),
    ],
    ["74a6ae3791e18fec", msg("A hidden project's subscriptions are now hidden from its lead too.")],
    ["3c5fd882ace0ba53", msg("Repayments keep the name of the person paid back.")],
    [
      "e309d6321106ff8a",
      msg("Once an expense is paid, take the payment back before changing who paid."),
    ],
    [
      "f2c0400eaba8718d",
      msg(
        "Repeating bills come back on their due date. Subscriptions roll forward to the next renewal.",
      ),
    ],
    [
      "26488efc2d6d9f48",
      msg("You can now have someone else add and pay bills, as Spending keeper."),
    ],
    [
      "cb80cb2247fdcc0f",
      msg(
        'Marking an expense paid no longer asks how, and "Funded by" is now "Paid personally by".',
      ),
    ],
    ["333335b6fd37b643", MORE_CATEGORIES],
    [
      "8c82a4c425311b73",
      msg("Your team can add what they paid themselves, and you're asked to pay them back."),
    ],
    ["1cbf8ba7ee038f02", null],
  ],
  tasks: [
    ["830a61d3870bf685", msg("A repository is asked only for an issue.")],
    ["76791379e84acec4", null],
  ],
};

export function avalonStarterNews(updates: ReadonlyArray<Update>, since: string) {
  const lines: string[] = [];
  for (const [revision, line] of updates) {
    if (revision === since || lines.length === 3) break;
    if (line !== null) lines.push(line);
  }
  return lines;
}
