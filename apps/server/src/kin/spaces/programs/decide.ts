import { evaluate, evaluateBoolean, assertValidValue, isPlainObject } from "./values.ts";
import { PROCESS_LIMITS } from "./model.ts";
import type { Action, PendingAction, Process, Step, Term, Value, Values } from "./model.ts";

import { MINUTE_MS } from "../../durations.ts";

const VALID_ACTIONS: ReadonlySet<string> = new Set<Action>([
  "createTask",
  "updateRecord",
  "createEntry",
  "linkRecords",
  "requestApproval",
  "sendMessage",
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export interface PathSegment {
  readonly at: number;
  readonly branch: "then" | "otherwise" | "forEach";
}

export interface BlockPath {
  readonly root: "steps" | "routine";
  readonly routine?: string;
  readonly segments: readonly PathSegment[];
}

export type ExecutionFrame =
  | {
      readonly kind: "block";
      readonly path: BlockPath;
      readonly next: number;
    }
  | {
      readonly kind: "routine";
      readonly path: BlockPath;
      readonly next: number;
    }
  | {
      readonly kind: "forEach";
      readonly path: BlockPath;
      readonly next: number;
      readonly as: string;
      readonly items: readonly Value[];
      readonly itemIndex: number;
    };

export type WaitState =
  | {
      readonly kind: "untilTime";
      readonly at: number;
    }
  | {
      readonly kind: "untilCondition";
      readonly deadline: number;
      readonly nextPollAt: number;
    };

export interface ExecutionBudget {
  readonly steps: number;
  readonly actions: number;
  readonly waits: number;
  readonly loopIterations: number;
  readonly routineCalls: number;
}

export interface Checkpoint {
  readonly variables: Values;
  readonly frames: readonly ExecutionFrame[];
  readonly budget: ExecutionBudget;
  readonly waiting: WaitState | null;
}

export type Decision =
  | { readonly kind: "expired" }
  | { readonly kind: "skipped" }
  | { readonly kind: "done"; readonly variables: Values }
  | { readonly kind: "wait"; readonly at: number; readonly checkpoint: Checkpoint }
  | { readonly kind: "action"; readonly effect: PendingAction; readonly checkpoint: Checkpoint };

interface MutableBudget {
  steps: number;
  actions: number;
  waits: number;
  loopIterations: number;
  routineCalls: number;
}

const ROOT_PATH: BlockPath = { root: "steps", segments: [] };

function assertValidName(name: unknown, label: string): string {
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name.length > PROCESS_LIMITS.maxNameLength ||
    FORBIDDEN_KEYS.has(name)
  ) {
    throw new Error(`${label} is invalid`);
  }
  return name;
}

function setOwnProperty(target: Record<string, Value>, key: string, value: Value): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function setVariable(variables: Values, key: string, value: Value): Values {
  assertValidName(key, "Variable name");
  const normalized = assertValidValue(value);
  const next: Record<string, Value> = {};
  let count = 0;
  let existed = false;
  for (const existingKey of Object.keys(variables)) {
    if (FORBIDDEN_KEYS.has(existingKey)) {
      throw new Error("Variable name is invalid");
    }
    if (existingKey === key) {
      existed = true;
    }
    setOwnProperty(next, existingKey, variables[existingKey]!);
    count += 1;
  }
  if (!existed && count + 1 > PROCESS_LIMITS.maxVariables) {
    throw new Error("Variable limit exceeded");
  }
  setOwnProperty(next, key, normalized);
  return next;
}

function cloneAndValidateVariables(raw: unknown): Values {
  if (!isPlainObject(raw)) {
    throw new Error("Invalid execution checkpoint: variables must be an object");
  }
  const keys = Object.keys(raw);
  if (keys.length > PROCESS_LIMITS.maxVariables) {
    throw new Error("Variable limit exceeded");
  }
  const next: Record<string, Value> = {};
  for (const key of keys) {
    assertValidName(key, "Variable name");
    setOwnProperty(next, key, assertValidValue(raw[key]));
  }
  return next;
}

function evaluateActionWith(
  rawWith: Readonly<Record<string, Term>>,
  fields: Values,
  variables: Values,
): Values {
  const keys = Object.keys(rawWith);
  if (keys.length > PROCESS_LIMITS.maxVariables) {
    throw new Error("Action argument limit exceeded");
  }
  const out: Record<string, Value> = {};
  for (const key of keys) {
    assertValidName(key, "Action argument name");
    setOwnProperty(out, key, evaluate(rawWith[key]!, fields, variables));
  }
  return out;
}

function enforceTransitions(
  process: Process,
  fields: Values,
  variables: Values,
  actionValues: Values,
): void {
  if (process.transitions === undefined) {
    return;
  }
  if (!Object.hasOwn(actionValues, "state")) {
    return;
  }
  const targetState = actionValues.state;
  if (typeof targetState !== "string" || targetState.length === 0) {
    throw new Error("State update requires a non-empty string state");
  }
  const currentState = Object.hasOwn(fields, "state") ? fields.state : null;
  if (typeof currentState !== "string" || currentState.length === 0) {
    throw new Error("State transition is not allowed");
  }

  for (const rule of process.transitions) {
    if (!isPlainObject(rule) || typeof rule.from !== "string" || typeof rule.to !== "string") {
      throw new Error("Invalid transition rule");
    }
    if (rule.from !== currentState || rule.to !== targetState) {
      continue;
    }
    if (rule.when === undefined) {
      return;
    }
    if (evaluateBoolean(rule.when, fields, variables, "Transition condition")) {
      return;
    }
  }

  throw new Error("State transition is not allowed");
}

function assertValidProcess(process: Process): void {
  if (!isPlainObject(process) || !Array.isArray(process.steps)) {
    throw new Error("Invalid process");
  }
  if (process.routines !== undefined && !isPlainObject(process.routines)) {
    throw new Error("Invalid process routines");
  }
  if (process.transitions !== undefined && !Array.isArray(process.transitions)) {
    throw new Error("Invalid process transitions");
  }
}

function extendPath(path: BlockPath, segment: PathSegment): BlockPath {
  return path.root === "routine" && path.routine !== undefined
    ? { root: "routine", routine: path.routine, segments: [...path.segments, segment] }
    : { root: "steps", segments: [...path.segments, segment] };
}

function resolveBlock(process: Process, path: BlockPath): readonly Step[] {
  let steps: readonly Step[];
  if (path.root === "steps") {
    steps = process.steps;
  } else {
    if (
      path.routine === undefined ||
      process.routines === undefined ||
      !Object.hasOwn(process.routines, path.routine)
    ) {
      throw new Error("Invalid execution checkpoint: routine not found");
    }
    const routineSteps = process.routines[path.routine];
    if (!Array.isArray(routineSteps)) {
      throw new Error("Invalid execution checkpoint: invalid routine");
    }
    steps = routineSteps;
  }

  for (const segment of path.segments) {
    if (!Number.isInteger(segment.at) || segment.at < 0 || segment.at >= steps.length) {
      throw new Error("Invalid execution checkpoint: step index out of range");
    }
    const step = steps[segment.at];
    if (!isPlainObject(step)) {
      throw new Error("Invalid execution checkpoint: invalid step");
    }
    if (segment.branch === "then") {
      if (!Object.hasOwn(step, "if") || !("if" in step) || !Array.isArray(step.then)) {
        throw new Error("Invalid execution checkpoint: expected conditional branch");
      }
      steps = step.then;
    } else if (segment.branch === "otherwise") {
      if (!Object.hasOwn(step, "if") || !("if" in step) || !Array.isArray(step.otherwise)) {
        throw new Error("Invalid execution checkpoint: expected otherwise branch");
      }
      steps = step.otherwise;
    } else if (segment.branch === "forEach") {
      if (!Object.hasOwn(step, "forEach") || !("forEach" in step) || !Array.isArray(step.steps)) {
        throw new Error("Invalid execution checkpoint: expected loop body");
      }
      steps = step.steps;
    } else {
      throw new Error("Invalid execution checkpoint: unknown branch");
    }
  }

  return steps;
}

function validateBlockPath(raw: unknown): BlockPath {
  if (!isPlainObject(raw) || !Array.isArray(raw.segments)) {
    throw new Error("Invalid execution checkpoint: invalid path");
  }
  if (raw.segments.length > PROCESS_LIMITS.maxStackDepth) {
    throw new Error("Execution depth limit exceeded");
  }
  const segments: PathSegment[] = [];
  for (const seg of raw.segments) {
    if (
      !isPlainObject(seg) ||
      typeof seg.at !== "number" ||
      !Number.isInteger(seg.at) ||
      seg.at < 0 ||
      (seg.branch !== "then" && seg.branch !== "otherwise" && seg.branch !== "forEach")
    ) {
      throw new Error("Invalid execution checkpoint: invalid path segment");
    }
    segments.push({ at: seg.at, branch: seg.branch });
  }
  if (raw.root === "steps") {
    return { root: "steps", segments };
  }
  if (raw.root === "routine" && typeof raw.routine === "string" && raw.routine.length > 0) {
    return { root: "routine", routine: raw.routine, segments };
  }
  throw new Error("Invalid execution checkpoint: invalid path root");
}

function validateNonNegativeInt(value: unknown, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid execution checkpoint: ${label}`);
  }
  if (value > max) {
    throw new Error(`${label} exceeded`);
  }
  return value;
}

function validateCheckpoint(checkpoint: Checkpoint, process: Process): Checkpoint {
  if (!isPlainObject(checkpoint)) {
    throw new Error("Invalid execution checkpoint");
  }
  const variables = cloneAndValidateVariables(checkpoint.variables);

  if (!Array.isArray(checkpoint.frames)) {
    throw new Error("Invalid execution checkpoint: frames must be an array");
  }
  if (checkpoint.frames.length > PROCESS_LIMITS.maxStackDepth) {
    throw new Error("Execution depth limit exceeded");
  }

  const frames: ExecutionFrame[] = [];
  let routineDepth = 0;
  for (const rawFrame of checkpoint.frames) {
    if (!isPlainObject(rawFrame)) {
      throw new Error("Invalid execution checkpoint: invalid frame");
    }
    const path = validateBlockPath(rawFrame.path);
    const blockSteps = resolveBlock(process, path);
    if (
      typeof rawFrame.next !== "number" ||
      !Number.isInteger(rawFrame.next) ||
      rawFrame.next < 0 ||
      rawFrame.next > blockSteps.length
    ) {
      throw new Error("Invalid execution checkpoint: invalid step position");
    }
    if (rawFrame.kind === "block") {
      frames.push({ kind: "block", path, next: rawFrame.next });
    } else if (rawFrame.kind === "routine") {
      routineDepth += 1;
      if (routineDepth > PROCESS_LIMITS.maxRoutineDepth) {
        throw new Error("Routine call depth limit exceeded");
      }
      frames.push({ kind: "routine", path, next: rawFrame.next });
    } else if (rawFrame.kind === "forEach") {
      const as = assertValidName(rawFrame.as, "Loop variable name");
      if (!Array.isArray(rawFrame.items) || rawFrame.items.length > PROCESS_LIMITS.maxLoopItems) {
        throw new Error("Invalid execution checkpoint: invalid loop items");
      }
      const items = rawFrame.items.map((item) => assertValidValue(item));
      if (
        typeof rawFrame.itemIndex !== "number" ||
        !Number.isInteger(rawFrame.itemIndex) ||
        rawFrame.itemIndex < 0 ||
        rawFrame.itemIndex >= items.length
      ) {
        throw new Error("Invalid execution checkpoint: invalid loop index");
      }
      frames.push({
        kind: "forEach",
        path,
        next: rawFrame.next,
        as,
        items,
        itemIndex: rawFrame.itemIndex,
      });
    } else {
      throw new Error("Invalid execution checkpoint: unknown frame kind");
    }
  }

  if (!isPlainObject(checkpoint.budget)) {
    throw new Error("Invalid execution checkpoint: missing budget");
  }
  const budget: ExecutionBudget = {
    steps: validateNonNegativeInt(checkpoint.budget.steps, PROCESS_LIMITS.maxSteps, "Step limit"),
    actions: validateNonNegativeInt(
      checkpoint.budget.actions,
      PROCESS_LIMITS.maxActions,
      "Action limit",
    ),
    waits: validateNonNegativeInt(checkpoint.budget.waits, PROCESS_LIMITS.maxWaits, "Wait limit"),
    loopIterations: validateNonNegativeInt(
      checkpoint.budget.loopIterations,
      PROCESS_LIMITS.maxLoopIterations,
      "Loop iteration limit",
    ),
    routineCalls: validateNonNegativeInt(
      checkpoint.budget.routineCalls,
      PROCESS_LIMITS.maxRoutineCalls,
      "Routine call limit",
    ),
  };

  let waiting: WaitState | null = null;
  if (checkpoint.waiting !== null) {
    if (!isPlainObject(checkpoint.waiting)) {
      throw new Error("Invalid execution checkpoint: invalid wait state");
    }
    if (checkpoint.waiting.kind === "untilTime") {
      if (typeof checkpoint.waiting.at !== "number" || !Number.isFinite(checkpoint.waiting.at)) {
        throw new Error("Invalid execution checkpoint: invalid wait timestamp");
      }
      waiting = { kind: "untilTime", at: checkpoint.waiting.at };
    } else if (checkpoint.waiting.kind === "untilCondition") {
      if (
        typeof checkpoint.waiting.deadline !== "number" ||
        !Number.isFinite(checkpoint.waiting.deadline) ||
        typeof checkpoint.waiting.nextPollAt !== "number" ||
        !Number.isFinite(checkpoint.waiting.nextPollAt)
      ) {
        throw new Error("Invalid execution checkpoint: invalid wait deadline");
      }
      waiting = {
        kind: "untilCondition",
        deadline: checkpoint.waiting.deadline,
        nextPollAt: checkpoint.waiting.nextPollAt,
      };
    } else {
      throw new Error("Invalid execution checkpoint: unknown wait kind");
    }
  }

  return { variables, frames, budget, waiting };
}

type StepKind =
  | "action"
  | "remember"
  | "if"
  | "forEach"
  | "follow"
  | "waitMinutes"
  | "waitUntil"
  | "stop";

function classifyStep(step: unknown): StepKind {
  if (!isPlainObject(step)) {
    throw new Error("Invalid process step");
  }
  const matches: StepKind[] = [];
  if (Object.hasOwn(step, "action")) matches.push("action");
  if (Object.hasOwn(step, "remember")) matches.push("remember");
  if (Object.hasOwn(step, "if")) matches.push("if");
  if (Object.hasOwn(step, "forEach")) matches.push("forEach");
  if (Object.hasOwn(step, "follow")) matches.push("follow");
  if (Object.hasOwn(step, "waitMinutes")) matches.push("waitMinutes");
  if (Object.hasOwn(step, "waitUntil")) matches.push("waitUntil");
  if (Object.hasOwn(step, "stop")) matches.push("stop");
  if (matches.length !== 1) {
    throw new Error("Invalid process step");
  }
  return matches[0]!;
}

function advanceFrame(frame: ExecutionFrame): ExecutionFrame {
  return { ...frame, next: frame.next + 1 };
}

function pushFrame(frames: ExecutionFrame[], frame: ExecutionFrame): void {
  if (frames.length + 1 > PROCESS_LIMITS.maxStackDepth) {
    throw new Error("Execution depth limit exceeded");
  }
  frames.push(frame);
}

function consumeStep(budget: MutableBudget): void {
  if (budget.steps + 1 > PROCESS_LIMITS.maxSteps) {
    throw new Error("Step limit exceeded");
  }
  budget.steps += 1;
}

function consumeAction(budget: MutableBudget): void {
  if (budget.actions + 1 > PROCESS_LIMITS.maxActions) {
    throw new Error("Action limit exceeded");
  }
  budget.actions += 1;
}

function consumeWait(budget: MutableBudget): void {
  if (budget.waits + 1 > PROCESS_LIMITS.maxWaits) {
    throw new Error("Wait limit exceeded");
  }
  budget.waits += 1;
}

function consumeLoopIteration(budget: MutableBudget): void {
  if (budget.loopIterations + 1 > PROCESS_LIMITS.maxLoopIterations) {
    throw new Error("Loop iteration limit exceeded");
  }
  budget.loopIterations += 1;
}

function consumeRoutineCall(budget: MutableBudget, frames: readonly ExecutionFrame[]): void {
  if (budget.routineCalls + 1 > PROCESS_LIMITS.maxRoutineCalls) {
    throw new Error("Routine call limit exceeded");
  }
  let routineDepth = 0;
  for (const frame of frames) {
    if (frame.kind === "routine") {
      routineDepth += 1;
    }
  }
  if (routineDepth + 1 > PROCESS_LIMITS.maxRoutineDepth) {
    throw new Error("Routine call depth limit exceeded");
  }
  budget.routineCalls += 1;
}

function snapshotCheckpoint(
  variables: Values,
  frames: readonly ExecutionFrame[],
  budget: MutableBudget,
  waiting: WaitState | null,
): Checkpoint {
  return {
    variables,
    frames: [...frames],
    budget: { ...budget },
    waiting,
  };
}

export function decide(
  process: Process,
  fields: Values,
  now: number,
  checkpoint?: Checkpoint,
): Decision {
  assertValidProcess(process);
  if (!isPlainObject(fields)) {
    throw new Error("Fields must be an object");
  }
  if (typeof now !== "number" || !Number.isFinite(now)) {
    throw new Error("Current time must be a finite number");
  }

  let variables: Values;
  let frames: ExecutionFrame[];
  let budget: MutableBudget;
  let waiting: WaitState | null;

  if (checkpoint === undefined) {
    variables = {};
    if (process.condition !== undefined) {
      if (!evaluateBoolean(process.condition, fields, variables, "Process condition")) {
        return { kind: "skipped" };
      }
    }
    frames = [{ kind: "block", path: ROOT_PATH, next: 0 }];
    budget = { steps: 0, actions: 0, waits: 0, loopIterations: 0, routineCalls: 0 };
    waiting = null;
  } else {
    const validated = validateCheckpoint(checkpoint, process);
    variables = validated.variables;
    frames = [...validated.frames];
    budget = { ...validated.budget };
    waiting = validated.waiting;
  }

  if (waiting !== null) {
    if (waiting.kind === "untilTime") {
      if (now < waiting.at) {
        consumeWait(budget);
        return {
          kind: "wait",
          at: waiting.at,
          checkpoint: snapshotCheckpoint(variables, frames, budget, waiting),
        };
      }
      waiting = null;
    } else {
      const currentFrame = frames[frames.length - 1];
      if (currentFrame === undefined) {
        throw new Error("Invalid execution checkpoint: missing wait frame");
      }
      const blockSteps = resolveBlock(process, currentFrame.path);
      const step = blockSteps[currentFrame.next];
      if (step === undefined || classifyStep(step) !== "waitUntil") {
        throw new Error("Invalid execution checkpoint: expected waitUntil step");
      }
      if (now > waiting.deadline) {
        return { kind: "expired" };
      }
      const waitStep = step as Extract<Step, { readonly waitUntil: Term }>;
      const ready = evaluateBoolean(waitStep.waitUntil, fields, variables, "Wait condition");
      if (ready) {
        waiting = null;
        frames[frames.length - 1] = advanceFrame(currentFrame);
      } else {
        if (now >= waiting.deadline) {
          return { kind: "expired" };
        }
        consumeWait(budget);
        const nextPollAt =
          now < waiting.nextPollAt
            ? Math.min(waiting.nextPollAt, waiting.deadline)
            : Math.min(now + MINUTE_MS, waiting.deadline);
        const nextWaiting: WaitState = {
          kind: "untilCondition",
          deadline: waiting.deadline,
          nextPollAt,
        };
        return {
          kind: "wait",
          at: nextPollAt,
          checkpoint: snapshotCheckpoint(variables, frames, budget, nextWaiting),
        };
      }
    }
  }

  while (frames.length > 0) {
    const frame = frames[frames.length - 1]!;
    const blockSteps = resolveBlock(process, frame.path);

    if (frame.next >= blockSteps.length) {
      if (frame.kind === "forEach") {
        const nextItemIndex = frame.itemIndex + 1;
        if (nextItemIndex < frame.items.length) {
          consumeLoopIteration(budget);
          const item = frame.items[nextItemIndex]!;
          variables = setVariable(variables, frame.as, item);
          frames[frames.length - 1] = {
            ...frame,
            itemIndex: nextItemIndex,
            next: 0,
          };
          continue;
        }
      }
      frames.pop();
      continue;
    }

    const step = blockSteps[frame.next]!;
    consumeStep(budget);

    const kind = classifyStep(step);
    switch (kind) {
      case "stop": {
        const stopStep = step as { readonly stop: unknown };
        if (stopStep.stop !== true) {
          throw new Error("Invalid stop step");
        }
        return { kind: "done", variables };
      }

      case "remember": {
        const rememberStep = step as Extract<Step, { readonly remember: string }>;
        if (!Object.hasOwn(rememberStep, "value")) {
          throw new Error("Invalid remember step");
        }
        const name = assertValidName(rememberStep.remember, "Variable name");
        const val = evaluate(rememberStep.value, fields, variables);
        variables = setVariable(variables, name, val);
        frames[frames.length - 1] = advanceFrame(frame);
        break;
      }

      case "if": {
        const ifStep = step as Extract<Step, { readonly if: Term }>;
        if (
          !Array.isArray(ifStep.then) ||
          (ifStep.otherwise !== undefined && !Array.isArray(ifStep.otherwise))
        ) {
          throw new Error("Invalid conditional step");
        }
        const cond = evaluateBoolean(ifStep.if, fields, variables, "Condition");
        const stepIndex = frame.next;
        frames[frames.length - 1] = advanceFrame(frame);
        const branch = cond ? "then" : ifStep.otherwise !== undefined ? "otherwise" : null;
        if (branch !== null) {
          const branchSteps = branch === "then" ? ifStep.then : ifStep.otherwise!;
          if (branchSteps.length > 0) {
            pushFrame(frames, {
              kind: "block",
              path: extendPath(frame.path, { at: stepIndex, branch }),
              next: 0,
            });
          }
        }
        break;
      }

      case "forEach": {
        const loopStep = step as Extract<Step, { readonly forEach: readonly Term[] }>;
        if (!Array.isArray(loopStep.forEach) || !Array.isArray(loopStep.steps)) {
          throw new Error("Invalid loop step");
        }
        const as = assertValidName(loopStep.as, "Loop variable name");
        if (loopStep.forEach.length > PROCESS_LIMITS.maxLoopItems) {
          throw new Error("Loop item limit exceeded");
        }
        const items: Value[] = [];
        for (const itemTerm of loopStep.forEach) {
          items.push(evaluate(itemTerm, fields, variables));
        }
        const stepIndex = frame.next;
        frames[frames.length - 1] = advanceFrame(frame);
        if (items.length > 0) {
          consumeLoopIteration(budget);
          variables = setVariable(variables, as, items[0]!);
          pushFrame(frames, {
            kind: "forEach",
            path: extendPath(frame.path, { at: stepIndex, branch: "forEach" }),
            next: 0,
            as,
            items,
            itemIndex: 0,
          });
        }
        break;
      }

      case "follow": {
        const followStep = step as Extract<Step, { readonly follow: string }>;
        if (
          typeof followStep.follow !== "string" ||
          followStep.follow.length === 0 ||
          process.routines === undefined ||
          !Object.hasOwn(process.routines, followStep.follow) ||
          !Array.isArray(process.routines[followStep.follow])
        ) {
          throw new Error("Unknown routine");
        }
        consumeRoutineCall(budget, frames);
        frames[frames.length - 1] = advanceFrame(frame);
        const routineSteps = process.routines[followStep.follow]!;
        if (routineSteps.length > 0) {
          pushFrame(frames, {
            kind: "routine",
            path: { root: "routine", routine: followStep.follow, segments: [] },
            next: 0,
          });
        }
        break;
      }

      case "waitMinutes": {
        const waitStep = step as Extract<Step, { readonly waitMinutes: Term }>;
        const minutes = evaluate(waitStep.waitMinutes, fields, variables);
        if (typeof minutes !== "number" || !Number.isFinite(minutes) || minutes < 0) {
          throw new Error("Wait duration must be a non-negative finite number");
        }
        if (minutes > PROCESS_LIMITS.maxWaitMinutes) {
          throw new Error("Wait duration limit exceeded");
        }
        frames[frames.length - 1] = advanceFrame(frame);
        if (minutes > 0) {
          consumeWait(budget);
          const at = Math.round(now + minutes * MINUTE_MS);
          if (!Number.isSafeInteger(at)) {
            throw new Error("Wait timestamp is out of range");
          }
          return {
            kind: "wait",
            at,
            checkpoint: snapshotCheckpoint(variables, frames, budget, { kind: "untilTime", at }),
          };
        }
        break;
      }

      case "waitUntil": {
        const waitStep = step as Extract<Step, { readonly waitUntil: Term }>;
        if (
          typeof waitStep.timeoutMinutes !== "number" ||
          !Number.isFinite(waitStep.timeoutMinutes) ||
          waitStep.timeoutMinutes <= 0
        ) {
          throw new Error("Wait timeout must be a positive finite number");
        }
        if (waitStep.timeoutMinutes > PROCESS_LIMITS.maxWaitUntilTimeoutMinutes) {
          throw new Error("Wait timeout limit exceeded");
        }
        const deadline = Math.round(now + waitStep.timeoutMinutes * MINUTE_MS);
        if (!Number.isSafeInteger(deadline)) {
          throw new Error("Wait deadline is out of range");
        }
        const ready = evaluateBoolean(waitStep.waitUntil, fields, variables, "Wait condition");
        if (ready) {
          frames[frames.length - 1] = advanceFrame(frame);
        } else {
          consumeWait(budget);
          const nextPollAt = Math.min(now + MINUTE_MS, deadline);
          return {
            kind: "wait",
            at: nextPollAt,
            checkpoint: snapshotCheckpoint(variables, frames, budget, {
              kind: "untilCondition",
              deadline,
              nextPollAt,
            }),
          };
        }
        break;
      }

      case "action": {
        const actionStep = step as Extract<Step, { readonly action: Action }>;
        if (typeof actionStep.action !== "string" || !VALID_ACTIONS.has(actionStep.action)) {
          throw new Error("Unsupported action");
        }
        if (!isPlainObject(actionStep.with)) {
          throw new Error("Action arguments must be an object");
        }
        if (actionStep.saveAs !== undefined) {
          assertValidName(actionStep.saveAs, "Variable name");
        }
        consumeAction(budget);
        const evaluatedValues = evaluateActionWith(actionStep.with, fields, variables);
        if (actionStep.action === "updateRecord") {
          enforceTransitions(process, fields, variables, evaluatedValues);
        }
        frames[frames.length - 1] = advanceFrame(frame);
        const effect: PendingAction =
          actionStep.saveAs !== undefined
            ? { action: actionStep.action, values: evaluatedValues, saveAs: actionStep.saveAs }
            : { action: actionStep.action, values: evaluatedValues };
        return {
          kind: "action",
          effect,
          checkpoint: snapshotCheckpoint(variables, frames, budget, null),
        };
      }
    }
  }

  return { kind: "done", variables };
}
