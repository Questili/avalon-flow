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

/** A list as its screens name it: "Members", one "member", and each field's label and choices. */
export type ListWords = {
  readonly name: string;
  readonly noun: string;
  readonly fields: ReadonlyMap<
    string,
    { readonly label: string; readonly options: ReadonlyMap<string, string> }
  >;
};
export type Words = ReadonlyMap<string, ListWords>;
// A screen's own label or a raw name read as words: escaped, but not quoted.
const plain = (text: string) => escape(text, "");
const one = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${plain(noun)}`;

/** Names fields and values for one list; without words, as the raw quoted names. */
type Speaker = {
  readonly field: (name: string) => string;
  readonly label: (name: string) => string;
  readonly literal: (literal: Value, field?: string) => string;
};
const RAW: Speaker = {
  field: fieldName,
  label: (name) => name,
  literal: (literal) => value(literal),
};
function speaker(list: ListWords | undefined): Speaker {
  const label = (name: string) => plain(list?.fields.get(name)?.label ?? name);
  return {
    field: (name) => `the ${plain(list?.noun ?? "record")}’s ${label(name)}`,
    label,
    literal: (literal, field) => {
      const option =
        typeof literal === "string" && field !== undefined
          ? list?.fields.get(field.replace(/^before\./, ""))?.options.get(literal)
          : undefined;
      return option === undefined ? value(literal) : plain(option);
    },
  };
}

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

function term(literalOrRef: Term, say: Speaker, nested = false, about?: string): string {
  const input = shape(literalOrRef);
  if (input === undefined) return say.literal(literalOrRef as Value, about);
  if (typeof input.field === "string") {
    return input.field.startsWith("before.")
      ? `${say.field(input.field.slice(7))} before the change`
      : say.field(input.field);
  }
  if (typeof input.variable === "string") return savedName(input.variable);
  if (typeof input.calculation === "string" && Array.isArray(input.values)) {
    const values = input.values as readonly Term[];
    // A typed value beside a field reads as that field's choice: Status equals In progress.
    const field = values
      .map((part) => shape(part)?.field)
      .find((name): name is string => typeof name === "string");
    const parts = values.map((part) => term(part, say, true, field));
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

const waitFor = (minutes: Term, say: Speaker) =>
  typeof minutes === "number" ? duration(minutes) : `${term(minutes, say)} minutes`;

function start(trigger: Start, words: Words | undefined, say: Speaker): string {
  const list = "list" in trigger ? words?.get(trigger.list) : undefined;
  const subject = (ref: string) =>
    words === undefined ? undefined : list ? one(list.noun) : `a record in ${plain(ref)}`;
  switch (trigger.when) {
    case "every":
      return `Every ${duration(trigger.minutes)}.`;
    case "date": {
      const { days, field } = trigger;
      const when =
        days === 0 ? "On" : plural(Math.abs(days), "day") + (days < 0 ? " before" : " after");
      const what = subject(trigger.list);
      const on =
        what === undefined
          ? `${quoted(field)} on ${listName(trigger.list)}`
          : `${what}’s ${say.label(field)}`;
      return `${when} ${on}.\nSkips records last edited by a coding agent.`;
    }
    case "recordButton": {
      const what = subject(trigger.list);
      return what === undefined
        ? `When you press the button on a record in ${listName(trigger.list)}.`
        : `When you press the button on ${what}.`;
    }
    case "button":
      return "When you choose Run now.";
    case "created": {
      const what = subject(trigger.list);
      const base =
        what === undefined
          ? `When an entry is added to list ${listName(trigger.list)}`
          : `When ${what} is added`;
      if (trigger.field === undefined) return `${base}.`;
      const shape =
        trigger.becomes === undefined
          ? "is filled in"
          : `is ${say.literal(trigger.becomes, trigger.field)}`;
      return `${base} and ${say.field(trigger.field)} ${shape}.`;
    }
    case "changed": {
      if (eventSource(trigger) === "deals")
        return "When someone marks an open deal Won, the whole team will see the task assigned to you. No deal details are copied.";
      const what = subject(trigger.list);
      const field = trigger.field;
      const changing =
        what === undefined
          ? field === undefined
            ? `an entry in list ${listName(trigger.list)}`
            : `${fieldName(field)} in list ${listName(trigger.list)}`
          : field === undefined
            ? what
            : `${what}’s ${say.label(field)}`;
      const from = trigger.from === undefined ? "" : ` from ${say.literal(trigger.from, field)}`;
      const to = trigger.becomes === undefined ? "" : ` to ${say.literal(trigger.becomes, field)}`;
      return `When ${changing} changes${from}${to}.`;
    }
    default:
      return "At an unrecognised moment.";
  }
}

function action(
  kind: Action,
  args: Readonly<Record<string, Term>>,
  words: Words | undefined,
  say: Speaker,
  privateTasks = false,
): { readonly text: string; readonly used: ReadonlySet<string> } {
  const arg = (name: string, about?: string) =>
    args[name] === undefined ? "nothing" : term(args[name], say, false, about);
  switch (kind) {
    case "createTask":
      return {
        text: `Create a ${privateTasks ? "private" : "team"} task${args.assignee === undefined ? "" : ` for ${arg("assignee")}`} titled ${arg("title")}${args.notes === undefined ? "" : `, with notes ${arg("notes")}`}`,
        used: new Set(["title", "notes", "assignee"]),
      };
    case "createEntry": {
      const list = args.list;
      const target = typeof list === "string" ? words?.get(list) : undefined;
      const where =
        target !== undefined
          ? `${one(target.noun)} to ${plain(target.name)}`
          : typeof list !== "string"
            ? `an entry to the list ${arg("list")}`
            : words === undefined
              ? `an entry to list ${listName(list)}`
              : `an entry to ${plain(list.replace(/^list:/, ""))}`;
      return {
        text: `Add ${where}, titled ${arg("title")}`,
        used: new Set(["list", "title"]),
      };
    }
    case "updateRecord": {
      const changes = [
        args.state === undefined ? "" : `${say.label("state")} to ${arg("state", "state")}`,
        args.title === undefined ? "" : `${say.label("title")} to ${arg("title")}`,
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

type Context = {
  readonly routines: ReadonlySet<string>;
  readonly words: Words | undefined;
  readonly say: Speaker;
  readonly privateTasks: boolean;
};
function steps(
  list: readonly Step[],
  prefix: string,
  depth: number,
  context: Context,
  out: string[],
  first = 1,
): void {
  const { routines, words, say, privateTasks } = context;
  const pad = "  ".repeat(depth);
  if (list.length === 0) {
    out.push(`${pad}Nothing.`);
    return;
  }
  list.forEach((step, index) => {
    const number = `${prefix}${index + first}`;
    const line = (text: string) => out.push(`${pad}${number}. ${text}`);
    const nested = (inner: readonly Step[]) => steps(inner, `${number}.`, depth + 1, context, out);
    if ("action" in step) {
      const done = action(step.action, step.with, words, say, privateTasks);
      const target =
        step.action === "createEntry" && typeof step.with.list === "string" && words
          ? speaker(words.get(step.with.list))
          : say;
      const extra = Object.keys(step.with)
        .filter((name) => !done.used.has(name))
        .map(
          (name) => `${target.field(name)} set to ${term(step.with[name]!, target, false, name)}`,
        );
      const save =
        step.saveAs === undefined ? "" : `, and save the result as ${quoted(step.saveAs)}`;
      line(`${done.text}${extra.length === 0 ? "" : `, with ${extra.join(", ")}`}${save}.`);
    } else if ("remember" in step) {
      line(`Save ${quoted(step.remember)} as ${term(step.value, say)}.`);
    } else if ("if" in step) {
      line(`If ${term(step.if, say)}:`);
      nested(step.then);
      if (step.otherwise !== undefined) {
        out.push(`${pad}${" ".repeat(number.length + 2)}Otherwise:`);
        steps(step.otherwise, `${number}.`, depth + 1, context, out, step.then.length + 1);
      }
    } else if ("forEach" in step) {
      const items = step.forEach.map((item) => term(item, say, true));
      line(
        `For each of ${items.length === 0 ? "nothing" : items.join(", ")}, calling it ${quoted(step.as)}:`,
      );
      nested(step.steps);
    } else if ("follow" in step) {
      const known = routines.has(step.follow) ? "" : " (no routine has this name)";
      line(`Do routine ${quoted(step.follow)}${known}.`);
    } else if ("waitMinutes" in step) {
      line(`Wait ${waitFor(step.waitMinutes, say)}.`);
    } else if ("waitUntil" in step) {
      line(
        `Wait until ${term(step.waitUntil, say)}. Stop if still waiting after ${duration(step.timeoutMinutes)}.`,
      );
    } else if ("stop" in step) {
      line("Stop the run here.");
    } else {
      line("Do an unrecognised step.");
    }
  });
}

/**
 * Without `words` every list, field and value is its raw quoted name; with them, as the screens
 * name it, falling back to the raw name unquoted.
 */
/** `privateTasks`: it watches a private list, so each task it makes is marked Only me. */
export function describe(process: Process, words?: Words, privateTasks = false): string {
  const routines = process.routines ?? {};
  const list = "list" in process.start ? words?.get(process.start.list) : undefined;
  const say = words === undefined ? RAW : speaker(list);
  const context = { routines: new Set(Object.keys(routines)), words, say, privateTasks };
  const out = [start(process.start, words, say)];
  if (process.condition !== undefined)
    out.push(`Only goes ahead if ${term(process.condition, say)}.`);

  steps(process.steps, "", 1, context, out);
  if (eventSource(process.start) === "deals")
    out.push(
      "Reopening the deal cancels pending work. Existing tasks stay. Winning again creates a new task.",
    );
  for (const [name, body] of Object.entries(routines)) {
    out.push("", `Routine ${quoted(name)}:`);
    steps(body, "", 1, context, out);
  }
  const transitions = process.transitions ?? [];
  if (transitions.length > 0) {
    out.push(
      "",
      words === undefined
        ? "It may change a record's state only in these ways:"
        : `It may change ${one(list?.noun ?? "record")}’s ${say.label("state")} only in these ways:`,
    );
    for (const move of transitions) {
      const when = move.when === undefined ? "" : `, only if ${term(move.when, say)}`;
      out.push(
        `  - from ${say.literal(move.from, "state")} to ${say.literal(move.to, "state")}${when}`,
      );
    }
  }
  const figures = Object.entries(process.figures ?? {});
  if (figures.length > 0) {
    out.push("Results:");
    for (const [name, figure] of figures) out.push(`  - ${quoted(name)}: ${term(figure, say)}`);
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
