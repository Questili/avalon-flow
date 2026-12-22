import * as DateTime from "effect/DateTime";

import type { TransferResult } from "./transfer.ts";

const KIND_LABELS: Readonly<Record<string, string>> = {
  clients: "Clients",
  contacts: "Contacts",
  touches: "Client contacts logged",
  projects: "Projects",
  milestones: "Milestones",
  tasks: "Tasks",
  steps: "Task steps",
  deals: "Deals",
  concerns: "Deal concerns",
  invoices: "Invoices",
  lines: "Invoice lines",
  payments: "Invoice payments",
  credit_notes: "Credit notes",
  advances: "Client advances",
  receipts: "Receipts",
  quotes: "Quotes",
  quote_lines: "Quote lines",
  expenses: "Expenses",
  money_out: "Expense payments",
  subscriptions: "Subscriptions",
  accounts: "Bank accounts",
  statements: "Bank statements",
  bank_lines: "Bank lines",
  explanations: "Bank line answers",
};

const labelOf = (kind: string) => KIND_LABELS[kind] ?? kind.replaceAll("_", " ");

/** Formats the rehearsal or apply outcome in plain words for the company owner. */
export const describeTransfer = (result: TransferResult, dbPath?: string): string => {
  if (result.status === "already_done") {
    const when = DateTime.formatIso(DateTime.makeUnsafe(result.existing.movedAt));
    const total = Object.values(result.existing.counts).reduce((a, b) => a + b, 0);
    return [
      `Already moved to Spaces on ${when} (${total} records across Spaces). Nothing changed.`,
      ...Object.entries(result.existing.counts)
        .filter(([, n]) => n > 0)
        .map(([kind, n]) => `  ${labelOf(kind)}: ${n}`),
    ].join("\n");
  }

  const lines: Array<string> = [];
  if (result.dryRun) {
    lines.push(
      result.verification.ok
        ? `Rehearsal passed on a copy of the database. Live data was not touched.`
        : `Rehearsal FAILED on a copy of the database. Live data was not touched.`,
    );
  } else {
    lines.push(
      result.verification.ok
        ? `Moved company to Spaces (${result.spaces.join(", ")}).`
        : `Transfer rolled back: verification found mismatches, so nothing in the live database changed.`,
    );
  }

  if (result.backupPath !== undefined) {
    lines.push(`Backup verified: ${result.backupPath}`);
    if (dbPath !== undefined)
      lines.push(
        `To restore if needed, stop Avalon Flow and run: cp "${result.backupPath}" "${dbPath}"`,
      );
  }

  lines.push("");
  lines.push(
    `${result.dryRun ? "Will move" : "Moved"} ${result.totalRecords} records, ${result.historyEntries} history entries, and ${result.rolesAssigned} team role grants:`,
  );
  const movedKinds = Object.entries(result.counts).filter(([, n]) => n > 0);
  if (movedKinds.length === 0) lines.push("  (no records to move)");
  else for (const [kind, n] of movedKinds) lines.push(`  ${labelOf(kind)}: ${n}`);

  lines.push("");
  if (result.leftOut.length === 0) {
    lines.push("Nothing left behind.");
  } else {
    lines.push("Did not move (and why):");
    for (const item of result.leftOut) {
      const sample =
        item.keys.length === 0
          ? ""
          : ` (${item.keys.slice(0, 5).join(", ")}${item.keys.length > 5 ? `, +${item.keys.length - 5} more` : ""})`;
      lines.push(`  ${item.count} ${item.what}${sample}: ${item.why}`);
    }
  }

  lines.push("");
  lines.push("Verification:");
  for (const check of result.verification.checks) {
    lines.push(`  [${check.ok ? "OK" : "MISMATCH"}] ${check.name} (${check.checked} checked)`);
  }

  if (!result.verification.ok) {
    lines.push("");
    lines.push(`Mismatches (${result.verification.mismatches.length}):`);
    for (const mismatch of result.verification.mismatches.slice(0, 40)) {
      lines.push(`  - ${mismatch}`);
    }
    if (result.verification.mismatches.length > 40) {
      lines.push(`  ...and ${result.verification.mismatches.length - 40} more.`);
    }
  }

  return lines.join("\n");
};
