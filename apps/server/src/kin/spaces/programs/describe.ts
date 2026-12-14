import { eventSource } from "./validate.ts";
import {
  visitProcess,
  type Action,
  type Process,
  type Start,
  type Step,
  type Term,
  type Value,
} from "./model.ts";

// Plain-words account a person reads before turning a workflow on. Every label is escaped so a
// name or value cannot fake a new line, a closing quote or reversed text.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}]/u;
const NAMED_ESCAPES: Readonly<Record<string, string>> = { "\n": "\\n", "\r": "\\r", "\t": "\\t" };

export function escape(text: string, close: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\\" || char === close) out += `\\${char}`;
    else if (NAMED_ESCAPES[char] !== undefined) out += NAMED_ESCAPES[char];
    else if (UNSAFE.test(char)) out += `\\u{${code.toString(16).toUpperCase()}}`;
    else out += char;
  }
  return out;
}

const quoted = (text: string) => `"${escape(text, '"')}"`;
const fieldName = (name: string) => `the record’s ${quoted(name)}`;
const savedName = (name: string) => `saved ${quoted(name)}`;
const listName = (list: string) => quoted(list.startsWith("list:") ? list.slice(5) : list);

function value(literal: Value): string {
  if (literal === null) return "empty";
  if (typeof literal === "boolean") return literal ? "yes" : "no";
  if (typeof literal === "number") return String(literal);
  return typeof literal === "string" ? quoted(literal) : "an unrecognised value";
}

const BINARY: Readonly<Record<string, string>> = {
  add: " + ",
  subtract: " − ",
  multiply: " × ",
  divide: " ÷ ",
  join: " joined with ",
  equal: " equals ",
  notEqual: " does not equal ",
  less: " is less than ",
  greater: " is more than ",
  atLeast: " is at least ",
  atMost: " is at most ",
  all: " and ",
  any: " or ",
  contains: " contains ",
};

// Read loosely so a malformed term is shown as unrecognised instead of throwing.
function shape(input: Term): Readonly<Record<string, unknown>> | undefined {
  return typeof input === "object" && input !== null && !Array.isArray(input)
    ? (input as Readonly<Record<string, unknown>>)
    : undefined;
}

function term(literalOrRef: Term, nested = false): string {
  const input = shape(literalOrRef);
  if (input === undefined) return value(literalOrRef as Value);
  if (typeof input.field === "string") {
    return input.field.startsWith("before.")
      ? `${fieldName(input.field.slice(7))} before the change`
      : fieldName(input.field);
  }
  if (typeof input.variable === "string") return savedName(input.variable);
  if (typeof input.calculation === "string" && Array.isArray(input.values)) {
    const parts = (input.values as readonly Term[]).map((part) => term(part, true));
    const text = calculation(input.calculation, parts);
    return nested && parts.length > 1 ? `(${text})` : text;
  }
  return "an unrecognised value";
}

function calculation(kind: string, parts: readonly string[]): string {
  if (parts.length === 0) return `${quoted(kind)} of nothing`;
  if (kind === "not" && parts.length === 1) return `not ${parts[0]}`;
  if (kind === "daysBetween" && parts.length === 2) return `days from ${parts[0]} to ${parts[1]}`;
  const joiner = BINARY[kind];
  if (joiner !== undefined && parts.length > 1) return parts.join(joiner);
  return `${quoted(kind)} of (${parts.join(", ")})`;
}

function duration(minutes: number): string {
  if (!Number.isInteger(minutes) || minutes <= 0) return plural(minutes, "minute");
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const rest = minutes % 60;
  return [
    days > 0 ? plural(days, "day") : "",
    hours > 0 ? plural(hours, "hour") : "",
    rest > 0 ? plural(rest, "minute") : "",
  ]
    .filter(Boolean)
    .join(" ");
}

const plural = (count: number, unit: string) => `${count} ${unit}${count === 1 ? "" : "s"}`;

const waitFor = (minutes: Term) =>
  typeof minutes === "number" ? duration(minutes) : `${term(minutes)} minutes`;

type DateLabels = { list: string; field: string };
function start(trigger: Start, labels?: DateLabels): string {
  switch (trigger.when) {
    case "every":
      return `Every ${duration(trigger.minutes)}.`;
    case "date": {
      const { days, field, list } = trigger;
      const when =
        days === 0 ? "On" : plural(Math.abs(days), "day") + (days < 0 ? " before" : " after");
      return `${when} ${quoted(labels?.field ?? field)} on ${labels ? quoted(labels.list) : listName(list)}.\nSkips records last edited by a coding agent.`;
    }
    case "recordButton":
      return `When you press the button on a record in ${listName(trigger.list)}.`;
    case "button":
      return "When you choose Run now.";
    case "created": {
      const base = `When an entry is added to list ${listName(trigger.list)}`;
      if (trigger.field === undefined) return `${base}.`;
      const shape = trigger.becomes === undefined ? "is filled in" : `is ${value(trigger.becomes)}`;
      return `${base} and ${fieldName(trigger.field)} ${shape}.`;
    }
    case "changed": {
      if (eventSource(trigger) === "deals")
        return "When someone marks an open deal Won, the whole team will see the task assigned to you. No deal details are copied.";
      const subject =
        trigger.field === undefined
          ? `an entry in list ${listName(trigger.list)}`
          : `${fieldName(trigger.field)} in list ${listName(trigger.list)}`;
      const from = trigger.from === undefined ? "" : ` from ${value(trigger.from)}`;
      const to = trigger.becomes === undefined ? "" : ` to ${value(trigger.becomes)}`;
      return `When ${subject} changes${from}${to}.`;
    }
    default:
      return "At an unrecognised moment.";
  }
}

function action(
  kind: Action,
  args: Readonly<Record<string, Term>>,
): { readonly text: string; readonly used: ReadonlySet<string> } {
  const arg = (name: string) => (args[name] === undefined ? "nothing" : term(args[name]));
  switch (kind) {
    case "createTask":
      return {
        text: `Create a team task${args.assignee === undefined ? "" : ` for ${arg("assignee")}`} titled ${arg("title")}${args.notes === undefined ? "" : `, with notes ${arg("notes")}`}`,
        used: new Set(["title", "notes", "assignee"]),
      };
    case "createEntry": {
      const list = args.list;
      const where = typeof list === "string" ? `list ${listName(list)}` : `the list ${arg("list")}`;
      return {
        text: `Add an entry to ${where}, titled ${arg("title")}`,
        used: new Set(["list", "title"]),
      };
    }
    case "updateRecord": {
      const changes = [
        args.state === undefined ? "" : `state to ${arg("state")}`,
        args.title === undefined ? "" : `title to ${arg("title")}`,
      ].filter(Boolean);
      return {
        text: `Change record ${arg("key")} as of version ${arg("rev")}: ${changes.length === 0 ? "no changes" : changes.join(", ")}`,
        used: new Set(["key", "rev", "state", "title"]),
      };
    }
    case "linkRecords":
      return {
        text: `Link record ${arg("key")} to record ${arg("other")}`,
        used: new Set(["key", "other"]),
      };
    case "requestApproval":
      return {
        text: `Ask for your approval before continuing: ${arg("question")}`,
        used: new Set(["question"]),
      };
    case "sendMessage":
      return {
        text: `Send a private message to you, saying ${arg("text")}`,
        used: new Set(["text"]),
      };
    default:
      return { text: `Do an unrecognised action ${quoted(String(kind))}`, used: new Set() };
  }
}

function steps(
  list: readonly Step[],
  prefix: string,
  depth: number,
  routines: ReadonlySet<string>,
  out: string[],
  first = 1,
): void {
  const pad = "  ".repeat(depth);
  if (list.length === 0) {
    out.push(`${pad}Nothing.`);
    return;
  }
  list.forEach((step, index) => {
    const number = `${prefix}${index + first}`;
    const line = (text: string) => out.push(`${pad}${number}. ${text}`);
    const nested = (inner: readonly Step[]) => steps(inner, `${number}.`, depth + 1, routines, out);
    if ("action" in step) {
      const done = action(step.action, step.with);
      const extra = Object.keys(step.with)
        .filter((name) => !done.used.has(name))
        .map((name) => `${fieldName(name)} set to ${term(step.with[name]!)}`);
      const save =
        step.saveAs === undefined ? "" : `, and save the result as ${quoted(step.saveAs)}`;
      line(`${done.text}${extra.length === 0 ? "" : `, with ${extra.join(", ")}`}${save}.`);
    } else if ("remember" in step) {
      line(`Save ${quoted(step.remember)} as ${term(step.value)}.`);
    } else if ("if" in step) {
      line(`If ${term(step.if)}:`);
      nested(step.then);
      if (step.otherwise !== undefined) {
        out.push(`${pad}${" ".repeat(number.length + 2)}Otherwise:`);
        steps(step.otherwise, `${number}.`, depth + 1, routines, out, step.then.length + 1);
      }
    } else if ("forEach" in step) {
      const items = step.forEach.map((item) => term(item, true));
      line(
        `For each of ${items.length === 0 ? "nothing" : items.join(", ")}, calling it ${quoted(step.as)}:`,
      );
      nested(step.steps);
    } else if ("follow" in step) {
      const known = routines.has(step.follow) ? "" : " (no routine has this name)";
      line(`Do routine ${quoted(step.follow)}${known}.`);
    } else if ("waitMinutes" in step) {
      line(`Wait ${waitFor(step.waitMinutes)}.`);
    } else if ("waitUntil" in step) {
      line(
        `Wait until ${term(step.waitUntil)}. Stop if still waiting after ${duration(step.timeoutMinutes)}.`,
      );
    } else if ("stop" in step) {
      line("Stop the run here.");
    } else {
      line("Do an unrecognised step.");
    }
  });
}

export function describe(process: Process, labels?: DateLabels): string {
  const routines = process.routines ?? {};
  const routineNames = new Set(Object.keys(routines));
  const out = [start(process.start, labels)];
  if (process.condition !== undefined) out.push(`Only goes ahead if ${term(process.condition)}.`);

  steps(process.steps, "", 1, routineNames, out);
  if (eventSource(process.start) === "deals")
    out.push(
      "Reopening the deal cancels pending work. Existing tasks stay. Winning again creates a new task.",
    );
  for (const [name, body] of Object.entries(routines)) {
    out.push("", `Routine ${quoted(name)}:`);
    steps(body, "", 1, routineNames, out);
  }
  const transitions = process.transitions ?? [];
  if (transitions.length > 0) {
    out.push("", "It may change a record's state only in these ways:");
    for (const move of transitions) {
      const when = move.when === undefined ? "" : `, only if ${term(move.when)}`;
      out.push(`  - from ${quoted(move.from)} to ${quoted(move.to)}${when}`);
    }
  }
  const figures = Object.entries(process.figures ?? {});
  if (figures.length > 0) {
    out.push("Results:");
    for (const [name, figure] of figures) out.push(`  - ${quoted(name)}: ${term(figure)}`);
  }
  return out.join("\n").replace(/([?!]")\./g, "$1");
}

export function dependencies(process: Process): readonly string[] {
  const found = new Set<string>();
  const addList = (list: string) => found.add(list.startsWith("list:") ? list : `list:${list}`);
  const addField = (name: string) =>
    found.add(`field:${name.startsWith("before.") ? name.slice(7) : name}`);
  if ("list" in process.start) {
    addList(process.start.list);
    if ("field" in process.start && process.start.field !== undefined)
      addField(process.start.field);
  }
  visitProcess(process, {
    onTerm: (input) => {
      const obj = shape(input);
      if (obj !== undefined && typeof obj.field === "string") addField(obj.field);
    },
    onStep: (step) => {
      if ("action" in step && step.action === "createEntry") {
        if (typeof step.with.list === "string") addList(step.with.list);
        for (const name of Object.keys(step.with)) if (name !== "list") addField(name);
      }
    },
  });
  return [...found].sort();
}
