import { kinSpaceRegisterId, type KinSpaceRegister } from "@t3tools/contracts";

import { ACTIONS, PROCESS_LIMITS, clientEquality } from "./model.ts";
import type { Action, Process, Start, Step, Term, Value } from "./model.ts";

const MAX_BYTES = 32_768;
const MAX_STEPS = 64;
const MAX_STEP_DEPTH = 6;
const MAX_FOR_EACH_DEPTH = 2;
const MAX_FOR_EACH_ITEMS = 32;
const MAX_TERM_DEPTH = 12;
const MAX_CALC_VALUES = 32;
const MAX_ROUTINES = 16;
const MAX_ROUTINE_DEPTH = 8;
const MAX_EXPANDED_STEPS = 512;
const MAX_TRANSITIONS = 32;
const MAX_FIGURES = 16;
const MAX_ENTRY_FIELDS = 22;
const MAX_STRING_LENGTH = 4_000;
const MAX_NAME_LENGTH = 60;
const MIN_MINUTES = 1;
const MAX_MINUTES = 525_600;
const MAX_NODES = 4_096;

const IDENTIFIER_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/;
const ROUTINE_NAME_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,59}$/;
const FIELD_NAME_RE = /^[a-z][a-zA-Z0-9_]{0,39}$/;
const FIELD_REF_RE = /^(?:before\.)?([a-z][a-zA-Z0-9_]{0,39})$/;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const UNSAFE_TEXT_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;

const FORBIDDEN_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
]);

const GOVERNANCE_KEYS = new Set([
  "key",
  "rev",
  "orgId",
  "actor",
  "runAs",
  "sensitive",
  "private",
  "visibleTo",
  "visibility",
  "audience",
  "share",
  "shared",
  "teamShared",
  "team",
  "teamSince",
  "people",
  "who",
  "access",
  "role",
  "roles",
  "permission",
  "permissions",
  "grant",
  "admin",
  "notify",
  "notifications",
  "notification",
  "recipients",
  "recipient",
  "channel",
  "channels",
  "broadcast",
  "webhook",
  "webhooks",
  "builtIn",
  "archivedAt",
  "system",
  "approve",
  "approved",
  "autoApprove",
  "override",
]);

type CalculationOp = Extract<Term, { readonly calculation: string }>["calculation"];

const CALC_ARITY: Readonly<Record<CalculationOp, readonly [number, number]>> = {
  not: [1, 1],
  subtract: [2, 2],
  divide: [2, 2],
  equal: [2, 2],
  notEqual: [2, 2],
  less: [2, 2],
  greater: [2, 2],
  atLeast: [2, 2],
  atMost: [2, 2],
  contains: [2, 2],
  daysBetween: [2, 2],
  add: [2, MAX_CALC_VALUES],
  multiply: [2, MAX_CALC_VALUES],
  join: [2, MAX_CALC_VALUES],
  all: [1, MAX_CALC_VALUES],
  any: [1, MAX_CALC_VALUES],
};

interface Context {
  nodes: number;
  chars: number;
  steps: number;
  readonly ancestors: Set<object>;
  readonly follows: string[];
}

function fail(message: string): never {
  throw new Error(message);
}

function chargeNode(ctx: Context): void {
  ctx.nodes += 1;
  if (ctx.nodes > MAX_NODES) fail("Process is too large.");
}

function chargeChars(ctx: Context, count: number): void {
  ctx.chars += count;
  if (ctx.chars > MAX_BYTES) fail("Process exceeds the 32 KiB size limit.");
}

function enterObject(ctx: Context, value: object): void {
  if (ctx.ancestors.has(value)) fail("Process contains a circular reference.");
  ctx.ancestors.add(value);
}

function leaveObject(ctx: Context, value: object): void {
  ctx.ancestors.delete(value);
}

function withPlainObject<T>(
  ctx: Context,
  input: unknown,
  label: string,
  maxKeys: number,
  fn: (obj: Record<string, unknown>) => T,
): T {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    fail(`${label} must be a structured entry.`);
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) {
    fail(`${label} must be a plain structured entry.`);
  }
  chargeNode(ctx);
  enterObject(ctx, input);
  try {
    const ownKeys = Reflect.ownKeys(input);
    if (ownKeys.length > maxKeys) fail(`${label} has too many fields.`);
    const out: Record<string, unknown> = {};
    for (const key of ownKeys) {
      if (typeof key !== "string") fail(`${label} contains an unsupported key.`);
      if (FORBIDDEN_KEYS.has(key)) fail(`${label} contains a disallowed key.`);
      const desc = Object.getOwnPropertyDescriptor(input, key);
      if (!desc || !desc.enumerable || desc.get !== undefined || desc.set !== undefined) {
        fail(`${label} contains an unsupported property.`);
      }
      chargeChars(ctx, key.length);
      out[key] = desc.value;
    }
    return fn(out);
  } finally {
    leaveObject(ctx, input);
  }
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: readonly string[],
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) fail(`Unknown field in ${label}.`);
  }
}

function withArray<T>(
  ctx: Context,
  input: unknown,
  label: string,
  maxLength: number,
  fn: (arr: readonly unknown[]) => T,
): T {
  if (!Array.isArray(input)) fail(`${label} must be a list.`);
  if (input.length > maxLength) fail(`${label} has too many items.`);
  chargeNode(ctx);
  enterObject(ctx, input);
  try {
    for (let i = 0; i < input.length; i += 1) {
      if (!Object.hasOwn(input, i)) fail(`${label} cannot contain empty slots.`);
      const desc = Object.getOwnPropertyDescriptor(input, i);
      if (!desc || desc.get !== undefined || desc.set !== undefined) {
        fail(`${label} contains an unsupported item.`);
      }
    }
    return fn(input);
  } finally {
    leaveObject(ctx, input);
  }
}

function isCustomList(value: string): value is KinSpaceRegister {
  const id = kinSpaceRegisterId(value);
  return id !== null && !FORBIDDEN_KEYS.has(id);
}

export const DEAL_WON = {
  when: "changed",
  list: "deals",
  field: "state",
  from: "open",
  becomes: "done",
} as const satisfies Start;

export function eventSource(start: Start) {
  if (!("list" in start)) return null;
  const { list } = start;
  if (list === "work" || list === "projects" || isCustomList(list)) return list;
  return list === DEAL_WON.list &&
    start.when === DEAL_WON.when &&
    start.field === DEAL_WON.field &&
    start.from === DEAL_WON.from &&
    start.becomes === DEAL_WON.becomes
    ? list
    : null;
}

function checkFollowUp(process: Process) {
  const { steps, condition } = process;
  const task = steps.at(-1);
  const delay = steps.length === 2 ? steps[0] : undefined;
  if (condition !== undefined && !clientEquality(condition))
    fail("Choose one verified client key or ask which client to use.");
  if (
    steps.length > 2 ||
    (delay && (!("waitMinutes" in delay) || typeof delay.waitMinutes !== "number")) ||
    process.routines ||
    process.figures ||
    process.transitions ||
    !task ||
    !("action" in task) ||
    task.action !== "createTask" ||
    task.saveAs ||
    task.with.notes !== undefined ||
    typeof task.with.title !== "string" ||
    task.with.title.length > 200 ||
    task.with.title.trim() !== task.with.title ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]|:\/\/|\b(?:DL|C)-\d+\b/iu.test(task.with.title)
  )
    fail(
      "A won deal can only create one task with a plain title, optionally after a delay. Leave out deal details.",
    );
}

function assertLabelText(input: string, label: string, exact = false): string {
  if (input.length > MAX_NAME_LENGTH * 2) {
    fail(`${label} must be ${MAX_NAME_LENGTH} characters or fewer.`);
  }
  if (CONTROL_CHAR_RE.test(input)) fail(`${label} contains unsupported characters.`);
  const trimmed = input.trim();
  if (exact && trimmed !== input) fail(`${label} cannot have leading or trailing spaces.`);
  if (trimmed.length === 0) fail(`${label} cannot be empty.`);
  if (trimmed.length > MAX_NAME_LENGTH) {
    fail(`${label} must be ${MAX_NAME_LENGTH} characters or fewer.`);
  }
  if (FORBIDDEN_KEYS.has(trimmed)) fail(`${label} uses a disallowed name.`);
  return trimmed;
}

function parseLabel(ctx: Context, input: unknown, label: string, exact = false): string {
  if (typeof input !== "string") fail(`${label} must be text.`);
  chargeChars(ctx, input.length);
  return assertLabelText(input, label, exact);
}

function parseName(ctx: Context, input: unknown, re: RegExp, label: string, noun = "name"): string {
  if (typeof input !== "string") fail(`${label} must be text.`);
  chargeChars(ctx, input.length);
  if (!re.test(input) || FORBIDDEN_KEYS.has(input)) fail(`${label} is not a valid ${noun}.`);
  return input;
}

function parseFieldRef(ctx: Context, input: unknown): string {
  if (typeof input !== "string") fail("Field reference must be text.");
  chargeChars(ctx, input.length);
  const match = FIELD_REF_RE.exec(input);
  if (!match || FORBIDDEN_KEYS.has(match[1]!)) {
    fail("Field reference is not valid.");
  }
  return input;
}

function parseMinutes(input: unknown, label: string): number {
  if (
    typeof input !== "number" ||
    !Number.isInteger(input) ||
    input < MIN_MINUTES ||
    input > MAX_MINUTES
  ) {
    fail(`${label} must be a whole number of minutes between ${MIN_MINUTES} and ${MAX_MINUTES}.`);
  }
  return input;
}

function parseValue(ctx: Context, input: unknown, label: string): Value {
  chargeNode(ctx);
  if (input === null) return null;
  if (typeof input === "boolean") return input;
  if (typeof input === "number") {
    if (!Number.isFinite(input)) fail(`${label} must be a valid number.`);
    return Object.is(input, -0) ? 0 : input;
  }
  if (typeof input === "string") {
    if (input.length > MAX_STRING_LENGTH) fail(`${label} is too long.`);
    chargeChars(ctx, input.length);
    if (UNSAFE_TEXT_CHAR_RE.test(input)) fail(`${label} contains unsupported characters.`);
    return input;
  }
  fail(`${label} must be text, a number, true/false, or empty.`);
}

function isPrimitiveValue(term: Term): term is Value {
  return term === null || typeof term !== "object";
}

function parseTerm(ctx: Context, input: unknown, depth: number, label: string): Term {
  if (depth > MAX_TERM_DEPTH) fail(`${label} is nested too deeply.`);
  if (
    input === null ||
    typeof input === "string" ||
    typeof input === "number" ||
    typeof input === "boolean"
  ) {
    return parseValue(ctx, input, label);
  }
  if (typeof input !== "object" || Array.isArray(input)) {
    fail(`${label} is not a valid value.`);
  }

  return withPlainObject<Term>(ctx, input, label, 2, (obj) => {
    if (Object.hasOwn(obj, "field")) {
      checkAllowedKeys(obj, ["field"], "field value");
      return { field: parseFieldRef(ctx, obj.field) };
    }
    if (Object.hasOwn(obj, "variable")) {
      checkAllowedKeys(obj, ["variable"], "saved value");
      return { variable: parseName(ctx, obj.variable, IDENTIFIER_RE, "Saved value name") };
    }
    if (Object.hasOwn(obj, "calculation")) {
      checkAllowedKeys(obj, ["calculation", "values"], "calculation");
      if (typeof obj.calculation !== "string" || !Object.hasOwn(CALC_ARITY, obj.calculation)) {
        fail("Unsupported calculation.");
      }
      const op = obj.calculation as CalculationOp;
      const [minArity, maxArity] = CALC_ARITY[op];
      return withArray(ctx, obj.values, "Calculation values", maxArity, (rawValues) => {
        if (rawValues.length < minArity) fail("Calculation has the wrong number of values.");
        return {
          calculation: op,
          values: rawValues.map((item) => parseTerm(ctx, item, depth + 1, "Calculation value")),
        };
      });
    }
    fail(`${label} is not a valid value.`);
  });
}

function parseNonEmptyTextTerm(ctx: Context, input: unknown, label: string): Term {
  const term = parseTerm(ctx, input, 0, label);
  if (isPrimitiveValue(term)) {
    if (typeof term !== "string" || term.trim().length === 0) {
      fail(`${label} must be non-empty text.`);
    }
  }
  return term;
}

function parseOptionalTextTerm(ctx: Context, input: unknown, label: string): Term {
  const term = parseTerm(ctx, input, 0, label);
  if (isPrimitiveValue(term) && typeof term !== "string") {
    fail(`${label} must be text.`);
  }
  return term;
}

function parseRevTerm(ctx: Context, input: unknown): Term {
  const term = parseTerm(ctx, input, 0, "Record revision");
  if (isPrimitiveValue(term)) {
    if (typeof term !== "number" || !Number.isInteger(term) || term < 0) {
      fail("Record revision must be a non-negative whole number.");
    }
  }
  return term;
}

function parseActionWith(
  ctx: Context,
  action: Action,
  rawWith: unknown,
): Readonly<Record<string, Term>> {
  const maxKeys = action === "createEntry" ? MAX_ENTRY_FIELDS : 4;
  return withPlainObject<Readonly<Record<string, Term>>>(
    ctx,
    rawWith,
    "action details",
    maxKeys,
    (obj) => {
      switch (action) {
        case "createTask": {
          if (Object.hasOwn(obj, "owner"))
            fail(
              "Use assignee with a teammate’s name to give the task to them; without it, the task goes to the workflow’s maker.",
            );
          checkAllowedKeys(obj, ["title", "notes", "assignee"], "createTask details");
          if (!Object.hasOwn(obj, "title")) fail("createTask requires a title.");
          const title = parseNonEmptyTextTerm(ctx, obj.title, "Task title");
          const notes = Object.hasOwn(obj, "notes")
            ? parseOptionalTextTerm(ctx, obj.notes, "Task notes")
            : undefined;
          const assignee = obj.assignee;
          if (assignee !== undefined) {
            if (typeof assignee !== "string" || !assignee.trim() || assignee.length > 80)
              fail("assignee takes one teammate’s name.");
            // The record that started the run may be one the assignee can't see.
            if (typeof title !== "string" || (notes !== undefined && typeof notes !== "string"))
              fail(
                "A task for someone else takes a plain title and notes, so it passes on nothing from the record.",
              );
            chargeChars(ctx, assignee.length);
          }
          return {
            title,
            ...(notes !== undefined ? { notes } : {}),
            ...(typeof assignee === "string" ? { assignee: assignee.trim() } : {}),
          };
        }
        case "createEntry": {
          if (!Object.hasOwn(obj, "list")) fail("createEntry requires a list.");
          if (typeof obj.list !== "string" || !isCustomList(obj.list)) {
            fail("createEntry list must be a custom list (list:<id>).");
          }
          chargeChars(ctx, obj.list.length);
          if (!Object.hasOwn(obj, "title")) fail("createEntry requires a title.");
          const out: Record<string, Term> = {
            list: obj.list,
            title: parseNonEmptyTextTerm(ctx, obj.title, "Entry title"),
          };
          for (const key of Object.keys(obj)) {
            if (key === "list" || key === "title") continue;
            if (!FIELD_NAME_RE.test(key) || FORBIDDEN_KEYS.has(key) || GOVERNANCE_KEYS.has(key)) {
              fail("createEntry contains a disallowed field.");
            }
            out[key] = parseTerm(ctx, obj[key], 0, "Entry field");
          }
          return out;
        }
        case "updateRecord": {
          checkAllowedKeys(obj, ["key", "rev", "state", "title"], "updateRecord details");
          if (!Object.hasOwn(obj, "key")) fail("updateRecord requires a record key.");
          if (!Object.hasOwn(obj, "rev")) fail("updateRecord requires a record revision.");
          const hasState = Object.hasOwn(obj, "state");
          const hasTitle = Object.hasOwn(obj, "title");
          if (!hasState && !hasTitle) fail("updateRecord must change state, title, or both.");
          const out: Record<string, Term> = {
            key: parseNonEmptyTextTerm(ctx, obj.key, "Record key"),
            rev: parseRevTerm(ctx, obj.rev),
          };
          if (hasState) {
            const stateTerm = parseNonEmptyTextTerm(ctx, obj.state, "Record state");
            out.state =
              typeof stateTerm === "string"
                ? assertLabelText(stateTerm, "Record state")
                : stateTerm;
          }
          if (hasTitle) out.title = parseNonEmptyTextTerm(ctx, obj.title, "Record title");
          return out;
        }
        case "linkRecords": {
          checkAllowedKeys(obj, ["key", "other"], "linkRecords details");
          if (!Object.hasOwn(obj, "key") || !Object.hasOwn(obj, "other")) {
            fail("linkRecords requires both key and other.");
          }
          return {
            key: parseNonEmptyTextTerm(ctx, obj.key, "Record key"),
            other: parseNonEmptyTextTerm(ctx, obj.other, "Linked record key"),
          };
        }
        case "requestApproval": {
          checkAllowedKeys(obj, ["question"], "requestApproval details");
          if (!Object.hasOwn(obj, "question")) fail("requestApproval requires a question.");
          return { question: parseNonEmptyTextTerm(ctx, obj.question, "Approval question") };
        }
        case "sendMessage": {
          checkAllowedKeys(obj, ["text"], "sendMessage details");
          if (!Object.hasOwn(obj, "text")) fail("sendMessage requires text.");
          return { text: parseNonEmptyTextTerm(ctx, obj.text, "Message text") };
        }
      }
    },
  );
}

function isAction(value: unknown): value is Action {
  return typeof value === "string" && ACTIONS.has(value);
}

function parseStep(ctx: Context, input: unknown, stepDepth: number, forEachDepth: number): Step {
  if (stepDepth > MAX_STEP_DEPTH) fail("Steps are nested too deeply.");
  ctx.steps += 1;
  if (ctx.steps > MAX_STEPS) fail(`Process cannot have more than ${MAX_STEPS} steps.`);

  return withPlainObject<Step>(ctx, input, "step", 3, (obj) => {
    if (Object.hasOwn(obj, "action")) {
      checkAllowedKeys(obj, ["action", "with", "saveAs"], "action step");
      if (!isAction(obj.action)) fail("Unsupported action.");
      if (!Object.hasOwn(obj, "with")) fail("Action step requires details in with.");
      const withArgs = parseActionWith(ctx, obj.action, obj.with);
      // A saved task key lets a later step retitle it from the record.
      if (Object.hasOwn(obj, "saveAs") && withArgs.assignee !== undefined)
        fail(
          "A task for a teammate takes plain words: they may not see the record that started it. Leave out saveAs.",
        );
      if (Object.hasOwn(obj, "saveAs")) {
        return {
          action: obj.action,
          with: withArgs,
          saveAs: parseName(ctx, obj.saveAs, IDENTIFIER_RE, "saveAs name"),
        };
      }
      return { action: obj.action, with: withArgs };
    }

    if (Object.hasOwn(obj, "remember")) {
      checkAllowedKeys(obj, ["remember", "value"], "remember step");
      if (!Object.hasOwn(obj, "value")) fail("Remember step requires a value.");
      return {
        remember: parseName(ctx, obj.remember, IDENTIFIER_RE, "Remember name"),
        value: parseTerm(ctx, obj.value, 0, "Remember value"),
      };
    }

    if (Object.hasOwn(obj, "if")) {
      checkAllowedKeys(obj, ["if", "then", "otherwise"], "if step");
      if (!Object.hasOwn(obj, "then")) fail("If step requires then steps.");
      const cond = parseTerm(ctx, obj.if, 0, "If condition");
      const thenSteps = parseStepList(
        ctx,
        obj.then,
        stepDepth + 1,
        forEachDepth,
        "then steps",
        false,
      );
      if (Object.hasOwn(obj, "otherwise")) {
        const otherwise = parseStepList(
          ctx,
          obj.otherwise,
          stepDepth + 1,
          forEachDepth,
          "otherwise steps",
          false,
        );
        // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
        return { if: cond, then: thenSteps, otherwise };
      }
      // oxlint-disable-next-line unicorn/no-thenable -- Step contract uses 'then' for branch steps
      return { if: cond, then: thenSteps };
    }

    if (Object.hasOwn(obj, "forEach")) {
      checkAllowedKeys(obj, ["forEach", "as", "steps"], "forEach step");
      if (forEachDepth + 1 > MAX_FOR_EACH_DEPTH) {
        fail("Repeat steps cannot be nested that deeply.");
      }
      if (!Object.hasOwn(obj, "as")) fail("forEach step requires an item name in as.");
      if (!Object.hasOwn(obj, "steps")) fail("forEach step requires steps.");
      const items = withArray(ctx, obj.forEach, "forEach items", MAX_FOR_EACH_ITEMS, (rawItems) => {
        if (rawItems.length === 0) fail("forEach requires at least one item.");
        return rawItems.map((item) => parseTerm(ctx, item, 0, "forEach item"));
      });
      const asName = parseName(ctx, obj.as, IDENTIFIER_RE, "forEach item name");
      const innerSteps = parseStepList(
        ctx,
        obj.steps,
        stepDepth + 1,
        forEachDepth + 1,
        "forEach steps",
        false,
      );
      return { forEach: items, as: asName, steps: innerSteps };
    }

    if (Object.hasOwn(obj, "follow")) {
      checkAllowedKeys(obj, ["follow"], "follow step");
      const target = parseName(ctx, obj.follow, ROUTINE_NAME_RE, "Routine name", "routine name");
      ctx.follows.push(target);
      return { follow: target };
    }

    if (Object.hasOwn(obj, "waitMinutes")) {
      checkAllowedKeys(obj, ["waitMinutes"], "waitMinutes step");
      const minutesTerm = parseTerm(ctx, obj.waitMinutes, 0, "Wait minutes");
      if (isPrimitiveValue(minutesTerm)) {
        if (parseMinutes(minutesTerm, "Wait minutes") > PROCESS_LIMITS.maxWaitMinutes)
          fail("Wait for at most 30 days.");
      }
      return { waitMinutes: minutesTerm };
    }

    if (Object.hasOwn(obj, "waitUntil")) {
      checkAllowedKeys(obj, ["waitUntil", "timeoutMinutes"], "waitUntil step");
      if (!Object.hasOwn(obj, "timeoutMinutes")) {
        fail("waitUntil step requires timeoutMinutes.");
      }
      const timeoutMinutes = parseMinutes(obj.timeoutMinutes, "Wait timeout");
      if (timeoutMinutes > PROCESS_LIMITS.maxWaitUntilTimeoutMinutes)
        fail("Check for at most seven days.");
      return {
        waitUntil: parseTerm(ctx, obj.waitUntil, 0, "waitUntil condition"),
        timeoutMinutes,
      };
    }

    if (Object.hasOwn(obj, "stop")) {
      checkAllowedKeys(obj, ["stop"], "stop step");
      if (obj.stop !== true) fail("stop must be true.");
      return { stop: true };
    }

    fail("Step is missing a recognized step type.");
  });
}

function parseStepList(
  ctx: Context,
  input: unknown,
  stepDepth: number,
  forEachDepth: number,
  label: string,
  allowEmpty: boolean,
): readonly Step[] {
  return withArray(ctx, input, label, MAX_STEPS, (arr) => {
    if (!allowEmpty && arr.length === 0) fail(`${label} cannot be empty.`);
    return arr.map((step) => parseStep(ctx, step, stepDepth, forEachDepth));
  });
}

function parseStart(ctx: Context, input: unknown): Start {
  return withPlainObject<Start>(ctx, input, "start", 5, (obj) => {
    if (obj.when === "created" || obj.when === "changed") {
      checkAllowedKeys(
        obj,
        obj.when === "created"
          ? ["when", "list", "field", "becomes"]
          : ["when", "list", "field", "becomes", "from"],
        "start",
      );
      if (typeof obj.list !== "string") {
        fail("Choose a list to start the workflow.");
      }
      chargeChars(ctx, obj.list.length);
      const hasField = Object.hasOwn(obj, "field");
      const hasBecomes = Object.hasOwn(obj, "becomes");
      const hasFrom = Object.hasOwn(obj, "from");
      if ((hasBecomes || hasFrom) && !hasField) {
        fail("Start field is required when checking becomes or from.");
      }
      const field = hasField
        ? parseName(ctx, obj.field, FIELD_NAME_RE, "Start field", "field name")
        : undefined;
      const becomes = hasBecomes ? parseValue(ctx, obj.becomes, "Start becomes value") : undefined;
      const from = hasFrom ? parseValue(ctx, obj.from, "Start from value") : undefined;
      return {
        when: obj.when,
        list: obj.list,
        ...(field !== undefined ? { field } : {}),
        ...(becomes !== undefined ? { becomes } : {}),
        ...(from !== undefined ? { from } : {}),
      };
    }

    if (obj.when === "every") {
      checkAllowedKeys(obj, ["when", "minutes"], "start");
      return { when: "every", minutes: parseMinutes(obj.minutes, "Start interval") };
    }

    if (obj.when === "recordButton" || obj.when === "date") {
      checkAllowedKeys(
        obj,
        obj.when === "date" ? ["when", "list", "field", "days"] : ["when", "list"],
        "start",
      );
      const list = obj.list;
      if (
        typeof list !== "string" ||
        (list !== "work" && list !== "projects" && !isCustomList(list))
      )
        fail(
          obj.when === "date"
            ? "Choose shared tasks, projects or a team list for the date."
            : "Record buttons work on shared tasks (work), projects and team lists (list:<id>), not Clients, Deals or Invoices. Workflows can’t send email outside the company.",
        );
      chargeChars(ctx, list.length);
      if (obj.when === "date") {
        const { days } = obj;
        if (typeof days !== "number" || !Number.isInteger(days) || Math.abs(days) > 365)
          fail("Choose a whole number of days from -365 to 365.");
        return {
          when: "date",
          list,
          field: parseName(ctx, obj.field, FIELD_NAME_RE, "Start field", "field name"),
          days,
        };
      }
      return { when: "recordButton", list };
    }

    if (obj.when === "button") {
      checkAllowedKeys(obj, ["when"], "start");
      return { when: "button" };
    }

    fail("Start must specify when as created, changed, every, button, recordButton or date.");
  });
}

function parseRoutines(ctx: Context, input: unknown): Readonly<Record<string, readonly Step[]>> {
  return withPlainObject(ctx, input, "routines", MAX_ROUTINES, (obj) => {
    const out: Record<string, readonly Step[]> = {};
    for (const key of Object.keys(obj)) {
      const name = parseName(ctx, key, ROUTINE_NAME_RE, "Routine name", "routine name");
      out[name] = parseStepList(ctx, obj[key], 0, 0, "Routine steps", false);
    }
    return out;
  });
}

function parseTransitions(
  ctx: Context,
  input: unknown,
): readonly { readonly from: string; readonly to: string; readonly when?: Term }[] {
  return withArray(ctx, input, "transitions", MAX_TRANSITIONS, (arr) =>
    arr.map((item) =>
      withPlainObject<{ readonly from: string; readonly to: string; readonly when?: Term }>(
        ctx,
        item,
        "transition",
        3,
        (obj) => {
          checkAllowedKeys(obj, ["from", "to", "when"], "transition");
          if (!Object.hasOwn(obj, "from") || !Object.hasOwn(obj, "to")) {
            fail("Transition requires both from and to states.");
          }
          const from = parseLabel(ctx, obj.from, "Transition from state");
          const to = parseLabel(ctx, obj.to, "Transition to state");
          if (Object.hasOwn(obj, "when")) {
            return { from, to, when: parseTerm(ctx, obj.when, 0, "Transition condition") };
          }
          return { from, to };
        },
      ),
    ),
  );
}

function parseFigures(ctx: Context, input: unknown): Readonly<Record<string, Term>> {
  return withPlainObject(ctx, input, "figures", MAX_FIGURES, (obj) => {
    const out: Record<string, Term> = {};
    for (const key of Object.keys(obj)) {
      const name = parseLabel(ctx, key, "Figure name", true);
      out[name] = parseTerm(ctx, obj[key], 0, "Figure value");
    }
    return out;
  });
}

interface RoutineStats {
  readonly steps: number;
  readonly height: number;
  readonly forEachDepth: number;
}

// Rejects routine cycles, deep call chains, and DAG fanout bombs regardless of key order.
function verifyRoutines(
  steps: readonly Step[],
  routines: Readonly<Record<string, readonly Step[]>> | undefined,
  follows: readonly string[],
): void {
  for (const target of follows) {
    if (!routines || !Object.hasOwn(routines, target)) {
      fail("Follow step references a routine that does not exist.");
    }
  }
  if (!routines) return;

  const state = new Map<string, "visiting" | "done">();
  const memo = new Map<string, RoutineStats>();

  const measureSteps = (list: readonly Step[]): RoutineStats => {
    let total = 0;
    let maxHeight = 0;
    let maxForEach = 0;
    const merge = (stats: RoutineStats, dh = 0, df = 0) => {
      total += stats.steps;
      maxHeight = Math.max(maxHeight, stats.height + dh);
      maxForEach = Math.max(maxForEach, stats.forEachDepth + df);
    };
    for (const step of list) {
      total += 1;
      if ("if" in step) {
        merge(measureSteps(step.then));
        if (step.otherwise) merge(measureSteps(step.otherwise));
      } else if ("forEach" in step) {
        merge(measureSteps(step.steps), 0, 1);
      } else if ("follow" in step) {
        merge(visitRoutine(step.follow), 1, 0);
      }
      if (total > MAX_EXPANDED_STEPS) fail("Process expands to too many steps.");
      if (maxHeight > MAX_ROUTINE_DEPTH) fail("Routines are nested too deeply.");
      if (maxForEach > MAX_FOR_EACH_DEPTH) fail("Repeat steps cannot be nested that deeply.");
    }
    return { steps: total, height: maxHeight, forEachDepth: maxForEach };
  };

  const visitRoutine = (name: string): RoutineStats => {
    const current = state.get(name);
    if (current === "visiting") fail("Routines cannot circle back to themselves.");
    if (current === "done") return memo.get(name)!;

    state.set(name, "visiting");
    const stats = measureSteps(routines[name]!);
    state.set(name, "done");
    memo.set(name, stats);
    return stats;
  };

  for (const name of Object.keys(routines)) {
    visitRoutine(name);
  }
  measureSteps(steps);
}

export function parseProcess(input: unknown): Process {
  const ctx: Context = {
    nodes: 0,
    chars: 0,
    steps: 0,
    ancestors: new Set(),
    follows: [],
  };

  const process = withPlainObject(ctx, input, "process", 7, (obj): Process => {
    checkAllowedKeys(
      obj,
      ["name", "start", "condition", "steps", "routines", "transitions", "figures"],
      "process",
    );
    if (!Object.hasOwn(obj, "name")) fail("Process name is required.");
    if (!Object.hasOwn(obj, "start")) fail("Process start is required.");
    if (!Object.hasOwn(obj, "steps")) fail("Process steps are required.");

    const name = parseLabel(ctx, obj.name, "Process name");
    const start = parseStart(ctx, obj.start);
    const condition = Object.hasOwn(obj, "condition")
      ? parseTerm(ctx, obj.condition, 0, "Process condition")
      : undefined;
    const steps = parseStepList(ctx, obj.steps, 0, 0, "Process steps", true);
    const routines = Object.hasOwn(obj, "routines") ? parseRoutines(ctx, obj.routines) : undefined;
    const transitions = Object.hasOwn(obj, "transitions")
      ? parseTransitions(ctx, obj.transitions)
      : undefined;
    const figures = Object.hasOwn(obj, "figures") ? parseFigures(ctx, obj.figures) : undefined;

    const hasBehavior =
      steps.length > 0 ||
      (transitions !== undefined && transitions.length > 0) ||
      (figures !== undefined && Object.keys(figures).length > 0);
    if (!hasBehavior) {
      fail("Process must include at least one step, transition, or figure.");
    }

    verifyRoutines(steps, routines, ctx.follows);

    return {
      name,
      start,
      ...(condition !== undefined ? { condition } : {}),
      steps,
      ...(routines !== undefined ? { routines } : {}),
      ...(transitions !== undefined ? { transitions } : {}),
      ...(figures !== undefined ? { figures } : {}),
    };
  });

  if ("list" in process.start) {
    const list = eventSource(process.start);
    if (!list) fail("That record change cannot start a workflow.");
    if (list === "deals") checkFollowUp(process);
  }
  const byteSize = Buffer.byteLength(JSON.stringify(process), "utf8");
  if (byteSize > MAX_BYTES) {
    fail("Process exceeds the 32 KiB size limit.");
  }
  return process;
}

const optionalFields = [
  "- condition (optional): check required before steps run.",
  "- steps: up to 64 steps including routines; 32 KiB.",
  "- routines (optional): named reusable step lists ({name:[...]}); cannot circle back to themselves.",
  "- transitions (optional): [{from, to, when?}] limiting this process's own status moves; never overrides team rules.",
  "- figures (optional): named output values ({label: value}).",
  "",
  "Values (used in condition, with, value, if, waitMinutes, waitUntil, figures):",
].join("\n");

const stepGuide = [
  "- Direct: text, number, true/false, or empty (null).",
  '- Field: {field:"title"} or prior {field:"before.state"} (no before.* for recordButton). Use key, rev, list, state, title, owner, project, client, due or safe shared fields.',
  '- Saved value: {variable:"name"} (from remember, saveAs, or as).',
  "- Calculation: {calculation, values:[...]} (1 value: not; 2 values: subtract, divide, equal, notEqual, less, greater, atLeast, atMost, contains, daysBetween; 2+: add, multiply, join; 1+: all, any).",
  "",
  "Steps:",
  "- {action, with:{...}, saveAs?}:",
  "  - createTask: shared task with title, optional notes",
  '  - createEntry: add to a shared list ("list:<id>"), title and plain fields',
  "  - updateRecord: key, rev, plus state and/or title",
  "  - linkRecords: key, other",
  "  - requestApproval: question (human review of the run; never grants extra authority)",
  "  - sendMessage: text (private DM to the initiator only)",
  '- {remember:"name", value} | {if, then:[...], otherwise?:[...]} | {forEach:[...], as:"name", steps:[...]}',
  '- {follow:"routineName"} | {waitMinutes} | {waitUntil, timeoutMinutes} (up to 30 days for a delay or 7 days for a condition) | {stop:true}',
  "",
  "Private records and sensitive fields stay out, except a private list’s own entries (date start). Writes start no workflow; access is fixed.",
  "",
].join("\n");

export function processGuide(readable: readonly string[], won: boolean) {
  const lists = new Set<string>();
  for (const list of readable) {
    if (eventSource({ when: "created", list })) lists.add(isCustomList(list) ? "list:<id>" : list);
  }
  const hint = lists.size
    ? " Lists: " +
      new Intl.ListFormat("en", { type: "disjunction" }).format(
        [...lists].map((list) => JSON.stringify(list)),
      ) +
      "."
    : "";
  return [
    "Process fields:",
    "- name: title, 1-60 characters.",
    `- start: {when:"created", list, field?, becomes?} | {when:"changed", list, field?, from?, becomes?} | {when:"every", minutes} (1-525600) | {when:"button"} | {when:"recordButton", list}.${hint}`,
    won
      ? [
          "Deal Won: one team task, fixed title, no deal details. For one client, require client equal to its verified key or ask.",
          "Won example:",
          JSON.stringify({
            name: "Kickoff",
            start: DEAL_WON,
            steps: [{ action: "createTask", with: { title: "Plan kickoff" } }],
          }),
          "- steps: up to 64 including routines; 32 KiB.",
          "Optional: condition, routines ({name:[...]}, no cycles), transitions ([{from,to,when?}], team rules apply), figures ({label:value}).",
          "",
          "Values:",
        ].join("\n")
      : optionalFields,
    stepGuide,
    "Example:",
    '{"name":"Kick off onboarding","start":{"when":"changed","list":"work","field":"state","becomes":"doing"},"steps":[{"action":"createTask","with":{"title":{"calculation":"join","values":["Onboard ",{"field":"title"}]}},"saveAs":"task"},{"action":"sendMessage","with":{"text":"Onboarding task created."}}],"figures":{"FollowUp":{"variable":"task"}}}',
  ].join("\n");
}
