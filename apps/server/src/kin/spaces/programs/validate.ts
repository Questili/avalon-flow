import { kinSpaceRegisterId } from "@t3tools/contracts";

import { PROCESS_LIMITS } from "./decide.ts";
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

const PROCESS_KEYS = new Set([
  "name",
  "start",
  "condition",
  "steps",
  "routines",
  "transitions",
  "figures",
]);
const START_CREATED_KEYS = new Set(["when", "list", "field", "becomes"]);
const START_CHANGED_KEYS = new Set(["when", "list", "field", "becomes", "from"]);
const START_EVERY_KEYS = new Set(["when", "minutes"]);
const START_BUTTON_KEYS = new Set(["when"]);
const TRANSITION_KEYS = new Set(["from", "to", "when"]);

const STEP_ACTION_KEYS = new Set(["action", "with", "saveAs"]);
const STEP_REMEMBER_KEYS = new Set(["remember", "value"]);
const STEP_IF_KEYS = new Set(["if", "then", "otherwise"]);
const STEP_FOR_EACH_KEYS = new Set(["forEach", "as", "steps"]);
const STEP_FOLLOW_KEYS = new Set(["follow"]);
const STEP_WAIT_MINUTES_KEYS = new Set(["waitMinutes"]);
const STEP_WAIT_UNTIL_KEYS = new Set(["waitUntil", "timeoutMinutes"]);
const STEP_STOP_KEYS = new Set(["stop"]);

const TERM_FIELD_KEYS = new Set(["field"]);
const TERM_VARIABLE_KEYS = new Set(["variable"]);
const TERM_CALC_KEYS = new Set(["calculation", "values"]);

const CREATE_TASK_KEYS = new Set(["title", "notes"]);
const UPDATE_RECORD_KEYS = new Set(["key", "rev", "state", "title"]);
const LINK_RECORDS_KEYS = new Set(["key", "other"]);
const REQUEST_APPROVAL_KEYS = new Set(["question"]);
const SEND_MESSAGE_KEYS = new Set(["text"]);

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

function asPlainObject(
  ctx: Context,
  input: unknown,
  label: string,
  maxKeys: number,
): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    fail(`${label} must be a structured entry.`);
  }
  const proto = Object.getPrototypeOf(input);
  if (proto !== Object.prototype && proto !== null) {
    fail(`${label} must be a plain structured entry.`);
  }
  chargeNode(ctx);
  enterObject(ctx, input);

  const ownKeys = Reflect.ownKeys(input);
  if (ownKeys.length > maxKeys) {
    leaveObject(ctx, input);
    fail(`${label} has too many fields.`);
  }

  const out: Record<string, unknown> = {};
  for (const key of ownKeys) {
    if (typeof key !== "string") {
      leaveObject(ctx, input);
      fail(`${label} contains an unsupported key.`);
    }
    if (FORBIDDEN_KEYS.has(key)) {
      leaveObject(ctx, input);
      fail(`${label} contains a disallowed key.`);
    }
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (!desc || !desc.enumerable || desc.get !== undefined || desc.set !== undefined) {
      leaveObject(ctx, input);
      fail(`${label} contains an unsupported property.`);
    }
    chargeChars(ctx, key.length);
    out[key] = desc.value;
  }
  return out;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      fail(`Unknown field in ${label}.`);
    }
  }
}

function asArray(
  ctx: Context,
  input: unknown,
  label: string,
  maxLength: number,
): readonly unknown[] {
  if (!Array.isArray(input)) fail(`${label} must be a list.`);
  if (input.length > maxLength) fail(`${label} has too many items.`);
  chargeNode(ctx);
  enterObject(ctx, input);
  for (let i = 0; i < input.length; i += 1) {
    if (!Object.hasOwn(input, i)) {
      leaveObject(ctx, input);
      fail(`${label} cannot contain empty slots.`);
    }
    const desc = Object.getOwnPropertyDescriptor(input, i);
    if (!desc || desc.get !== undefined || desc.set !== undefined) {
      leaveObject(ctx, input);
      fail(`${label} contains an unsupported item.`);
    }
  }
  return input;
}

function isCustomList(value: string): boolean {
  const id = kinSpaceRegisterId(value);
  return id !== null && !FORBIDDEN_KEYS.has(id);
}

function isAllowedSource(value: string): boolean {
  return value === "work" || value === "projects" || isCustomList(value);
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

function parseIdentifier(ctx: Context, input: unknown, label: string): string {
  if (typeof input !== "string") fail(`${label} must be text.`);
  chargeChars(ctx, input.length);
  if (!IDENTIFIER_RE.test(input) || FORBIDDEN_KEYS.has(input)) {
    fail(`${label} is not a valid name.`);
  }
  return input;
}

function parseRoutineName(ctx: Context, input: unknown, label: string): string {
  if (typeof input !== "string") fail(`${label} must be text.`);
  chargeChars(ctx, input.length);
  if (!ROUTINE_NAME_RE.test(input) || FORBIDDEN_KEYS.has(input)) {
    fail(`${label} is not a valid routine name.`);
  }
  return input;
}

function parseFieldName(ctx: Context, input: unknown, label: string): string {
  if (typeof input !== "string") fail(`${label} must be text.`);
  chargeChars(ctx, input.length);
  if (!FIELD_NAME_RE.test(input) || FORBIDDEN_KEYS.has(input)) {
    fail(`${label} is not a valid field name.`);
  }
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

  const obj = asPlainObject(ctx, input, label, 2);
  try {
    if (Object.hasOwn(obj, "field")) {
      checkAllowedKeys(obj, TERM_FIELD_KEYS, "field value");
      return { field: parseFieldRef(ctx, obj.field) };
    }
    if (Object.hasOwn(obj, "variable")) {
      checkAllowedKeys(obj, TERM_VARIABLE_KEYS, "saved value");
      return { variable: parseIdentifier(ctx, obj.variable, "Saved value name") };
    }
    if (Object.hasOwn(obj, "calculation")) {
      checkAllowedKeys(obj, TERM_CALC_KEYS, "calculation");
      if (typeof obj.calculation !== "string" || !Object.hasOwn(CALC_ARITY, obj.calculation)) {
        fail("Unsupported calculation.");
      }
      const op = obj.calculation as CalculationOp;
      const [minArity, maxArity] = CALC_ARITY[op];
      const rawValues = asArray(ctx, obj.values, "Calculation values", maxArity);
      try {
        if (rawValues.length < minArity) {
          fail("Calculation has the wrong number of values.");
        }
        const values = rawValues.map((item) =>
          parseTerm(ctx, item, depth + 1, "Calculation value"),
        );
        return { calculation: op, values };
      } finally {
        leaveObject(ctx, rawValues);
      }
    }
    fail(`${label} is not a valid value.`);
  } finally {
    leaveObject(ctx, input);
  }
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
  const obj = asPlainObject(ctx, rawWith, "action details", maxKeys);
  try {
    const out: Record<string, Term> = {};
    switch (action) {
      case "createTask": {
        checkAllowedKeys(obj, CREATE_TASK_KEYS, "createTask details");
        if (!Object.hasOwn(obj, "title")) fail("createTask requires a title.");
        out.title = parseNonEmptyTextTerm(ctx, obj.title, "Task title");
        if (Object.hasOwn(obj, "notes")) {
          out.notes = parseOptionalTextTerm(ctx, obj.notes, "Task notes");
        }
        return out;
      }
      case "createEntry": {
        const keys = Object.keys(obj);
        if (!Object.hasOwn(obj, "list")) fail("createEntry requires a list.");
        if (typeof obj.list !== "string" || !isCustomList(obj.list)) {
          fail("createEntry list must be a custom list (list:<id>).");
        }
        chargeChars(ctx, obj.list.length);
        out.list = obj.list;
        if (!Object.hasOwn(obj, "title")) fail("createEntry requires a title.");
        out.title = parseNonEmptyTextTerm(ctx, obj.title, "Entry title");
        for (const key of keys) {
          if (key === "list" || key === "title") continue;
          if (!FIELD_NAME_RE.test(key) || FORBIDDEN_KEYS.has(key) || GOVERNANCE_KEYS.has(key)) {
            fail("createEntry contains a disallowed field.");
          }
          out[key] = parseTerm(ctx, obj[key], 0, "Entry field");
        }
        return out;
      }
      case "updateRecord": {
        checkAllowedKeys(obj, UPDATE_RECORD_KEYS, "updateRecord details");
        if (!Object.hasOwn(obj, "key")) fail("updateRecord requires a record key.");
        if (!Object.hasOwn(obj, "rev")) fail("updateRecord requires a record revision.");
        const hasState = Object.hasOwn(obj, "state");
        const hasTitle = Object.hasOwn(obj, "title");
        if (!hasState && !hasTitle) {
          fail("updateRecord must change state, title, or both.");
        }
        out.key = parseNonEmptyTextTerm(ctx, obj.key, "Record key");
        out.rev = parseRevTerm(ctx, obj.rev);
        if (hasState) {
          const stateTerm = parseNonEmptyTextTerm(ctx, obj.state, "Record state");
          out.state =
            typeof stateTerm === "string" ? assertLabelText(stateTerm, "Record state") : stateTerm;
        }
        if (hasTitle) {
          out.title = parseNonEmptyTextTerm(ctx, obj.title, "Record title");
        }
        return out;
      }
      case "linkRecords": {
        checkAllowedKeys(obj, LINK_RECORDS_KEYS, "linkRecords details");
        if (!Object.hasOwn(obj, "key") || !Object.hasOwn(obj, "other")) {
          fail("linkRecords requires both key and other.");
        }
        out.key = parseNonEmptyTextTerm(ctx, obj.key, "Record key");
        out.other = parseNonEmptyTextTerm(ctx, obj.other, "Linked record key");
        return out;
      }
      case "requestApproval": {
        checkAllowedKeys(obj, REQUEST_APPROVAL_KEYS, "requestApproval details");
        if (!Object.hasOwn(obj, "question")) fail("requestApproval requires a question.");
        out.question = parseNonEmptyTextTerm(ctx, obj.question, "Approval question");
        return out;
      }
      case "sendMessage": {
        checkAllowedKeys(obj, SEND_MESSAGE_KEYS, "sendMessage details");
        if (!Object.hasOwn(obj, "text")) fail("sendMessage requires text.");
        out.text = parseNonEmptyTextTerm(ctx, obj.text, "Message text");
        return out;
      }
    }
  } finally {
    leaveObject(ctx, rawWith as object);
  }
}

function isAction(value: unknown): value is Action {
  return (
    value === "createTask" ||
    value === "updateRecord" ||
    value === "createEntry" ||
    value === "linkRecords" ||
    value === "requestApproval" ||
    value === "sendMessage"
  );
}

function parseStep(ctx: Context, input: unknown, stepDepth: number, forEachDepth: number): Step {
  if (stepDepth > MAX_STEP_DEPTH) fail("Steps are nested too deeply.");
  ctx.steps += 1;
  if (ctx.steps > MAX_STEPS) fail(`Process cannot have more than ${MAX_STEPS} steps.`);

  const obj = asPlainObject(ctx, input, "step", 3);
  try {
    if (Object.hasOwn(obj, "action")) {
      checkAllowedKeys(obj, STEP_ACTION_KEYS, "action step");
      if (!isAction(obj.action)) fail("Unsupported action.");
      if (!Object.hasOwn(obj, "with")) fail("Action step requires details in with.");
      const withArgs = parseActionWith(ctx, obj.action, obj.with);
      if (Object.hasOwn(obj, "saveAs")) {
        const saveAs = parseIdentifier(ctx, obj.saveAs, "saveAs name");
        return { action: obj.action, with: withArgs, saveAs };
      }
      return { action: obj.action, with: withArgs };
    }

    if (Object.hasOwn(obj, "remember")) {
      checkAllowedKeys(obj, STEP_REMEMBER_KEYS, "remember step");
      if (!Object.hasOwn(obj, "value")) fail("Remember step requires a value.");
      return {
        remember: parseIdentifier(ctx, obj.remember, "Remember name"),
        value: parseTerm(ctx, obj.value, 0, "Remember value"),
      };
    }

    if (Object.hasOwn(obj, "if")) {
      checkAllowedKeys(obj, STEP_IF_KEYS, "if step");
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
      checkAllowedKeys(obj, STEP_FOR_EACH_KEYS, "forEach step");
      if (forEachDepth + 1 > MAX_FOR_EACH_DEPTH) {
        fail("Repeat steps cannot be nested that deeply.");
      }
      if (!Object.hasOwn(obj, "as")) fail("forEach step requires an item name in as.");
      if (!Object.hasOwn(obj, "steps")) fail("forEach step requires steps.");
      const rawItems = asArray(ctx, obj.forEach, "forEach items", MAX_FOR_EACH_ITEMS);
      let items: Term[];
      try {
        if (rawItems.length === 0) fail("forEach requires at least one item.");
        items = rawItems.map((item) => parseTerm(ctx, item, 0, "forEach item"));
      } finally {
        leaveObject(ctx, rawItems);
      }
      const asName = parseIdentifier(ctx, obj.as, "forEach item name");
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
      checkAllowedKeys(obj, STEP_FOLLOW_KEYS, "follow step");
      const target = parseRoutineName(ctx, obj.follow, "Routine name");
      ctx.follows.push(target);
      return { follow: target };
    }

    if (Object.hasOwn(obj, "waitMinutes")) {
      checkAllowedKeys(obj, STEP_WAIT_MINUTES_KEYS, "waitMinutes step");
      const minutesTerm = parseTerm(ctx, obj.waitMinutes, 0, "Wait minutes");
      if (isPrimitiveValue(minutesTerm)) {
        if (parseMinutes(minutesTerm, "Wait minutes") > PROCESS_LIMITS.maxWaitMinutes)
          fail("Wait for at most 30 days.");
      }
      return { waitMinutes: minutesTerm };
    }

    if (Object.hasOwn(obj, "waitUntil")) {
      checkAllowedKeys(obj, STEP_WAIT_UNTIL_KEYS, "waitUntil step");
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
      checkAllowedKeys(obj, STEP_STOP_KEYS, "stop step");
      if (obj.stop !== true) fail("stop must be true.");
      return { stop: true };
    }

    fail("Step is missing a recognized step type.");
  } finally {
    leaveObject(ctx, input as object);
  }
}

function parseStepList(
  ctx: Context,
  input: unknown,
  stepDepth: number,
  forEachDepth: number,
  label: string,
  allowEmpty: boolean,
): readonly Step[] {
  const arr = asArray(ctx, input, label, MAX_STEPS);
  try {
    if (!allowEmpty && arr.length === 0) fail(`${label} cannot be empty.`);
    return arr.map((step) => parseStep(ctx, step, stepDepth, forEachDepth));
  } finally {
    leaveObject(ctx, arr);
  }
}

function parseStart(ctx: Context, input: unknown): Start {
  const obj = asPlainObject(ctx, input, "start", 5);
  try {
    if (obj.when === "created" || obj.when === "changed") {
      checkAllowedKeys(
        obj,
        obj.when === "created" ? START_CREATED_KEYS : START_CHANGED_KEYS,
        "start",
      );
      if (typeof obj.list !== "string" || !isAllowedSource(obj.list)) {
        fail("Start list must be work, projects, or a custom list (list:<id>).");
      }
      chargeChars(ctx, obj.list.length);
      const hasField = Object.hasOwn(obj, "field");
      const hasBecomes = Object.hasOwn(obj, "becomes");
      const hasFrom = Object.hasOwn(obj, "from");
      if ((hasBecomes || hasFrom) && !hasField) {
        fail("Start field is required when checking becomes or from.");
      }
      const field = hasField ? parseFieldName(ctx, obj.field, "Start field") : undefined;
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
      checkAllowedKeys(obj, START_EVERY_KEYS, "start");
      return { when: "every", minutes: parseMinutes(obj.minutes, "Start interval") };
    }

    if (obj.when === "button") {
      checkAllowedKeys(obj, START_BUTTON_KEYS, "start");
      return { when: "button" };
    }

    fail("Start must specify when as created, changed, every, or button.");
  } finally {
    leaveObject(ctx, input as object);
  }
}

function parseRoutines(ctx: Context, input: unknown): Readonly<Record<string, readonly Step[]>> {
  const obj = asPlainObject(ctx, input, "routines", MAX_ROUTINES);
  try {
    const out: Record<string, readonly Step[]> = {};
    for (const key of Object.keys(obj)) {
      const name = parseRoutineName(ctx, key, "Routine name");
      out[name] = parseStepList(ctx, obj[key], 0, 0, "Routine steps", false);
    }
    return out;
  } finally {
    leaveObject(ctx, input as object);
  }
}

function parseTransitions(
  ctx: Context,
  input: unknown,
): readonly { readonly from: string; readonly to: string; readonly when?: Term }[] {
  const arr = asArray(ctx, input, "transitions", MAX_TRANSITIONS);
  try {
    return arr.map((item) => {
      const obj = asPlainObject(ctx, item, "transition", 3);
      try {
        checkAllowedKeys(obj, TRANSITION_KEYS, "transition");
        if (!Object.hasOwn(obj, "from") || !Object.hasOwn(obj, "to")) {
          fail("Transition requires both from and to states.");
        }
        const from = parseLabel(ctx, obj.from, "Transition from state");
        const to = parseLabel(ctx, obj.to, "Transition to state");
        if (Object.hasOwn(obj, "when")) {
          return { from, to, when: parseTerm(ctx, obj.when, 0, "Transition condition") };
        }
        return { from, to };
      } finally {
        leaveObject(ctx, item as object);
      }
    });
  } finally {
    leaveObject(ctx, arr);
  }
}

function parseFigures(ctx: Context, input: unknown): Readonly<Record<string, Term>> {
  const obj = asPlainObject(ctx, input, "figures", MAX_FIGURES);
  try {
    const out: Record<string, Term> = {};
    for (const key of Object.keys(obj)) {
      const name = parseLabel(ctx, key, "Figure name", true);
      out[name] = parseTerm(ctx, obj[key], 0, "Figure value");
    }
    return out;
  } finally {
    leaveObject(ctx, input as object);
  }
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
  const memo = new Map<
    string,
    { readonly steps: number; readonly height: number; readonly forEachDepth: number }
  >();

  const measureSteps = (
    list: readonly Step[],
  ): { readonly steps: number; readonly height: number; readonly forEachDepth: number } => {
    let total = 0;
    let maxHeight = 0;
    let maxForEach = 0;
    for (const step of list) {
      total += 1;
      if ("if" in step) {
        const thenStats = measureSteps(step.then);
        total += thenStats.steps;
        if (thenStats.height > maxHeight) maxHeight = thenStats.height;
        if (thenStats.forEachDepth > maxForEach) maxForEach = thenStats.forEachDepth;
        if (step.otherwise) {
          const otherwiseStats = measureSteps(step.otherwise);
          total += otherwiseStats.steps;
          if (otherwiseStats.height > maxHeight) maxHeight = otherwiseStats.height;
          if (otherwiseStats.forEachDepth > maxForEach) maxForEach = otherwiseStats.forEachDepth;
        }
      } else if ("forEach" in step) {
        const innerStats = measureSteps(step.steps);
        total += innerStats.steps;
        if (innerStats.height > maxHeight) maxHeight = innerStats.height;
        const nestedForEach = innerStats.forEachDepth + 1;
        if (nestedForEach > maxForEach) maxForEach = nestedForEach;
      } else if ("follow" in step) {
        const targetStats = visitRoutine(step.follow);
        total += targetStats.steps;
        const callHeight = targetStats.height + 1;
        if (callHeight > maxHeight) maxHeight = callHeight;
        if (targetStats.forEachDepth > maxForEach) maxForEach = targetStats.forEachDepth;
      }
      if (total > MAX_EXPANDED_STEPS) {
        fail("Process expands to too many steps.");
      }
      if (maxHeight > MAX_ROUTINE_DEPTH) {
        fail("Routines are nested too deeply.");
      }
      if (maxForEach > MAX_FOR_EACH_DEPTH) {
        fail("Repeat steps cannot be nested that deeply.");
      }
    }
    return { steps: total, height: maxHeight, forEachDepth: maxForEach };
  };

  const visitRoutine = (
    name: string,
  ): { readonly steps: number; readonly height: number; readonly forEachDepth: number } => {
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

  const obj = asPlainObject(ctx, input, "process", PROCESS_KEYS.size);
  let process: Process;
  try {
    checkAllowedKeys(obj, PROCESS_KEYS, "process");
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

    process = {
      name,
      start,
      ...(condition !== undefined ? { condition } : {}),
      steps,
      ...(routines !== undefined ? { routines } : {}),
      ...(transitions !== undefined ? { transitions } : {}),
      ...(figures !== undefined ? { figures } : {}),
    };
  } finally {
    leaveObject(ctx, input as object);
  }

  const byteSize = Buffer.byteLength(JSON.stringify(process), "utf8");
  if (byteSize > MAX_BYTES) {
    fail("Process exceeds the 32 KiB size limit.");
  }
  return process;
}

export const processGuide = [
  "Use these workflow details.",
  "",
  "Process fields:",
  "- name: title, 1-60 characters.",
  '- start: {when:"created", list, field?, becomes?} | {when:"changed", list, field?, from?, becomes?} | {when:"every", minutes} (1-525600) | {when:"button"}. Lists: "work", "projects", or "list:<id>".',
  "- condition (optional): check required before steps run.",
  "- steps: up to 64 steps including routines; 32 KiB.",
  "- routines (optional): named reusable step lists ({name:[...]}); cannot circle back to themselves.",
  "- transitions (optional): [{from, to, when?}] limiting this process's own status moves; never overrides team rules.",
  "- figures (optional): named output values ({label: value}).",
  "",
  "Values (used in condition, with, value, if, waitMinutes, waitUntil, figures):",
  "- Direct: text, number, true/false, or empty (null).",
  '- Record field: {field:"title"} or prior {field:"before.state"} (key, rev, list, state, title, owner, project, client, due, or shared non-sensitive fields).',
  '- Saved value: {variable:"name"} (from remember, saveAs, or as).',
  "- Calculation: {calculation, values:[...]} (1 value: not; 2 values: subtract, divide, equal, notEqual, less, greater, atLeast, atMost, contains, daysBetween; 2+: add, multiply, join; 1+: all, any).",
  "",
  "Steps:",
  "- {action, with:{...}, saveAs?}:",
  "  - createTask: shared task with title, optional notes",
  '  - createEntry: suggest on a shared list ("list:<id>"), title and plain fields',
  "  - updateRecord: key, rev, plus state and/or title",
  "  - linkRecords: key, other",
  "  - requestApproval: question (human review of the run; never grants extra authority)",
  "  - sendMessage: text (private DM to the initiator only)",
  '- {remember:"name", value} | {if, then:[...], otherwise?:[...]} | {forEach:[...], as:"name", steps:[...]}',
  '- {follow:"routineName"} | {waitMinutes} | {waitUntil, timeoutMinutes} (up to 30 days for a delay or 7 days for a condition) | {stop:true}',
  "",
  "Private and sensitive records are excluded. Workflow writes don’t trigger other workflows. Permissions and notifications stay fixed.",
  "",
  "Example:",
  '{"name":"Kick off onboarding","start":{"when":"changed","list":"work","field":"state","becomes":"doing"},"steps":[{"action":"createTask","with":{"title":{"calculation":"join","values":["Onboard ",{"field":"title"}]}},"saveAs":"task"},{"action":"sendMessage","with":{"text":"Onboarding task created."}}],"figures":{"FollowUp":{"variable":"task"}}}',
].join("\n");
