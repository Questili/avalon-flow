// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- writes private task markers and wall-clock evidence.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import { readLines, writeLine, type SessionPaths, type Truth } from "./journal.ts";
import { commandPoint, isAction } from "./protocol.ts";
import { interruptions } from "./interruption.ts";

export const results = ["done", "gave-up", "wrong"] as const;
export type Result = (typeof results)[number];
export type Level = 1 | 2 | 3;

type TaskBegin = {
  readonly kind: "begin";
  readonly id: string;
  readonly goal: string;
  readonly best?: number;
  readonly attempt?: number;
};
type TaskEnd = { readonly kind: "end"; readonly id: string; readonly result: Result };
type Hint = { readonly kind: "hint"; readonly level: Level; readonly text: string };
type Premise = {
  readonly kind: "premise";
  readonly id: string;
  readonly check: string;
  readonly ok: boolean;
};
type Interruption = { readonly kind: "interrupt"; readonly text: string };
type RelevantStart = {
  readonly kind: "mark-start";
  readonly id: string;
  readonly attempt: number;
  readonly seq: number;
};
type EventInput = TaskBegin | TaskEnd | Hint | Premise | Interruption | RelevantStart;
export type TaskEvent = EventInput & { readonly time: string };

export function taskRanges(events: readonly TaskEvent[]) {
  const tasks: Array<{
    begin: TaskBegin & { readonly time: string };
    end?: TaskEnd & { readonly time: string };
    hints: Array<Hint & { readonly time: string }>;
    relevantSeq?: number;
  }> = [];
  for (const event of events) {
    if (event.kind === "premise" || event.kind === "interrupt") continue;
    const current = tasks.at(-1);
    if (event.kind === "mark-start") {
      const marked = tasks.find(
        ({ begin }) => begin.id === event.id && (begin.attempt ?? 1) === event.attempt,
      );
      if (!marked || marked.relevantSeq !== undefined)
        throw new Error("No unmarked attempt for that action");
      marked.relevantSeq = event.seq;
    } else if (event.kind === "begin") {
      if (current && !current.end) throw new Error(`Finish task ${current.begin.id} first`);
      if (
        tasks.some(
          (task) =>
            task.begin.id === event.id && (task.begin.attempt ?? 1) === (event.attempt ?? 1),
        )
      )
        throw new Error(`Task ${event.id} attempt ${event.attempt ?? 1} already exists`);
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

export async function taskEvents(paths: SessionPaths) {
  return readLines<TaskEvent>(paths.timeline).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
}

export const validId = (id: string) => /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id);

export async function markTask(paths: SessionPaths, input: EventInput) {
  await NodeFSP.access(paths.journal);
  if ("id" in input && !validId(input.id))
    throw new Error("Use 1 to 64 letters, digits, underscores or dashes for the task ID");
  if (
    (input.kind === "begin" && !input.goal.trim()) ||
    (input.kind === "hint" && !input.text.trim()) ||
    (input.kind === "premise" && !input.check.trim()) ||
    (input.kind === "interrupt" && (!input.text.trim() || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(input.text)))
  )
    throw new Error("Write non-empty text on one line");
  const event: TaskEvent = { ...input, time: new Date().toISOString() };
  const events = await taskEvents(paths);
  taskRanges([...events, event]);
  await writeLine(paths.timeline, event);
  return input.kind === "begin" &&
    !events.some((prior) => prior.kind === "premise" && prior.id === input.id)
    ? `Warning: no starting premise recorded for ${input.id}.`
    : undefined;
}

export const rowsFor = (rows: readonly Truth[], range: TaskRange) =>
  rows.filter((row) => range.begin.time <= row.time && (!range.end || row.time < range.end.time));

const isCountedAction = (row: Truth) => !row.refused && isAction(row.command);

export async function markStart(paths: SessionPaths, seq: number) {
  const truth = await readLines<Truth>(paths.truth);
  const action = truth.find((row) => row.seq === seq && isCountedAction(row));
  if (!action) throw new Error(`#${seq} is not a counted worker action`);
  const range = taskRanges(await taskEvents(paths)).find(
    ({ begin, end }) => begin.time <= action.time && (!end || action.time < end.time),
  );
  if (!range) throw new Error(`#${seq} is outside a task attempt`);
  await markTask(paths, {
    kind: "mark-start",
    id: range.begin.id,
    attempt: range.begin.attempt ?? 1,
    seq,
  });
}

export function crossingCost(
  rows: readonly Truth[],
  previous: TaskRange | undefined,
  current: TaskRange,
) {
  if (!previous?.end || previous.begin.id === current.begin.id) return null;
  const relevant = rows.find((row) => row.seq === current.relevantSeq);
  if (!relevant) return { actions: null, previousJob: previous.begin.id, relevantSeq: null };
  return {
    actions: rows.filter(
      (row) => isCountedAction(row) && previous.end!.time <= row.time && row.seq < relevant.seq,
    ).length,
    previousJob: previous.begin.id,
    relevantSeq: relevant.seq,
  };
}

export function summarize(
  rows: readonly Truth[],
  range: TaskRange,
  now: string,
  recoveries = interruptions(rows),
) {
  const taskRows = rowsFor(rows, range);
  const actions = taskRows.filter(isCountedAction);
  const seenAddresses = new Set<string>();
  let reversals = 0;
  let hintedBacks = 0;
  let impatientRepeats = 0;
  const lastInputs = new Map<string, number>();
  for (const row of actions) {
    const point = commandPoint(row);
    if (point && row.command !== "look-closer") {
      const key = JSON.stringify([row.command, point.x, point.y]);
      const time = Date.parse(row.time);
      const prior = lastInputs.get(key);
      if (prior !== undefined && time - prior <= 10_000) impatientRepeats++;
      lastInputs.set(key, time);
    }
    if (row.before) seenAddresses.add(row.before.address);
    const revisit =
      row.after &&
      row.before?.address !== row.after.address &&
      seenAddresses.has(row.after.address);
    const back =
      row.command === "back" || (row.command === "key" && row.args[0] === "Alt+ArrowLeft");
    if (back && range.hints.some((hint) => hint.level >= 2 && hint.time <= row.time)) hintedBacks++;
    else if (back || (row.command === "key" && row.args[0] === "Escape") || revisit) reversals++;
    if (row.after) seenAddresses.add(row.after.address);
  }
  const best = range.begin.best ?? null;
  const screenWaits = actions.map((row) => row.screenWaitMs);
  const consoleErrors = taskRows.flatMap((row) =>
    row.consoleErrors.map((message) => ({ seq: row.seq, message })),
  );
  const outcomeLabel = (row: Truth) => {
    if (row.outcome === "responded") return "responded";
    if (row.outcome === "decoration-only") return "decoration only";
    if (row.outcome === "nothing") return "nothing";
    if (row.changed === null) return "not observed";
    return row.changed ? "responded" : "nothing";
  };
  return {
    id: range.begin.id,
    attempt: range.begin.attempt ?? 1,
    goal: range.begin.goal,
    result: range.end?.result ?? null,
    actions: actions.length,
    typingActions: actions.filter((row) => row.command === "type").length,
    respondedActions: actions.filter((row) => outcomeLabel(row) === "responded").length,
    decorationOnlyActions: actions.filter((row) => outcomeLabel(row) === "decoration only").length,
    nothingActions: actions.filter((row) => outcomeLabel(row) === "nothing").length,
    deadActions: actions.filter((row) => row.changed === false).length,
    reversals,
    hintedBacks,
    interruptions: recoveries.filter((event) => taskRows.some((row) => row.seq === event.seq)),
    closerLooks: actions.filter((row) => row.command === "look-closer").length,
    impatientRepeats,
    waitChoices: taskRows.flatMap((row) =>
      row.waitChoice ? [{ seq: row.seq, ...row.waitChoice }] : [],
    ),
    swallowedClicks: actions.filter((row) => row.swallowedClick).length,
    restarts: actions.filter((row) =>
      ["reload", "open-app", "home-and-return"].includes(row.command),
    ).length,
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
      outcome: outcomeLabel(row),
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
  const recoveries = interruptions(truth);
  const summary = ranges.map((range, index) => ({
    ...summarize(truth, range, at, recoveries),
    crossing: crossingCost(truth, ranges[index - 1], range),
  }));
  const jobs = Array.from(
    Map.groupBy(summary, (task) => task.id),
    ([id, attempts]) => {
      const crossings = attempts.flatMap((task) => (task.crossing ? [task.crossing] : []));
      return {
        id,
        attempts,
        crossings,
        costOfCrossing:
          crossings.length && crossings.every((visit) => visit.actions !== null)
            ? crossings.reduce((total, visit) => total + (visit.actions ?? 0), 0)
            : null,
        actions: attempts.reduce((n, task) => n + task.actions, 0),
      };
    },
  );
  const betweenJobs = recoveries.filter(
    (event) => !summary.some((task) => task.interruptions.some(({ seq }) => event.seq === seq)),
  );
  const recoveryLine = (event: (typeof recoveries)[number]) =>
    `- #${event.seq}: ${plain(event.text)} — ${event.actions} actions, ${event.elapsedMs === null ? "not resumed" : event.elapsedMs + " ms (resumed at #" + event.resumedSeq + ")"}`;
  const count = (task: (typeof summary)[number], level: Level) => task.hintsByLevel[level];
  const markdown = [
    "# First-time worker summary",
    "",
    ...jobs.flatMap(({ id, attempts, actions, crossings, costOfCrossing }) => [
      `## ${id}`,
      "",
      `Attempts: ${attempts.length} · Actions: ${actions}`,
      `Cost of crossing: ${crossings.length === 0 ? "no previous job" : costOfCrossing === null ? "not marked" : costOfCrossing + " actions"}`,
      "",
      ...attempts.flatMap((task) => [
        `### Attempt ${task.attempt}`,
        "",
        plain(task.goal),
        "",
        `Result: ${task.result ?? "in progress"}`,
        `Actions: ${task.actions} · Typing: ${task.typingActions} · Responded: ${task.respondedActions} · Decoration only: ${task.decorationOnlyActions} · Nothing: ${task.nothingActions} · Dead: ${task.deadActions} · Reversals: ${task.reversals}`,
        "",
        "| Restarts | Swallowed clicks | Hinted backs | Closer looks | Impatient repeats |",
        "| ---: | ---: | ---: | ---: | ---: |",
        `| ${task.restarts} | ${task.swallowedClicks} | ${task.hintedBacks} | ${task.closerLooks} | ${task.impatientRepeats} |`,
        "",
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
        ...task.waitChoices.map(
          (choice) => `- #${choice.seq} after announced wait #${choice.afterSeq}: ${choice.choice}`,
        ),
        ...(task.interruptions.length
          ? ["", "Interruptions:", ...task.interruptions.map(recoveryLine), ""]
          : []),
        `Console errors: ${task.consoleErrors.length}`,
        ...task.consoleErrors.map(
          ({ seq, message }) => `- #${seq}: ${plain(message).replaceAll("\n", " ")}`,
        ),
        "",
      ]),
    ]),
    ...(betweenJobs.length
      ? ["## Interruptions between jobs", "", ...betweenJobs.map(recoveryLine)]
      : []),
  ].join("\n");
  await NodeFSP.writeFile(
    NodePath.join(paths.dir, "summary.json"),
    JSON.stringify({ jobs, interruptionsBetweenJobs: betweenJobs }, null, 2) + "\n",
    { mode: 0o600 },
  );
  await NodeFSP.writeFile(NodePath.join(paths.dir, "summary.md"), markdown + "\n", { mode: 0o600 });
}

export async function taskPictures(paths: SessionPaths, id: string) {
  const ranges = taskRanges(await taskEvents(paths)).filter(({ begin }) => begin.id === id);
  if (!ranges.length) throw new Error(`Unknown task: ${id}`);
  const truth = await readLines<Truth>(paths.truth);
  return ranges.map((range) => ({
    attempt: range.begin.attempt ?? 1,
    entries: rowsFor(truth, range).flatMap((row) =>
      row.after ? [{ ...row, after: row.after }] : [],
    ),
  }));
}
