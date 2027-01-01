import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineActResult,
  AvalonEngineCard,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineListBlock,
} from "@t3tools/contracts/avalonEngine";

import type { M } from "gt-i18n";

import type { AtomCommandResult } from "../../state/runtime.ts";
import { avalonListSend } from "../avalonLists.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";

export type AvalonEngineAnswer =
  | AvalonEngineActResult
  /** No answer came, so it may or may not have been saved. Running the same tap again is safe. */
  | { readonly _tag: "unsent"; readonly say: string; readonly retry: boolean };

/** What takes a record away or ends it for good, which a menu keeps apart, last and in red. */
export const avalonActEnds = (
  act: Pick<AvalonEngineDoable, "id" | "to" | "confirm">,
  lastStage: string | undefined,
): boolean => act.id === "reverse" || (act.confirm && act.to !== undefined && act.to === lastStage);

/** What a step does to its record. Each app draws one icon for each. */
export type AvalonActDoes =
  | "add"
  | "edit"
  | "remove"
  /** To the first stage that finishes a record. */
  | "finish"
  /** To another finished stage, or out for good. */
  | "drop"
  /** To a finished stage after those two, such as recorded by mistake. */
  | "void"
  /** To the first of several stages between the first and the finished ones: work begins. */
  | "begin"
  /** To the last of them: what's left is for it to be finished. */
  | "wait"
  /** To any other stage. */
  | "on"
  /** To the first stage, or to one it left by finishing. */
  | "back"
  /** Stays where it is and asks for one thing: an amount, a day, a link or words. */
  | "amount"
  | "day"
  | "move"
  | "rename"
  /** Stays where it is: asks for something else, empties something, or changes something by itself. */
  | "ask"
  | "takeOut"
  | "change";

type Stages = AvalonEngineCard["kinds"][number]["stages"];

/** The steps of a kind. A list may hold another Space's records, whose steps only its column says. */
export function avalonStagesOf(
  space: Pick<AvalonEngineCard, "kinds">,
  kind: string,
  list?: Pick<AvalonEngineListBlock, "columns">,
): Stages {
  const column = list?.columns.find((one) => one.name === "stage")?.type;
  return (
    space.kinds.find((one) => one.kind === kind)?.stages ??
    (column?._tag === "choice" ? column.of : [])
  );
}

const ASKS_FOR: Partial<Record<AvalonEngineFormField["type"]["_tag"], AvalonActDoes>> = {
  money: "amount",
  date: "day",
  link: "move",
  text: "rename",
};

/** Read from the Space's definition, never from its words, which whoever made the Space chose. */
export function avalonActDoes(
  act: Pick<AvalonEngineDoable, "id" | "to" | "confirm" | "asks" | "makes" | "adds" | "empties">,
  stages: Stages,
  stage: string | null | undefined,
): AvalonActDoes {
  if (act.id === "add" || act.id === "edit") return act.id;
  if (act.id === "reverse") return "remove";
  // A move with no stage of its own puts the record back where it was before.
  if (act.to === undefined) return "back";
  if (act.to === stage) {
    if (act.makes !== undefined || act.adds !== undefined) return "add";
    const [only, ...others] = act.asks.filter((one) => one.need);
    if (only !== undefined && others.length === 0) return ASKS_FOR[only.type._tag] ?? "ask";
    if (act.asks.length > 0) return "ask";
    return act.empties === true ? "takeOut" : "change";
  }
  const { to } = act;
  const finished = stages.filter((one) => one.done === true).map(({ id }) => id);
  if (finished.indexOf(to) > 1) return "void";
  if (avalonActEnds(act, stages.at(-1)?.id)) return "drop";
  if (finished.includes(to)) return to === finished[0] ? "finish" : "drop";
  if (to === stages[0]?.id || finished.some((id) => id === stage)) return "back";
  // By where it leads, so a step keeps its icon wherever its record stands now.
  const between = stages.slice(1).filter((one) => one.done !== true);
  const place = (id: string | null | undefined) => stages.findIndex((one) => one.id === id);
  if (between.length < 2 || finished.length === 0) return place(to) < place(stage) ? "back" : "on";
  return to === between[0]?.id ? "begin" : to === between.at(-1)?.id ? "wait" : "on";
}

type Adding = Pick<AvalonEngineDoable, "adds" | "label" | "to">;
/** What a step that adds one for each of a list would add now: "95 fees". Null for any other. */
const avalonActAdds = ({ adds }: Adding, m: M): string | null =>
  adds?.count === undefined ? null : adds.count === 0 ? m(COPY.nothingToAdd) : adds.what;
/** A step's button, with what it would add: "Make fees · 95 fees". */
export const avalonActLabel = (act: Adding, m: M): string =>
  [act.label, avalonActAdds(act, m)].filter((one) => one !== null).join(" · ");
/** The same as a sentence, for the question before it. */
export const avalonActSays = (
  { adds, removes }: Adding & Pick<AvalonEngineDoable, "removes">,
  m: M,
): string | null =>
  removes?.what !== undefined
    ? `${removes.what}.`
    : adds?.count === undefined
      ? null
      : m(adds.count === 0 ? COPY.addsNone : COPY.adds(adds.what));
/** What a step that can't be taken back would leave empty for good. */
export const avalonActEmpty = (
  { blanks }: Pick<AvalonEngineDoable, "blanks">,
  m: M,
): string | null =>
  blanks?.labels === undefined ? null : m(COPY.stillEmpty(blanks.labels.join(", ")));
/** Only the record's own page knows all the question before this step has to say. */
export const avalonActLooks = ({
  adds,
  blanks,
  removes,
}: Pick<AvalonEngineDoable, "adds" | "blanks" | "removes">) =>
  (adds !== undefined && adds.count === undefined) ||
  (removes !== undefined && removes.what === undefined) ||
  (blanks !== undefined && blanks.labels === undefined);
/** Taking it would leave everything as it is: it adds nothing and its record stays where it is. */
export const avalonActIdle = ({ adds, to }: Adding, stage: string | null | undefined): boolean =>
  adds?.count === 0 && to === (stage ?? undefined);

export interface AvalonEngineTap {
  readonly requestId: string;
  readonly commands: ReadonlyArray<AvalonEngineCommand>;
  /**
   * Sends it, or sends it again after `unsent`, always under the same `requestId`, so the host saves
   * it once. While one is on its way, or once it is saved, a second call gives the same answer.
   */
  readonly run: () => Promise<AvalonEngineAnswer>;
}

/** One tap: what it does and the id the host knows it by. Different commands are a new tap. */
export function makeAvalonEngineTap(input: {
  readonly commands: ReadonlyArray<AvalonEngineCommand>;
  /** New files the commands name. */
  readonly uploads?: ReadonlyArray<AvalonAttachment> | undefined;
  /** The save these take back, by its `seq`. */
  readonly undoes?: number | undefined;
  readonly newId: () => string;
  readonly online: () => boolean;
  readonly send: (ask: {
    readonly requestId: string;
    readonly commands: ReadonlyArray<AvalonEngineCommand>;
    readonly uploads?: ReadonlyArray<AvalonAttachment>;
    readonly undoes?: number;
  }) => Promise<AtomCommandResult<AvalonEngineActResult, unknown>>;
}): AvalonEngineTap {
  const { commands, undoes, uploads = [] } = input;
  const requestId = input.newId();
  let running: Promise<AvalonEngineAnswer> | null = null;
  const send = async (): Promise<AvalonEngineAnswer> => {
    const result = await avalonListSend({
      online: input.online,
      send: () =>
        input.send({
          requestId,
          commands,
          ...(uploads.length === 0 ? {} : { uploads }),
          ...(undoes === undefined ? {} : { undoes }),
        }),
    });
    if (result.ok) return result.value;
    return { _tag: "unsent", say: result.problem, retry: result.retry === true };
  };
  return {
    requestId,
    commands,
    run: () => {
      running ??= send().then(
        (answer) => {
          if (answer._tag !== "done") running = null;
          return answer;
        },
        (error: unknown) => {
          running = null;
          throw error;
        },
      );
      return running;
    },
  };
}

const MAX_HELD_TAPS = 64;

/**
 * Taps from one form or page. Pressing Save again on the same thing after no answer came is the
 * same tap, even if another row was tapped in between, so a lost answer can't be saved twice.
 */
export function makeAvalonEngineTaps(
  input: Omit<Parameters<typeof makeAvalonEngineTap>[0], "commands" | "uploads" | "undoes">,
) {
  const held = new Map<string, AvalonEngineTap>();
  return (
    commands: ReadonlyArray<AvalonEngineCommand>,
    uploads?: ReadonlyArray<AvalonAttachment>,
    undoes?: number,
  ): AvalonEngineTap => {
    const key = JSON.stringify(commands);
    const existing = held.get(key);
    if (existing !== undefined) return existing;
    if (held.size >= MAX_HELD_TAPS) {
      const oldest = held.keys().next().value;
      if (oldest !== undefined) held.delete(oldest);
    }
    const tap = makeAvalonEngineTap({ ...input, commands, uploads, undoes });
    const wrapped: AvalonEngineTap = {
      ...tap,
      run: async () => {
        const answer = await tap.run();
        // The host answered, so pressing again means to do it again.
        if (answer._tag !== "unsent" && held.get(key) === wrapped) held.delete(key);
        return answer;
      },
    };
    held.set(key, wrapped);
    return wrapped;
  };
}
