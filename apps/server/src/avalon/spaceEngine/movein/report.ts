import { formatAvalonMoney } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import type { LeftOut, Topic } from "../compare/left.ts";
import { NEEDS_A_FIX, type Transferred, type TransferResult } from "./transfer.ts";
import { SIGHT, STUCK } from "./verify.ts";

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
  explanations: "What a bank line was for",
};
/** A list goes by the name the company gave it. */
const labels = (called: Transferred["called"]) => (kind: string) => {
  const words = KIND_LABELS[kind] ?? called[kind] ?? kind.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** A record that arrives stuck is often why other checks differ too, so it isn't a fault yet. */
const STUCK_FIRST =
  "Some of these lines say what to put right in the version you use today. Do that, then rehearse again: the others often come from the same things. If any are still here after that, the move itself needs a fix. Then go on with the version you use today, and send these lines to whoever looks after Avalon Flow for you.";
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
const NOTHING = "Nothing to do.";

const took = (ms: number) => {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (minutes === 0) return count(seconds, "second");
  return seconds % 60 === 0
    ? count(minutes, "minute")
    : `${count(minutes, "minute")} ${count(seconds % 60, "second")}`;
};
/** Stopping one version, starting the next and its first look at the database, beside the move itself. */
const STOP_AND_START_MS = 30_000;
const awayFor = (ms: number) => {
  const minutes = Math.ceil((ms + STOP_AND_START_MS) / 60_000);
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
};

/** How a rehearsal or the move went, in words for the company's owner: what matters most comes first. */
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
  const { verification, leftOut } = result;
  const labelOf = labels(result.called);
  const lines: Array<string> = [];
  let folded = false;
  const list = (heading: string, items: ReadonlyArray<LeftOut>, say: (one: LeftOut) => string) => {
    if (items.length === 0) return;
    lines.push("", heading);
    for (const item of items) {
      lines.push(`  ${item.what}: ${item.count}. ${say(item)}`);
      const { names } = item;
      if (COUNTED.has(item.topic)) folded = true;
      // Somebody may lose every project's folder, and must not crowd out the next person's.
      else if (item.topic === "files_less")
        for (const [person, theirs] of Map.groupBy(names, (name) => name.split(":")[0]!)) {
          lines.push(...theirs.slice(0, FEW).map((name) => `    ${name}`));
          if (theirs.length <= FEW) continue;
          folded = true;
          lines.push(`    ${person}: files in ${theirs.length - FEW} more folders`);
        }
      else if (inFull(item) || names.length <= FEW)
        lines.push(...names.map((name) => `    ${name}`));
      else {
        folded = true;
        lines.push(`    ${names.slice(0, FEW / 2).join(", ")} and ${names.length - FEW / 2} more`);
      }
    }
  };
  const means = (one: LeftOut) => `${one.why} ${one.todo ?? NOTHING}`;
  const inGroup = (group: LeftOut["group"]) => leftOut.filter((one) => one.group === group);

  if (verification.ok) {
    const kept =
      inGroup("stays").length > 0 ? " What Spaces have no place for is kept, and named below." : "";
    lines.push(
      `Nothing is lost: every record, amount, file and comment was compared with your lists as they are now.${kept}`,
      result.dryRun
        ? "This was a rehearsal on a copy, which is gone again. Nothing was changed."
        : "The company is in Spaces now.",
    );
  } else {
    lines.push(
      result.dryRun
        ? "Not ready: some things would be different after the move, so it won't go ahead. Nothing is lost or changed: this was a rehearsal on a copy."
        : "Differences were found, so the move was undone. Nothing is lost: the database is as it was.",
      "",
      "Differences:",
      ...some(verification.mismatches).map((one) => `  ${one}`),
    );
    const failed = verification.checks.filter((one) => !one.ok).map((one) => one.name);
    if (failed.includes(SIGHT))
      lines.push(
        "",
        "Nobody may read more after the move than before. For each one of these, mark it for owners only in the version you use today, or let that person open what it belongs to. Then rehearse again.",
      );
    if (failed.some((name) => name !== SIGHT && name !== STUCK))
      lines.push("", failed.includes(STUCK) ? STUCK_FIRST : NEEDS_A_FIX);
  }

  if (inGroup("first").length > 0)
    list(
      "Do these first, in the version you use today. After the move their cards no longer answer. Then rehearse again:",
      inGroup("first"),
      (one) => one.why,
    );
  else if (result.dryRun) lines.push("", "There is nothing you must do first.");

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
  const changed = inGroup("changed");
  list(
    "Figures a screen shows differently, though the money is the same:",
    changed.filter((one) => one.topic === "figures"),
    means,
  );
  const others = changed.filter((one) => one.topic !== "figures");
  list(
    "Look at these when it suits you, before or after the move:",
    others.filter((one) => one.todo !== undefined),
    means,
  );
  list(
    "These change and need nothing from you:",
    others.filter((one) => one.todo === undefined),
    means,
  );
  list("What someone can open or change is different:", inGroup("sight"), means);
  list(
    "These don't come to Spaces. They are kept with the old lists, which nothing deletes:",
    inGroup("stays"),
    means,
  );
  if (result.ownSpaces.length > 0)
    lines.push(
      "",
      `Your own lists are Spaces of their own now: ${result.ownSpaces.map(labelOf).join(", ")}. The same people can open them as before.`,
    );
  if (result.lateAlready > 0)
    lines.push(
      "",
      result.lateAlready === 1
        ? "1 thing was late already. Nobody is reminded of it again; it shows as late."
        : `${result.lateAlready} things were late already. Nobody is reminded of those again; they show as late.`,
    );
  if (result.dryRun && verification.ok && result.tookMs !== undefined)
    lines.push(
      "",
      `The rehearsal took ${took(result.tookMs)} and stopped nothing. The move does the same with the server stopped, so people are without it for ${awayFor(result.tookMs)}.`,
    );

  lines.push(
    "",
    `In detail: ${result.totalRecords} records, ${result.historyEntries} changes in their history, ${result.rolesAssigned} roles.`,
    ...Object.entries(result.counts).map(([kind, n]) => `  ${labelOf(kind)}: ${n}`),
  );
  const inside = Object.values(result.repointed.inside).reduce((a, b) => a + b, 0);
  if (inside > 0)
    lines.push(
      `  ${inside} old messages, cards and notices name something by the id it had. They are left as written, and still open it.`,
    );
  lines.push("", "Checked:");
  for (const check of verification.checks)
    lines.push(`  ${check.ok ? "Same" : "DIFFERENT"}: ${check.name} (${check.checked})`);
  if (folded) lines.push("", "Add --json to see every name.");
  if (result.earlierBackups.length > 0)
    lines.push(
      "",
      "Whole copies of the database are here from runs that were cut off. Delete them once this has worked, as each takes as much room as the database:",
      ...result.earlierBackups.map((one) => `  ${one}`),
    );

  // update.sh does all of this itself: it shows what is above and reads the code and the time from here.
  if (result.backupPath !== undefined)
    lines.push(
      "",
      "By hand:",
      `  The copy from before the move: ${result.backupPath}`,
      "  To go back to it, which loses everything written since:",
      "    1. Stop Avalon Flow.",
      `    2. rm -f "${dbPath}-wal" "${dbPath}-shm"`,
      `    3. cp "${result.backupPath}" "${dbPath}"`,
      "    4. Start the version you used before the move. This one has no old lists to show.",
      "  Step 2 matters: old changes left beside the copy would damage it.",
    );
  if (result.dryRun && verification.ok)
    lines.push(
      "",
      "By hand:",
      `  Stop Avalon Flow, then run this again with --apply${result.code === "" ? "" : ` --agreed ${result.code}`}.`,
      ...(result.tookMs === undefined
        ? []
        : [`  The server is away for ${awayFor(result.tookMs)}.`]),
      ...(result.code === ""
        ? []
        : [
            `  ${result.code} says yes to the list above. More of the same doesn't change it. Something new to do first, a new kind of difference, another invoice that will owe a different amount, or anyone reading or changing more or less than it says does.`,
          ]),
    );
  return lines.join("\n");
};
