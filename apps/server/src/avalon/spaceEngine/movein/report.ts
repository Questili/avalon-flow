import { formatAvalonMoney } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { TransferResult } from "./transfer.ts";

const KIND_LABELS: Readonly<Record<string, string>> = {
  touches: "Contacts logged with clients",
  steps: "Task steps",
  concerns: "Deal concerns",
  lines: "Invoice lines",
  payments: "Invoice payments",
  credit_notes: "Credit notes",
  advances: "Money paid ahead",
  quote_lines: "Quote lines",
  money_out: "Expense payments",
  accounts: "Bank accounts",
  statements: "Bank statements",
  bank_lines: "Bank lines",
  explanations: "What bank lines were",
};
const labelOf = (kind: string) => {
  const words = KIND_LABELS[kind] ?? kind.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const SHOWN = 40;
const some = (all: ReadonlyArray<string>, most = SHOWN) => [
  ...all.slice(0, most),
  ...(all.length > most ? [`and ${all.length - most} more (--json lists them all)`] : []),
];

/** How a rehearsal or the move went, in words for the company's owner. */
export const describeTransfer = (result: TransferResult, dbPath: string): string => {
  if (result.status === "already_done") {
    const total = Object.values(result.existing.counts).reduce((a, b) => a + b, 0);
    return [
      `This company moved to Spaces on ${DateTime.formatIso(DateTime.makeUnsafe(result.existing.movedAt))} with ${total} records. Nothing changed now.`,
      ...(result.changedSince.length === 0
        ? ["The old tables are still exactly what was moved."]
        : [
            "Something wrote to the old tables after the move. This is not in Spaces:",
            ...result.changedSince.map((one) => `  ${one}`),
          ]),
    ].join("\n");
  }
  const { verification } = result;
  const lines: Array<string> = [
    result.dryRun
      ? verification.ok
        ? "The rehearsal passed, on a copy that is now gone. Nothing was changed."
        : "The rehearsal failed, on a copy that is now gone. Nothing was changed."
      : verification.ok
        ? "The company is in Spaces now."
        : "Differences were found, so the move was undone. The database is as it was.",
  ];
  if (result.backupPath !== undefined)
    lines.push(
      "",
      `Backup: ${result.backupPath}`,
      "To go back to it, which loses everything written since:",
      "  1. Stop Avalon Flow.",
      `  2. rm -f "${dbPath}-wal" "${dbPath}-shm"`,
      `  3. cp "${result.backupPath}" "${dbPath}"`,
      "  4. Start Avalon Flow.",
      "Step 2 matters: old changes left beside the backup would damage it.",
    );
  lines.push(
    "",
    `${result.totalRecords} records, ${result.historyEntries} changes in their history, ${result.rolesAssigned} roles:`,
    ...Object.entries(result.counts).map(([kind, n]) => `  ${labelOf(kind)}: ${n}`),
  );
  if (verification.totals.length > 0)
    lines.push(
      "",
      "Money, the same before and after:",
      ...verification.totals.map(
        (one) =>
          `  ${labelOf(one.what)}: ${formatAvalonMoney(BigInt(one.minor), one.currency, { cents: "always" })}`,
      ),
    );
  if (result.ownSpaces.length > 0)
    lines.push(
      "",
      `Your own lists are Spaces of their own now: ${result.ownSpaces.map(labelOf).join(", ")}. Only owners can open them until you share them.`,
    );
  if (result.notesWritten > 0)
    lines.push(
      "",
      `${result.notesWritten} records said something no field holds. It is in a note on each.`,
    );
  if (result.wordsOnly > 0)
    lines.push(
      `${result.wordsOnly} old changes were to something a Space has no field for, or can't be read back exactly. The history says who and when; the old words are kept, but no screen shows them.`,
    );
  if (result.lateAlready > 0)
    lines.push(
      `${result.lateAlready} things were late already. Nobody is reminded of those again; they show as late.`,
    );
  const inside = Object.entries(result.repointed.inside);
  if (inside.length > 0)
    lines.push(
      "",
      "Old text and cards that name a record by its old id, left as written:",
      ...inside.map(([place, n]) => `  ${place}: ${n}`),
    );
  if (result.leftOut.length === 0) lines.push("", "Nothing stays behind.");
  else {
    lines.push("", "Stays behind, or needs you to know:");
    for (const item of result.leftOut)
      lines.push(`  ${item.count} ${item.what} (${some(item.keys, 8).join(", ")}). ${item.why}`);
  }
  if (verification.toFix.length > 0) {
    lines.push("", "Moved as they were, but the next change to them will ask for a fix:");
    for (const one of verification.toFix)
      lines.push(`  ${one.records.length} (${some(one.records, 8).join(", ")}): ${one.say}`);
  }
  lines.push("", "Checked:");
  for (const check of verification.checks)
    lines.push(`  ${check.ok ? "Same" : "DIFFERENT"}: ${check.name} (${check.checked})`);
  if (!verification.ok)
    lines.push("", "Differences:", ...some(verification.mismatches).map((one) => `  ${one}`));
  if (result.dryRun && verification.ok)
    lines.push(
      "",
      `To do it: stop Avalon Flow, then run this again with --apply${result.code === "" ? "" : ` --agreed ${result.code}`}.`,
      ...(result.code === ""
        ? []
        : [
            "That code says yes to exactly what stays behind above. If the list changes, so does the code.",
          ]),
    );
  return lines.join("\n");
};
