// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- writes private task markers and wall-clock evidence.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { readLines, writeLine, type SessionPaths, type Truth } from "./journal.ts";
import { isAction } from "./protocol.ts";

export const results = ["done", "gave-up", "wrong"] as const;
export type Result = (typeof results)[number];
export type Level = 1 | 2 | 3;

type TaskBegin = {
  readonly kind: "begin";
  readonly id: string;
  readonly goal: string;
  readonly best?: number;
};
type TaskEnd = { readonly kind: "end"; readonly id: string; readonly result: Result };
type Hint = { readonly kind: "hint"; readonly level: Level; readonly text: string };
type EventInput = TaskBegin | TaskEnd | Hint;
export type TaskEvent = EventInput & { readonly time: string };

export function taskRanges(events: readonly TaskEvent[]) {
  const tasks: Array<{
    begin: TaskBegin & { readonly time: string };
    end?: TaskEnd & { readonly time: string };
    hints: Array<Hint & { readonly time: string }>;
  }> = [];
  for (const event of events) {
    const current = tasks.at(-1);
    if (event.kind === "begin") {
      if (current && !current.end) throw new Error(`Finish task ${current.begin.id} first`);
      if (tasks.some((task) => task.begin.id === event.id))
        throw new Error(`Task ${event.id} already exists`);
      tasks.push({ begin: event, hints: [] });
    } else {
      if (!current || current.end) throw new Error("No task is active");
      if (event.kind === "hint") current.hints.push(event);
      else {
        if (event.id !== current.begin.id)
          throw new Error(`Task ${current.begin.id} is active, not ${event.id}`);
        current.end = event;
      }
    }
  }
  return tasks;
}

export type TaskRange = ReturnType<typeof taskRanges>[number];

async function taskEvents(paths: SessionPaths) {
  return readLines<TaskEvent>(paths.timeline).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
}

export const validId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);

export async function markTask(paths: SessionPaths, input: EventInput) {
  await NodeFSP.access(paths.journal);
  if (input.kind !== "hint" && !validId(input.id))
    throw new Error("Use 1 to 64 letters, digits, underscores or dashes for the task ID");
  if (
    (input.kind === "begin" && !input.goal.trim()) ||
    (input.kind === "hint" && !input.text.trim())
  )
    throw new Error("Write a non-empty goal or hint");
  const event: TaskEvent = { ...input, time: new Date().toISOString() };
  taskRanges([...(await taskEvents(paths)), event]);
  await writeLine(paths.timeline, event);
}

export const rowsFor = (rows: readonly Truth[], range: TaskRange) =>
  rows.filter((row) => range.begin.time <= row.time && (!range.end || row.time < range.end.time));

export function summarize(rows: readonly Truth[], range: TaskRange, now: string) {
  const taskRows = rowsFor(rows, range);
  const actions = taskRows.filter((row) => isAction(row.command));
  const seenAddresses = new Set<string>();
  let reversals = 0;
  for (const row of actions) {
    if (row.before) seenAddresses.add(row.before.address);
    const revisit =
      row.after &&
      row.before?.address !== row.after.address &&
      seenAddresses.has(row.after.address);
    if (row.command === "back" || (row.command === "key" && row.args[0] === "Escape") || revisit)
      reversals++;
    if (row.after) seenAddresses.add(row.after.address);
  }
  const best = range.begin.best ?? null;
  const screenWaits = actions.map((row) => row.screenWaitMs);
  const consoleErrors = taskRows.flatMap((row) =>
    row.consoleErrors.map((message) => ({ seq: row.seq, message })),
  );
  return {
    id: range.begin.id,
    goal: range.begin.goal,
    result: range.end?.result ?? null,
    actions: actions.length,
    typingActions: actions.filter((row) => row.command === "type").length,
    deadActions: actions.filter((row) => row.changed === false).length,
    reversals,
    best,
    actionsOverBest: best === null ? null : Math.max(0, actions.length - best),
    ratioToBest: best === null ? null : actions.length / best,
    totalMs: Date.parse(range.end?.time ?? now) - Date.parse(range.begin.time),
    screenWaitMs: screenWaits.reduce((sum, wait) => sum + wait, 0),
    longestScreenWaitMs: Math.max(0, ...screenWaits),
    hintsByLevel: {
      1: range.hints.filter((hint) => hint.level === 1).length,
      2: range.hints.filter((hint) => hint.level === 2).length,
      3: range.hints.filter((hint) => hint.level === 3).length,
    },
    hints: range.hints,
    consoleErrors,
    expectations: actions.map((row) => ({
      seq: row.seq,
      command: row.command,
      expect: row.expect,
      outcome: row.changed === null ? "not observed" : row.changed ? "changed" : "did not change",
    })),
  };
}

const tableText = (text: string | null) =>
  (text ?? "").replaceAll("\n", " ").replaceAll("|", "\\|");
const plain = (text: string) =>
  text.replace(/[<>&]/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" })[char]!);

export async function writeSummary(paths: SessionPaths) {
  const ranges = taskRanges(await taskEvents(paths));
  const truth = await readLines<Truth>(paths.truth);
  const at = new Date().toISOString();
  const summary = ranges.map((range) => summarize(truth, range, at));
  const count = (task: (typeof summary)[number], level: Level) => task.hintsByLevel[level];
  const markdown = [
    "# First-time worker summary",
    "",
    ...summary.flatMap((task) => [
      `## ${task.id}`,
      "",
      plain(task.goal),
      "",
      `Result: ${task.result ?? "in progress"}`,
      `Actions: ${task.actions} · Typing: ${task.typingActions} · Dead: ${task.deadActions} · Reversals: ${task.reversals}`,
      `Best: ${task.best ?? "not supplied"} · Over best: ${task.actionsOverBest ?? "n/a"} · Ratio: ${task.ratioToBest?.toFixed(2) ?? "n/a"}`,
      `Total: ${task.totalMs} ms · Waiting for screen: ${task.screenWaitMs} ms · Longest wait: ${task.longestScreenWaitMs} ms`,
      `Hints: level 1: ${count(task, 1)} · level 2: ${count(task, 2)} · level 3: ${count(task, 3)}`,
      "",
      "| # | Action | Expected | Observed |",
      "| ---: | --- | --- | --- |",
      ...task.expectations.map(
        (row) =>
          `| ${row.seq} | ${row.command} | ${plain(tableText(row.expect))} | ${row.outcome} |`,
      ),
      "",
      `Console errors: ${task.consoleErrors.length}`,
      ...task.consoleErrors.map(
        ({ seq, message }) => `- #${seq}: ${plain(message).replaceAll("\n", " ")}`,
      ),
      "",
    ]),
  ].join("\n");
  await NodeFSP.writeFile(
    NodePath.join(paths.dir, "summary.json"),
    JSON.stringify(summary, null, 2) + "\n",
    { mode: 0o600 },
  );
  await NodeFSP.writeFile(NodePath.join(paths.dir, "summary.md"), markdown + "\n", { mode: 0o600 });
}

export async function taskPictures(paths: SessionPaths, id: string) {
  const range = taskRanges(await taskEvents(paths)).find(({ begin }) => begin.id === id);
  if (!range) throw new Error(`Unknown task: ${id}`);
  const rows = rowsFor(await readLines<Truth>(paths.truth), range);
  return rows.flatMap((row) => (row.after ? [{ ...row, after: row.after }] : []));
}
