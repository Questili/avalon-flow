import {
  isCalendarDay,
  parseKinMoney,
  type KinAttachment,
  type KinEngineActResult,
  type KinEngineCell,
  type KinEngineColumn,
  type KinEngineCommand,
  type KinEngineDoable,
  type KinEngineFormField,
  type KinEngineRow,
} from "@t3tools/contracts";
import { mSource, type M } from "gt-i18n";

import { kinMoneyDraft } from "../kinLists.ts";
import type { KinEngineAnswer } from "./act.ts";
import { KIN_ENGINE_COPY as COPY } from "./copy.ts";
import { kinDraftUploads, kinFilePart } from "./files.ts";
import type { KinCellPart, KinLaneLook, KinListLook, KinRowLook } from "./lookTypes.ts";

/**
 * What a person has put in a field: typed text for text, numbers, amounts, days ("2026-12-22"),
 * times ("2026-12-22T11:00", or the day alone) and a choice's id; the picked people, records or files; or yes and no.
 * Several texts are typed as one, with commas between them.
 */
export type KinDraftValue = string | boolean | ReadonlyArray<KinCellPart>;
export type KinEngineDraft = Readonly<Record<string, KinDraftValue>>;
type SentFields = Extract<KinEngineCommand, { readonly do: "add" }>["with"];
type SentValue = SentFields[string];
interface Field extends Pick<KinEngineFormField, "name" | "type"> {
  readonly need?: boolean;
  readonly signed?: boolean | undefined;
  readonly start?: KinEngineCell | undefined;
}

export interface KinFormContext {
  /** What a bare "2400" is in: the record's currency, else the company's. */
  readonly currency?: string | undefined;
  /** The currency was chosen or stored, not guessed, so another one typed here is a mistake. */
  readonly sure?: boolean | undefined;
  readonly m?: M | undefined;
}

const currencyOf = (cell: KinEngineCell | undefined) =>
  cell !== null && typeof cell === "object" && cell._tag === "money"
    ? cell.amounts[0]?.currency
    : undefined;

/** The currency a record keeps its amounts in, to read a bare amount typed against it. */
export const kinRowCurrency = (row: KinEngineRow | undefined) =>
  Object.values(row?.cells ?? {})
    .map(currencyOf)
    .find((one) => one !== undefined);

const CURRENCY = "currency";
/** A new record that keeps its own currency asks for it, and its amounts are read in that. */
const pickedCurrency = (doable: KinEngineDoable, draft: KinEngineDraft) => {
  const asked = doable.asks.some((one) => one.name === CURRENCY && one.type._tag === "choice");
  const picked = draft[CURRENCY];
  return asked && typeof picked === "string" && picked !== "" ? picked : undefined;
};

/**
 * The people, links and choices picked so far, to ask who couldn't open what is being given to
 * them. Null while nobody is picked.
 */
export const kinFormGiven = (can: KinEngineDoable, draft: KinEngineDraft) => {
  const ids = (name: string) => {
    const held = draft[name];
    return typeof held === "object" ? held.flatMap((one) => (one.id === null ? [] : [one.id])) : [];
  };
  if (!can.asks.some((one) => one.type._tag === "person" && ids(one.name).length > 0)) return null;
  return Object.fromEntries(
    can.asks.flatMap(({ name, type }): Array<[string, string | ReadonlyArray<string>]> => {
      if (type._tag === "person" || type._tag === "link") return [[name, ids(name)]];
      if (type._tag === "yesno") return [[name, draft[name] === true ? "yes" : "no"]];
      const held = draft[name];
      return type._tag === "choice" && typeof held === "string" ? [[name, held]] : [];
    }),
  );
};

/** Several texts as one to type in. One that holds a comma puts semicolons between them all. */
export const kinTextsDraft = (texts: ReadonlyArray<string>) =>
  texts.some((one) => /[,;]/.test(one))
    ? texts.map((one) => `${one};`).join(" ")
    : texts.join(", ");
export const kinTextsTyped = (draft: string) => [
  ...new Set(
    draft
      .split(draft.includes(";") ? ";" : /[,\n]/)
      .map((one) => one.trim())
      .filter((one) => one !== ""),
  ),
];

/** A stored value as the field shows it before anyone types. */
export function kinDraftValue(cell: KinEngineCell | undefined): KinDraftValue {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "boolean") return cell;
  if (typeof cell !== "object") return String(cell);
  switch (cell._tag) {
    case "money": {
      const [only] = cell.amounts;
      return only === undefined ? "" : kinMoneyDraft(only, only.currency);
    }
    case "texts":
      return kinTextsDraft(cell.texts);
    case "people":
      return cell.who.map((one) => ({ id: one.id, text: one.name }));
    case "links":
      return cell.to.map((one) => ({ id: one.id, text: one.title }));
    case "files":
      return cell.files.map(kinFilePart);
  }
}

/** The form as it opens: what the host suggests, and for a change, what the record holds. */
export const kinFormStart = (doable: KinEngineDoable, row?: KinEngineRow): KinEngineDraft =>
  Object.fromEntries(
    doable.asks.map((field) => [
      field.name,
      kinDraftValue(doable.id === "edit" ? (row?.cells[field.name] ?? field.start) : field.start),
    ]),
  );

/** "No" is an answer; a yes or no nobody chose is "". */
const blank = (value: KinDraftValue | undefined) => {
  if (value === undefined) return true;
  if (typeof value === "boolean") return false;
  return typeof value === "string" ? value.trim() === "" : value.length === 0;
};

/** The first amount somebody filled in, which a company without a currency has to ask about. */
export const kinFormAmount = (doable: KinEngineDoable, draft: KinEngineDraft): string | null =>
  doable.asks.find((field) => field.type._tag === "money" && !blank(draft[field.name]))?.name ??
  null;

const pickedOn = (draft: KinEngineDraft, link: string) => {
  const held = draft[link];
  return typeof held === "object" ? (held[0]?.id ?? null) : null;
};
/** The records picked on a new one's form that others of its fields start from, by the link's name. */
export const kinFormTells = (
  doable: KinEngineDoable,
  draft: KinEngineDraft,
): ReadonlyMap<string, string | null> => {
  const start = kinFormStart(doable);
  return new Map(
    doable.asks.flatMap(({ from }) => {
      if (doable.id !== "add" || from === undefined) return [];
      const id = pickedOn(draft, from);
      return id === pickedOn(start, from) ? [] : [[from, id] as const];
    }),
  );
};
/** What those fields start as now. `forms` is this form as it opens on each record picked. */
export const kinFormTold = (
  doable: KinEngineDoable,
  forms: ReadonlyMap<string, KinEngineDoable | undefined>,
): KinEngineDraft =>
  Object.fromEntries(
    doable.asks.flatMap(({ name, from }) =>
      from === undefined || !forms.has(from)
        ? []
        : [
            [
              name,
              kinDraftValue(forms.get(from)?.asks.find((field) => field.name === name)?.start),
            ],
          ],
    ),
  );

/** What a step's form starts as once the record says: `form` is the same step as that record begins it. */
export const kinFormBegun = (form: KinEngineDoable | undefined): KinEngineDraft =>
  Object.fromEntries(
    (form?.asks ?? []).flatMap(({ name, start }) =>
      start === undefined ? [] : [[name, kinDraftValue(start)]],
    ),
  );
/** The word on a form's button: its title already says what is being done. */
export const kinFormSave = (doable: KinEngineDoable, m: M = mSource): string =>
  doable.confirm || doable.asks.length === 0
    ? doable.label
    : m(doable.id === "add" ? COPY.add : COPY.save);

export interface KinFormParts {
  /** What the form opens with. */
  readonly first: ReadonlyArray<KinEngineFormField>;
  /** Behind "More details". */
  readonly later: ReadonlyArray<KinEngineFormField>;
  /** It is for the record whose page it was opened from. */
  readonly settled: boolean;
}
const startsAt = (field: KinEngineFormField, id: string) => {
  const start = field.start ?? null;
  return (
    start !== null &&
    typeof start === "object" &&
    start._tag === "links" &&
    start.to.length === 1 &&
    start.to[0]?.id === id
  );
};

/** Whether a field goes with what is chosen in the others. One the form doesn't ask is no reason to hide it. */
const applies = (
  field: KinEngineFormField,
  draft: KinEngineDraft,
  /** What a new record begins with, which nobody filled in. */
  given: KinDraftValue | undefined,
) =>
  !(blank(draft[field.name]) || sameDraft(draft[field.name], given)) ||
  (field.applies ?? []).every((by) => {
    const chosen = draft[by.field];
    const said = typeof chosen === "boolean" ? (chosen ? "yes" : "no") : chosen;
    return typeof said !== "string" || by.is.includes(said);
  });

/**
 * What the host puts under More waits there, unless a change would hide what the record holds or
 * nothing else is asked. A new record's link to the one whose page it is added from is settled,
 * so it isn't asked.
 */
export function kinFormParts(
  doable: KinEngineDoable,
  start: KinEngineDraft,
  about?: KinEngineRow,
  /** What is filled in by now. */
  draft: KinEngineDraft = start,
): KinFormParts {
  const settled =
    doable.id === "add" && about !== undefined
      ? doable.asks.find((field) => startsAt(field, about.id))
      : undefined;
  const asks = doable.asks.filter(
    (field) =>
      field !== settled &&
      applies(field, draft, doable.id === "add" ? start[field.name] : undefined),
  );
  const waits = (field: KinEngineFormField) =>
    field.more === true &&
    doable.asks.length > 1 &&
    !(doable.id === "edit" && !blank(start[field.name]));
  return {
    first: asks.filter((field) => !waits(field)),
    later: asks.filter(waits),
    settled: settled !== undefined,
  };
}

/**
 * What a field's name says beside it: whichever is the smaller group, those that must be filled in
 * or those that may be left. Nothing when they are all the same.
 */
export function kinFormMark(fields: ReadonlyArray<KinEngineFormField>, m: M) {
  const asked = fields.filter((one) => one.type._tag !== "yesno");
  const needed = asked.filter((one) => one.need).length;
  const marksNeeded = needed <= asked.length - needed;
  return (field: KinEngineFormField) =>
    needed === 0 ||
    needed === asked.length ||
    field.type._tag === "yesno" ||
    field.need !== marksNeeded
      ? null
      : m(marksNeeded ? COPY.mustFill : COPY.mayLeave);
}

type Read =
  | { readonly ok: true; readonly value: SentValue }
  | { readonly ok: false; readonly problem: string };

const TIME = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/;
const NUMBER = /^\d+(?:\.\d+)?$|^\.\d+$/;

/** A number as people type it, "1,200" or "−3" too, or null when it isn't one. */
export function kinReadNumber(text: string): number | null {
  const minus = /^\s*[-−]/.test(text);
  const plain = text.replace(/^\s*[-−]/, "").replace(/[\s,]/g, "");
  if (!NUMBER.test(plain)) return null;
  return minus ? -Number(plain) : Number(plain);
}

/** One field's draft as the host takes it, or what is wrong with it. */
export function kinFieldSent(
  field: Field,
  value: KinDraftValue | undefined,
  context: KinFormContext = {},
): Read {
  const m = context.m ?? mSource;
  const problem = (text: string): Read => ({ ok: false, problem: m(text) });
  if (blank(value)) return field.need ? problem(COPY.required) : { ok: true, value: null };
  if (typeof value === "boolean") return { ok: true, value };
  if (typeof value === "object") {
    const ids = value.flatMap((one) => (one.id === null ? [] : [one.id]));
    const { type } = field;
    const many = "many" in type && type.many;
    return { ok: true, value: many ? ids : (ids[0] ?? null) };
  }
  const text = (value ?? "").trim();
  const minus = /^[-−]/.test(text);
  const size = text.replace(/^[-−]\s*/, "");
  switch (field.type._tag) {
    case "number": {
      const read = kinReadNumber(text);
      return read === null ? problem(COPY.badNumber) : { ok: true, value: read };
    }
    case "money": {
      const held = currencyOf(field.start);
      const currency = held ?? context.currency;
      const read = parseKinMoney(size, currency ?? "");
      if ("error" in read)
        return problem(currency === undefined ? COPY.noCurrency : COPY.badAmount);
      const { minor, currency: typed } = read.money;
      // A guess may be wrong: then what the person typed goes, and the host says if it can't be.
      const sure = held !== undefined || context.sure === true;
      if (sure && currency !== undefined && typed !== currency)
        return { ok: false, problem: m(COPY.wrongCurrency(currency)) };
      if (minus && !field.signed) return problem(COPY.notNegative);
      return { ok: true, value: { minor: minus ? -minor : minor, currency: typed } };
    }
    case "date":
      // A day on its own is any time that day, also where a time may be given.
      if (field.type.time && text.includes("T")) {
        if (!isCalendarDay(text.slice(0, text.indexOf("T")))) return problem(COPY.badDate);
        return TIME.test(text) ? { ok: true, value: text } : problem(COPY.badTime);
      }
      return isCalendarDay(text) ? { ok: true, value: text } : problem(COPY.badDate);
    case "text": {
      if (field.type.many !== true) return { ok: true, value: text };
      const texts = kinTextsTyped(text);
      if (texts.length > 0) return { ok: true, value: texts };
      return field.need ? problem(COPY.required) : { ok: true, value: null };
    }
    default:
      return { ok: true, value: text };
  }
}

export type KinFormResult =
  /** `command` is null when a change changed nothing, so there is nothing to send. */
  | {
      readonly ok: true;
      readonly command: KinEngineCommand | null;
      /** New files it names, sent with it. */
      readonly uploads: ReadonlyArray<KinAttachment>;
    }
  /** By field, in words. */
  | { readonly ok: false; readonly problems: Readonly<Record<string, string>> };

const sameDraft = (one: KinDraftValue | undefined, other: KinDraftValue | undefined) => {
  const key = (value: KinDraftValue | undefined) =>
    typeof value === "object"
      ? value.map((part) => part.id).join("\n")
      : String(value ?? "").trim();
  return key(one) === key(other);
};

/** A filled form as the command the host runs. An edit sends only what changed. */
export function kinFormCommand(
  doable: KinEngineDoable,
  draft: KinEngineDraft,
  row?: KinEngineRow,
  context: KinFormContext = {},
): KinFormResult {
  const start = kinFormStart(doable, row);
  const picked = pickedCurrency(doable, draft);
  const problems: Record<string, string> = {};
  const fields: Record<string, SentValue> = {};
  for (const field of doable.asks) {
    if (doable.id === "edit" && sameDraft(draft[field.name], start[field.name])) continue;
    const held = doable.id === "edit" ? row?.cells[field.name] : undefined;
    const read = kinFieldSent(
      picked !== undefined
        ? { name: field.name, type: field.type, need: field.need, signed: field.signed }
        : held === undefined || held === null
          ? field
          : { ...field, start: held },
      draft[field.name],
      picked === undefined ? context : { ...context, currency: picked, sure: true },
    );
    if (!read.ok) problems[field.name] = read.problem;
    // A new record's blank field is left to the definition's own start.
    else if (read.value !== null || doable.id !== "add") fields[field.name] = read.value;
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  const uploads = kinDraftUploads(draft, Object.keys(fields));
  if (doable.id === "add")
    return { ok: true, uploads, command: { do: "add", kind: doable.kind, with: fields } };
  if (row === undefined) return { ok: true, uploads: [], command: null };
  if (doable.id === "reverse")
    return { ok: true, uploads: [], command: { do: "reverse", id: row.id } };
  if (doable.id === "edit")
    return {
      ok: true,
      uploads,
      command:
        Object.keys(fields).length === 0
          ? null
          : { do: "edit", id: row.id, rev: row.rev, with: fields },
    };
  return {
    ok: true,
    uploads,
    command: {
      do: "move",
      id: row.id,
      rev: row.rev,
      by: doable.id,
      ...(Object.keys(fields).length === 0 ? {} : { with: fields }),
    },
  };
}

/** One value changed where it stands, in a row or on a record. */
export function kinCellCommand(
  row: KinEngineRow,
  column: KinEngineColumn,
  value: KinDraftValue,
  context: KinFormContext = {},
): KinFormResult {
  const held = row.cells[column.name];
  if (sameDraft(value, kinDraftValue(held))) return { ok: true, uploads: [], command: null };
  const read = kinFieldSent({ ...column, start: held ?? null }, value, context);
  if (!read.ok) return { ok: false, problems: { [column.name]: read.problem } };
  return {
    ok: true,
    uploads: kinDraftUploads({ [column.name]: value }, [column.name]),
    command: { do: "edit", id: row.id, rev: row.rev, with: { [column.name]: read.value } },
  };
}

export type KinLaneDrop =
  | { readonly _tag: "send"; readonly command: KinEngineCommand }
  /** It has to ask something first, or ask whether it's meant. */
  | { readonly _tag: "ask"; readonly doable: KinEngineDoable }
  /** Already there, or not a move this person has for it. */
  | { readonly _tag: "no" };

/** What dropping a card on a lane does. The same acts are buttons on the row. */
export function kinLaneDrop(
  list: Pick<KinListLook, "block">,
  row: KinRowLook,
  lane: Pick<KinLaneLook, "value">,
): KinLaneDrop {
  const by = list.block.by;
  if (by === undefined) return { _tag: "no" };
  if (row.row.cells[by] === lane.value) return { _tag: "no" };
  const move = row.can.find((one) => one.to !== undefined && one.to === lane.value);
  if (move !== undefined) {
    if (move.confirm || move.asks.length > 0 || move.adds !== undefined)
      return { _tag: "ask", doable: move };
    return {
      _tag: "send",
      command: { do: "move", id: row.id, rev: row.row.rev, by: move.id },
    };
  }
  const column = list.block.columns.find((one) => one.name === by);
  if (column === undefined || !column.editable || !row.can.some((one) => one.id === "edit"))
    return { _tag: "no" };
  const { type } = column;
  // A lane holds one person or record; a field that holds several can't be set from it.
  if ("many" in type && type.many) return { _tag: "no" };
  return {
    _tag: "send",
    command: { do: "edit", id: row.id, rev: row.row.rev, with: { [by]: lane.value } },
  };
}

/** Shortest sequence of one-tap moves back to the stage the record left, if this person has one. */
function backPath(
  move: KinEngineDoable | undefined,
  fromStage: string,
  can: ReadonlyArray<KinEngineDoable>,
): ReadonlyArray<string> | null {
  if (move === undefined) return null;
  const direct = move.back?.[fromStage];
  if (direct !== undefined) return [direct];
  const multi = move.backSteps?.[fromStage];
  if (multi !== undefined && multi.length > 0) return multi;
  const backs = move.back;
  if (backs === undefined) return null;
  const steps = can.filter(
    (one) =>
      one.kind === move.kind &&
      one.to !== undefined &&
      !one.confirm &&
      one.asks.length === 0 &&
      one.back !== undefined,
  );
  const seen = new Set<string>(move.to === undefined ? [] : [move.to]);
  const queue: Array<{ readonly at: string; readonly path: ReadonlyArray<string> }> = [];
  for (const [mid, by] of Object.entries(backs)) {
    if (seen.has(mid)) continue;
    seen.add(mid);
    queue.push({ at: mid, path: [by] });
  }
  for (const current of queue) {
    if (current.path.length >= 4) continue;
    for (const next of steps) {
      if (next.to === undefined || next.back?.[current.at] === undefined || seen.has(next.to))
        continue;
      const path = [...current.path, next.id];
      if (next.to === fromStage) return path;
      seen.add(next.to);
      queue.push({ at: next.to, path });
    }
  }
  return null;
}

/**
 * What a step added beside changing its record. When the record stayed at the stage it was in,
 * adding it is all the step did, so the app opens it.
 */
export const kinMadeBy = (
  ran: KinEngineDoable | undefined,
  answer: KinEngineAnswer,
  stage: string | undefined,
): { readonly id: string; readonly kind: string; readonly alone: boolean } | undefined => {
  if (ran?.makes === undefined || answer._tag !== "done") return undefined;
  const made = answer.wrote.find((one) => one.kind === ran.makes);
  return made && { id: made.id, kind: made.kind, alone: ran.to === stage };
};

/** How a saved move or change is taken back, or null when this person has no way to. */
export function kinUndo(input: {
  readonly command: KinEngineCommand;
  /** The record as it was before. */
  readonly row: KinEngineRow;
  /** What the save left it at. */
  readonly rev: number | undefined;
  /** The move that was made. */
  readonly move: KinEngineDoable | undefined;
  /** Other moves this person may make on this kind, for a multi-step way back. */
  readonly can?: ReadonlyArray<KinEngineDoable> | undefined;
  /** What this person may put back, with what it held where the row doesn't say. */
  readonly fields: ReadonlyArray<
    Pick<KinEngineColumn, "name" | "type"> & { readonly start?: KinEngineCell }
  >;
}): ReadonlyArray<KinEngineCommand> | null {
  const { command, row, rev } = input;
  if (command.do !== "move" && command.do !== "edit") return null;
  const was: Record<string, SentValue> = {};
  let whole = true;
  for (const name of Object.keys(command.with ?? {})) {
    const field = input.fields.find((one) => one.name === name);
    const cell = field?.start === undefined ? row.cells[name] : field.start;
    const read =
      field === undefined || cell === undefined
        ? null
        : kinFieldSent({ name, type: field.type, start: cell }, kinDraftValue(cell));
    if (read?.ok === true) was[name] = read.value;
    else whole = false;
  }
  const revised = rev === undefined ? {} : { rev };
  if (command.do === "edit")
    return whole ? [{ do: "edit", id: row.id, ...revised, with: was }] : null;
  const stage = row.stage ?? row.cells.stage;
  const path = typeof stage === "string" ? backPath(input.move, stage, input.can ?? []) : null;
  if (path === null) return null;
  const [first, ...rest] = path;
  if (first === undefined) return null;
  return [
    { do: "move", id: row.id, ...revised, by: first },
    ...rest.map((by) => ({ do: "move" as const, id: row.id, by })),
    ...(Object.keys(was).length === 0 ? [] : [{ do: "edit" as const, id: row.id, with: was }]),
  ];
}

export interface KinSameChoices {
  /** The records it looks like, to show beside what was entered. */
  readonly like: ReadonlyArray<KinEngineRow>;
  /** "It's the same one": nothing is sent, and the form closes. */
  readonly sameLabel: string;
  readonly bothLabel: string;
  /** Sends everything again, saying these are different. A new tap, with its own request id. */
  readonly both: ReadonlyArray<KinEngineCommand>;
}

export function kinSameChoices(
  answer: Extract<KinEngineActResult, { readonly _tag: "same" }>,
  commands: ReadonlyArray<KinEngineCommand>,
  m: M = mSource,
): KinSameChoices {
  return {
    like: answer.like,
    sameLabel: m(COPY.sameOne),
    bothLabel: m(COPY.keepBoth),
    both: commands.map((command, step) =>
      step === answer.step && command.do === "add"
        ? {
            ...command,
            notSameAs: [
              ...new Set([...(command.notSameAs ?? []), ...answer.like.map((one) => one.id)]),
            ],
          }
        : command,
    ),
  };
}

export interface KinRefusal {
  readonly say: string;
  /** The form's own field to go back to, when the form has it. */
  readonly field: string | null;
  /** Records that would have to change first; each opens. */
  readonly fix: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly row: KinEngineRow;
  }>;
}

/** A receipt called what its bill is called says nothing beside that bill. */
const namedByOther = (row: KinEngineRow, rows: ReadonlyArray<KinEngineRow>) =>
  Object.values(row.cells).some(
    (cell) =>
      cell !== null &&
      typeof cell === "object" &&
      "to" in cell &&
      cell.to.some(({ id }) =>
        rows.some((one) => one !== row && one.id === id && one.title === row.title),
      ),
  );

export const kinRefusal = (
  answer: Extract<KinEngineActResult, { readonly _tag: "refused" }>,
  doable?: KinEngineDoable,
  m: M = mSource,
  /** The record whose page the form stands on: nobody needs to be sent there. */
  about?: string,
): KinRefusal => ({
  say: answer.say,
  field:
    doable !== undefined && !doable.asks.some((one) => one.name === answer.field)
      ? null
      : (answer.field ?? null),
  fix: answer.fix
    .filter((row) => row.id !== about && !namedByOther(row, answer.fix))
    .map((row) => ({ id: row.id, title: row.title.trim() || m(COPY.untitled), row })),
});
