import { formatAvalonMoney } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { LeftOut, Topic } from "../compare/left.ts";
import type { TransferResult } from "./transfer.ts";
import { SIGHT } from "./verify.ts";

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
/** More names than this are one line: the first few, then how many more. */
const FEW = 6;
/** What nobody needs one by one: a count says it all. */
const COUNTED: ReadonlySet<Topic> = new Set<Topic>(["came_from", "old_words", "link_source"]);
/** Each of these is something to do, to know a number by, or about one person. */
const inFull = (one: LeftOut) =>
  one.group === "first" || one.group === "sight" || one.topic === "figures";
const some = (all: ReadonlyArray<string>, most = SHOWN) => [
  ...all.slice(0, most),
  ...(all.length > most ? [`and ${all.length - most} more (--json lists them all)`] : []),
];

const GROUPS: ReadonlyArray<readonly [LeftOut["group"], string]> = [
  ["first", "Do these first, then rehearse again:"],
  ["changed", "Came over, but not quite as it was:"],
  ["sight", "What someone can open or change is different:"],
  ["stays", "Stays behind, kept with the old lists:"],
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
  if (result.leftOut.length === 0) lines.push("", "Nothing stays behind.");
  let folded = false;
  for (const [group, heading] of GROUPS) {
    const items = result.leftOut.filter((one) => one.group === group);
    if (items.length === 0) continue;
    lines.push("", heading);
    for (const item of items) {
      lines.push(`  ${item.what}: ${item.count}. ${item.why}`);
      const { names } = item;
      if (COUNTED.has(item.topic)) folded = true;
      else if (inFull(item) || names.length <= FEW)
        lines.push(...names.map((name) => `    ${name}`));
      else {
        folded = true;
        lines.push(`    ${names.slice(0, FEW / 2).join(", ")} and ${names.length - FEW / 2} more`);
      }
    }
  }
  if (folded) lines.push("", "Add --json to see every name.");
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
  // A bank line that was there twice is there once now, so their total isn't what it was.
  const totals = verification.totals.filter((one) => one.what !== "bank_lines");
  if (totals.length > 0)
    lines.push(
      "",
      "Money, the same before and after:",
      ...totals.map(
        (one) =>
          `  ${labelOf(one.what)}: ${formatAvalonMoney(BigInt(one.minor), one.currency, { cents: "always" })}`,
      ),
    );
  if (result.ownSpaces.length > 0)
    lines.push(
      "",
      `Your own lists are Spaces of their own now: ${result.ownSpaces.map(labelOf).join(", ")}. The same people can open them as before.`,
    );
  if (result.lateAlready > 0)
    lines.push(
      `${result.lateAlready} things were late already. Nobody is reminded of those again; they show as late.`,
    );
  const inside = Object.values(result.repointed.inside).reduce((a, b) => a + b, 0);
  if (inside > 0)
    lines.push(
      `${inside} old messages, cards and notices name something by the id it had. They are left as written, and still open it.`,
    );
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
  if (verification.checks.some((one) => one.name === SIGHT && !one.ok))
    lines.push(
      "",
      "Nobody may read more after the move than before. For each one above, mark it for owners only, or let that person open what it belongs to. Then rehearse again.",
    );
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
