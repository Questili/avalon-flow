import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import {
  AVALON_NO_CURRENCY,
  avalonFigure,
  avalonLocalFigure,
  parseAvalonMoney,
  type AvalonNumberFormat,
} from "@t3tools/contracts/avalonCurrency";
import type {
  AvalonEngineActResult,
  AvalonEngineCell,
  AvalonEngineColumn,
  AvalonEngineCommand,
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEnginePageView,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { isCalendarDay } from "@t3tools/contracts/avalonMoney";
import { regionOf } from "@t3tools/contracts/avalonRegion";
import { msg, mSource, type M, type Msg } from "gt-i18n";

import { avalonMoneyDraft } from "../avalonLists.ts";
import type { AvalonEngineAnswer } from "./act.ts";
import { avalonCellText, avalonFilePart } from "./cells.ts";
import { AVALON_ENGINE_COPY as COPY } from "./copy.ts";
import { avalonDraftUploads } from "./files.ts";
import type {
  AvalonCellPart,
  AvalonLaneLook,
  AvalonListLook,
  AvalonLookContext,
  AvalonRowLook,
} from "./lookTypes.ts";
import { AVALON_ENGINE_MAIL_COPY } from "./mailCopy.ts";

/**
 * What a person has put in a field: typed text for text, numbers, amounts, days ("2026-12-22"),
 * times ("2026-12-22T11:00", or the day alone) and a choice's id; the picked people, records or files; or yes and no.
 * Several texts are typed as one, with commas between them.
 */
export type AvalonDraftValue = string | boolean | ReadonlyArray<AvalonCellPart>;
export type AvalonEngineDraft = Readonly<Record<string, AvalonDraftValue>>;
type SentFields = Extract<AvalonEngineCommand, { readonly do: "add" }>["with"];
type SentValue = SentFields[string];
interface Field extends Pick<AvalonEngineFormField, "name" | "type"> {
  readonly need?: boolean;
  readonly signed?: boolean | undefined;
  readonly start?: AvalonEngineCell | undefined;
  readonly currency?: string | undefined;
}

export interface AvalonFormContext extends AvalonNumberFormat {
  /** What a bare "2400" is in: the record's currency, else the company's. */
  readonly currency?: string | undefined;
  /** The currency was chosen or stored, not guessed, so another one typed here is a mistake. */
  readonly sure?: boolean | undefined;
  readonly m?: M | undefined;
  /** Explicit edits made in the form; an optional Add field cleared here sends null instead of letting `start` refill it. */
  readonly typed?: AvalonEngineDraft | undefined;
}

/** None until the company's country is chosen, which a form may be open through. */
export const currencyOf = (cell: AvalonEngineCell | undefined) => {
  if (cell === null || typeof cell !== "object" || cell._tag !== "money") return undefined;
  const currency = cell.amounts[0]?.currency;
  return currency === AVALON_NO_CURRENCY ? undefined : currency;
};

/** The currency a record keeps its amounts in, to read a bare amount typed against it. */
export const avalonRowCurrency = (row: AvalonEngineRow | undefined) =>
  Object.values(row?.cells ?? {})
    .map(currencyOf)
    .find((one) => one !== undefined);

const CURRENCY = "currency";
/**
 * A plain yes or no with an answer from the start, so one tap says the other. One nobody has answered
 * keeps its list, where it can stay blank, and so does one whose Space has its own words for them.
 */
export const avalonIsSwitch = ({ start, type }: AvalonEngineFormField) =>
  type._tag === "yesno" ||
  (type._tag === "choice" &&
    (start === "yes" || start === "no") &&
    type.of.length === 2 &&
    ["yes", "no"].every((id) =>
      type.of.some((one) => one.id === id && one.label.toLowerCase() === id),
    ));
/** What a field's switch leaves in the draft: a Space's own yes or no is kept as that word. */
export const avalonSwitched = ({ type }: AvalonEngineFormField, on: boolean): AvalonDraftValue =>
  type._tag === "yesno" ? on : on ? "yes" : "no";

/** The currencies a form's currency field offers first, of every one there is; null for other fields. */
export const avalonCurrencyFirst = ({
  name,
  type,
}: AvalonEngineFormField): ReadonlyArray<string> | null =>
  name === CURRENCY && type._tag === "choice" ? type.of.map((one) => one.id) : null;
/** A new record that keeps its own currency asks for it, and its amounts are read in that. */
const pickedCurrency = (doable: AvalonEngineDoable, draft: AvalonEngineDraft) => {
  const asked = doable.asks.some((one) => one.name === CURRENCY && one.type._tag === "choice");
  const picked = draft[CURRENCY];
  return asked && typeof picked === "string" && picked !== "" ? picked : undefined;
};
/**
 * What this amount is labelled and read in: its own, else the currency picked on the form, else
 * what it starts in, else what the record's others do.
 */
export const avalonAmountCurrency = (
  doable: AvalonEngineDoable,
  draft: AvalonEngineDraft,
  field: AvalonEngineFormField,
) =>
  field.currency ??
  pickedCurrency(doable, draft) ??
  currencyOf(field.start) ??
  doable.asks
    .filter((one) => one.currency === undefined)
    .map((one) => currencyOf(one.start))
    .find((one) => one !== undefined);

/**
 * The people, links and choices picked so far, to ask who couldn't open what is being given to
 * them. Null while nobody is picked.
 */
export const avalonFormGiven = (can: AvalonEngineDoable, draft: AvalonEngineDraft) => {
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
export const avalonTextsDraft = (texts: ReadonlyArray<string>) =>
  texts.some((one) => /[,;]/.test(one))
    ? texts.map((one) => `${one};`).join(" ")
    : texts.join(", ");
const avalonTextsTyped = (draft: string) => [
  ...new Set(
    draft
      .split(draft.includes(";") ? ";" : /[,\n]/)
      .map((one) => one.trim())
      .filter((one) => one !== ""),
  ),
];

/** A stored value as the field shows it before anyone types. */
export function avalonDraftValue(
  cell: AvalonEngineCell | undefined,
  locale?: string,
): AvalonDraftValue {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "boolean" || typeof cell === "string") return cell;
  if (typeof cell === "number") return avalonLocalFigure(String(cell), locale);
  switch (cell._tag) {
    case "money": {
      const [only] = cell.amounts;
      return only === undefined
        ? ""
        : avalonLocalFigure(avalonMoneyDraft(only, only.currency), locale);
    }
    case "texts":
      return avalonTextsDraft(cell.texts);
    case "people":
      return cell.who.map((one) => ({ id: one.id, text: one.name }));
    case "links":
      return cell.to.map((one) => ({ id: one.id, text: one.title }));
    case "files":
      return cell.files.map(avalonFilePart);
  }
}

export const avalonLocalDraft = (
  doable: Pick<AvalonEngineDoable, "asks">,
  draft: AvalonEngineDraft,
  locale?: string,
): AvalonEngineDraft => {
  if (!locale) return draft;
  const localized = { ...draft };
  for (const { name, type } of doable.asks) {
    const value = draft[name];
    if ((type._tag === "money" || type._tag === "number") && typeof value === "string")
      localized[name] = avalonLocalFigure(value, locale);
  }
  return localized;
};

/** The form as it opens: what the host suggests, and for a change, what the record holds. */
export const avalonFormStart = (
  doable: AvalonEngineDoable,
  row?: AvalonEngineRow,
  locale?: string,
): AvalonEngineDraft =>
  avalonLocalDraft(
    doable,
    Object.fromEntries(
      doable.asks.map((field) => [
        field.name,
        avalonDraftValue(
          doable.id === "edit"
            ? row !== undefined && Object.hasOwn(row.cells, field.name)
              ? row.cells[field.name]
              : field.start
            : field.start,
        ),
      ]),
    ),
    locale,
  );

/** The form's own question, under a name no field can have. It is off until somebody says so. */
const PAID = "paid?";
const ALREADY_PAID = msg({ context: "a form's yes or no about a bill or purchase" })`Already paid`;
/** Nobody asks it of what somebody paid themselves: that is owed back to them. */
const asksPaid = ({ pays }: AvalonEngineDoable, draft: AvalonEngineDraft) =>
  pays !== undefined && (pays.payer === undefined || blank(draft[pays.payer]));
/** "No" is an answer; a yes or no nobody chose is "". */
const blank = (value: AvalonDraftValue | undefined) => {
  if (value === undefined) return true;
  if (typeof value === "boolean") return false;
  return typeof value === "string" ? value.trim() === "" : value.length === 0;
};

/** The first amount somebody filled in, which a company without a currency has to ask about. */
export const avalonFormAmount = (
  doable: AvalonEngineDoable,
  draft: AvalonEngineDraft,
): string | null =>
  doable.asks.find((field) => field.type._tag === "money" && !blank(draft[field.name]))?.name ??
  null;

/**
 * What an open form gains once the company's country is answered on it: its fields were read before
 * there was a currency, so one nobody chose is the company's own.
 */
export const avalonFormSettled = (
  doable: AvalonEngineDoable,
  start: AvalonEngineDraft,
  currency: string | undefined,
): AvalonEngineDraft =>
  doable.id === "add" && start.currency === "" && currency !== undefined ? { currency } : {};

const pickedOn = (draft: AvalonEngineDraft, link: string) => {
  const held = draft[link];
  return typeof held === "object" ? (held[0]?.id ?? null) : null;
};
/** The records picked on a new one's form that others of its fields start from, by the link's name. */
export const avalonFormTells = (
  doable: AvalonEngineDoable,
  draft: AvalonEngineDraft,
): ReadonlyMap<string, string | null> => {
  const start = avalonFormStart(doable);
  return new Map(
    doable.asks.flatMap(({ from }) => {
      if (doable.id !== "add" || from === undefined) return [];
      const id = pickedOn(draft, from);
      return id === pickedOn(start, from) ? [] : [[from, id] as const];
    }),
  );
};
/** What those fields start as now. `forms` is this form as it opens on each record picked. */
export const avalonFormTold = (
  doable: AvalonEngineDoable,
  forms: ReadonlyMap<string, AvalonEngineDoable | undefined>,
): AvalonEngineDraft =>
  Object.fromEntries(
    doable.asks.flatMap(({ name, from }) =>
      from === undefined || !forms.has(from)
        ? []
        : [
            [
              name,
              avalonDraftValue(forms.get(from)?.asks.find((field) => field.name === name)?.start),
            ],
          ],
    ),
  );

/** What a step's form starts as once the record says: `form` is the same step as that record begins it. */
export const avalonFormBegun = (form: AvalonEngineDoable | undefined): AvalonEngineDraft =>
  Object.fromEntries(
    (form?.asks ?? []).flatMap(({ name, start }) =>
      start === undefined ? [] : [[name, avalonDraftValue(start)]],
    ),
  );
/** The word on a form's button: its title already says what is being done. */
export const avalonFormSave = (doable: AvalonEngineDoable, m: M = mSource): string =>
  doable.confirm || doable.asks.length === 0
    ? doable.label
    : m(doable.id === "add" ? COPY.add : COPY.save);

export interface AvalonFormParts {
  /** What the form opens with. */
  readonly first: ReadonlyArray<AvalonEngineFormField>;
  /** Behind "More details". */
  readonly later: ReadonlyArray<AvalonEngineFormField>;
  /** It is for the record whose page it was opened from. */
  readonly settled: boolean;
}
const startsAt = (field: AvalonEngineFormField, id: string) => {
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
  field: AvalonEngineFormField,
  draft: AvalonEngineDraft,
  /** What a new record begins with, which nobody filled in. */
  given: AvalonDraftValue | undefined,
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
export function avalonFormParts(
  doable: AvalonEngineDoable,
  start: AvalonEngineDraft,
  about?: AvalonEngineRow,
  /** What is filled in by now. */
  draft: AvalonEngineDraft = start,
  m: M = mSource,
): AvalonFormParts {
  const settled =
    doable.id === "add" && about !== undefined
      ? doable.asks.find((field) => startsAt(field, about.id))
      : undefined;
  const asks = doable.asks.filter(
    (field) =>
      field !== settled &&
      applies(field, draft, doable.id === "add" ? start[field.name] : undefined),
  );
  const waits = (field: AvalonEngineFormField) =>
    field.more === true &&
    doable.asks.length > 1 &&
    !(doable.id === "edit" && !blank(start[field.name]));
  const first = asks.filter((field) => !waits(field));
  if (asksPaid(doable, draft)) {
    const at = first.findIndex((field) => field.name === doable.pays?.day);
    first.splice(at < 0 ? first.length : at + 1, 0, {
      name: PAID,
      label: m(ALREADY_PAID),
      type: { _tag: "yesno" },
      need: false,
    });
  }
  return {
    first,
    later: asks.filter(waits),
    settled: settled !== undefined,
  };
}

/** Under a link changed on an edit: what was filled in from the old one and stays as it was. */
export function avalonFormKept(
  doable: AvalonEngineDoable,
  start: AvalonEngineDraft,
  draft: AvalonEngineDraft,
  link: string,
  m: M,
): string | null {
  if (doable.id !== "edit" || pickedOn(draft, link) === pickedOn(start, link)) return null;
  const kept = doable.asks.filter(
    ({ name, from }) => from === link && !blank(start[name]) && sameDraft(draft[name], start[name]),
  );
  return kept.length === 0 ? null : m(COPY.kept(kept.map(({ label }) => label).join(", ")));
}

/**
 * What a field's name says beside it: whichever is the smaller group, those that must be filled in
 * or those that may be left. Nothing when they are all the same.
 */
export function avalonFormMark(fields: ReadonlyArray<AvalonEngineFormField>, m: M) {
  const asked = fields.filter((one) => !avalonIsSwitch(one));
  const needed = asked.filter((one) => one.need).length;
  const marksNeeded = needed <= asked.length - needed;
  return (field: AvalonEngineFormField) =>
    needed === 0 || needed === asked.length || avalonIsSwitch(field) || field.need !== marksNeeded
      ? null
      : m(marksNeeded ? COPY.mustFill : COPY.mayLeave);
}

type Read =
  | { readonly ok: true; readonly value: SentValue }
  | { readonly ok: false; readonly problem: string };

const TIME = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d$/;
/** Drops the time part from a date-time draft ("2026-12-22T14:30" -> "2026-12-22"), keeping the day. */
export const avalonClearDateTime = (value: string): string => {
  const split = value.indexOf("T");
  return split < 0 ? value : value.slice(0, split);
};

/** A number as people type it, "1,200" or "−3" too, or null when it isn't one. */
export function avalonReadNumber(
  text: string,
  locale?: string,
  decimalMark?: AvalonNumberFormat["decimalMark"],
): number | null {
  const minus = /^\s*[-−]/.test(text);
  const plain = text
    .trim()
    .replace(/^[-−]\s*/, "")
    .replace(/^([.,])/, "0$1");
  const stripped = /^(?:[1-9]\d{0,2}(?:[\s'’]\d{3})+)(?:[.,]\d+)?$/u.test(plain)
    ? plain.replace(/[\s'’]/gu, "")
    : plain;
  const figure = avalonFigure(stripped, { locale, decimalMark });
  if (!figure) return null;
  const value = Number(figure.whole + "." + figure.fraction);
  return value > Number.MAX_SAFE_INTEGER ? null : minus ? -value : value;
}

/** One field's draft as the host takes it, or what is wrong with it. */
export function avalonFieldSent(
  field: Field,
  value: AvalonDraftValue | undefined,
  context: AvalonFormContext = {},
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
  switch (field.type._tag) {
    case "number": {
      const size = text.replace(/^[-−]\s*/, "");
      // With three places both 1.234 and 1,234 could mean a thousand or a fraction.
      if (
        context.locale === undefined &&
        context.decimalMark === undefined &&
        (field.type.places ?? 2) >= 3 &&
        /^[1-9]\d{0,2}[.,]\d{3}$/.test(size)
      )
        return problem(COPY.badNumber);
      const read = avalonReadNumber(text, context.locale, context.decimalMark);
      return read === null ? problem(COPY.badNumber) : { ok: true, value: read };
    }
    case "money": {
      const held = field.currency ?? currencyOf(field.start);
      const currency = held ?? context.currency;
      const read = parseAvalonMoney(text, currency ?? "", context);
      if ("error" in read && read.reason !== "invalid") return { ok: false, problem: read.error };
      if ("error" in read)
        return problem(currency === undefined ? COPY.noCurrency : COPY.badAmount);
      const { minor, currency: typed } = read.money;
      // A guess may be wrong: then what the person typed goes, and the host says if it can't be.
      const sure = held !== undefined || context.sure === true;
      if (sure && currency !== undefined && typed !== currency)
        return { ok: false, problem: m(COPY.wrongCurrency(currency)) };
      if (minor < 0 && !field.signed) return problem(COPY.notNegative);
      return { ok: true, value: { minor, currency: typed } };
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
      const texts = avalonTextsTyped(text);
      if (texts.length > 0) return { ok: true, value: texts };
      return field.need ? problem(COPY.required) : { ok: true, value: null };
    }
    default:
      return { ok: true, value: text };
  }
}

export type AvalonFormResult =
  /** `command` is null when a change changed nothing, so there is nothing to send. */
  | {
      readonly ok: true;
      readonly command: AvalonEngineCommand | null;
      /** New files it names, sent with it. */
      readonly uploads: ReadonlyArray<AvalonAttachment>;
    }
  /** By field, in words. */
  | { readonly ok: false; readonly problems: Readonly<Record<string, string>> };

const sameDraft = (one: AvalonDraftValue | undefined, other: AvalonDraftValue | undefined) => {
  const key = (value: AvalonDraftValue | undefined) =>
    typeof value === "object"
      ? value.map((part) => part.id).join("\n")
      : String(value ?? "").trim();
  return key(one) === key(other);
};

/** A filled form as the command the host runs. An edit sends only what changed. */
export function avalonFormCommand(
  doable: AvalonEngineDoable,
  draft: AvalonEngineDraft,
  row?: AvalonEngineRow,
  context: AvalonFormContext = {},
): AvalonFormResult {
  const start = avalonFormStart(doable, row, context.locale);
  const problems: Record<string, string> = {};
  const fields: Record<string, SentValue> = {};
  for (const field of doable.asks) {
    if (doable.id === "edit" && sameDraft(draft[field.name], start[field.name])) continue;
    const held = doable.id === "edit" ? row?.cells[field.name] : undefined;
    const asked = held === undefined || held === null ? field : { ...field, start: held };
    const read = avalonFieldSent(
      { ...asked, currency: avalonAmountCurrency(doable, draft, asked) },
      draft[field.name],
      context,
    );
    if (!read.ok) problems[field.name] = read.problem;
    // An untouched blank field on a new record is left to the definition's own start; one cleared
    // in `typed` sends null so the host does not restore its default.
    else if (
      read.value !== null ||
      doable.id !== "add" ||
      (context.typed !== undefined && Object.hasOwn(context.typed, field.name))
    )
      fields[field.name] = read.value;
  }
  if (Object.keys(problems).length > 0) return { ok: false, problems };
  const uploads = avalonDraftUploads(draft, Object.keys(fields));
  if (doable.id === "add")
    return {
      ok: true,
      uploads,
      command: {
        do: "add",
        kind: doable.kind,
        with: fields,
        ...(asksPaid(doable, draft) && draft[PAID] === true ? { paid: true as const } : {}),
      },
    };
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
export function avalonCellCommand(
  row: AvalonEngineRow,
  column: AvalonEngineColumn & {
    readonly currency?: string | undefined;
    readonly signed?: boolean | undefined;
  },
  value: AvalonDraftValue,
  context: AvalonFormContext = {},
): AvalonFormResult {
  const held = row.cells[column.name];
  if (sameDraft(value, avalonDraftValue(held, context.locale)))
    return { ok: true, uploads: [], command: null };
  const read = avalonFieldSent({ ...column, start: held ?? null }, value, context);
  if (!read.ok) return { ok: false, problems: { [column.name]: read.problem } };
  return {
    ok: true,
    uploads: avalonDraftUploads({ [column.name]: value }, [column.name]),
    command: { do: "edit", id: row.id, rev: row.rev, with: { [column.name]: read.value } },
  };
}

export type AvalonLaneDrop =
  | { readonly _tag: "send"; readonly command: AvalonEngineCommand }
  /** It has to ask something first, or ask whether it's meant. */
  | { readonly _tag: "ask"; readonly doable: AvalonEngineDoable }
  /** Already there, or not a move this person has for it. */
  | { readonly _tag: "no" };

/** What dropping a card on a lane does. The same acts are buttons on the row. */
export function avalonLaneDrop(
  list: Pick<AvalonListLook, "block">,
  row: AvalonRowLook,
  lane: Pick<AvalonLaneLook, "value">,
): AvalonLaneDrop {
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
  move: AvalonEngineDoable | undefined,
  fromStage: string,
  can: ReadonlyArray<AvalonEngineDoable>,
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
export const avalonMadeBy = (
  ran: AvalonEngineDoable | undefined,
  answer: AvalonEngineAnswer,
  stage: string | undefined,
): { readonly id: string; readonly kind: string; readonly alone: boolean } | undefined => {
  if (ran?.makes === undefined || answer._tag !== "done") return undefined;
  const made = answer.wrote.find((one) => one.kind === ran.makes);
  return made && { id: made.id, kind: made.kind, alone: ran.to === stage };
};

/** Takes back a record just added, and first what was saved to pay it. Empty where they may not. */
export const avalonAddUndo = (
  command: AvalonEngineCommand,
  answer: Extract<AvalonEngineActResult, { readonly _tag: "done" }>,
): ReadonlyArray<AvalonEngineCommand> => {
  if (command.do !== "add") return [];
  const made = answer.wrote.find((one) => one.kind === command.kind);
  const paid = command.paid
    ? answer.wrote.filter((one) => one.kind !== command.kind && one.rev === made?.rev)
    : [];
  const back = [...paid, ...(made ? [made] : [])];
  return back.some((one) => one.final) ? [] : back.map(({ id }) => ({ do: "reverse", id }));
};

/** Something in it this person can't open, or an amount in two currencies, can't be sent back. */
const sendable = (cell: AvalonEngineCell) => {
  if (cell === null || typeof cell !== "object") return true;
  if (cell._tag === "links") return cell.to.every((one) => one.id !== null);
  return cell._tag !== "money" || cell.amounts.length < 2;
};

/** How a saved move or change is taken back, or null when this person has no way to. */
export function avalonUndo(input: {
  readonly command: AvalonEngineCommand;
  /** The record as it was before. */
  readonly row: AvalonEngineRow;
  /** What the save left it at. */
  readonly rev: number | undefined;
  /** The move that was made. */
  readonly move: AvalonEngineDoable | undefined;
  /** Other moves this person may make on this kind, for a multi-step way back. */
  readonly can?: ReadonlyArray<AvalonEngineDoable> | undefined;
  /** When set, only these fields have verified pre-save values at the save's base revision. */
  readonly known?: ReadonlySet<string> | undefined;
  /** What this person may put back, with what it held where the row doesn't say. */
  readonly fields: ReadonlyArray<
    Pick<AvalonEngineColumn, "name" | "type"> & { readonly start?: AvalonEngineCell }
  >;
}): ReadonlyArray<AvalonEngineCommand> | null {
  const { command, row, rev } = input;
  if (command.do !== "move" && command.do !== "edit") return null;
  const was: Record<string, SentValue> = {};
  let whole = true;
  for (const name of Object.keys(command.with ?? {})) {
    if (input.known !== undefined && !input.known.has(name)) {
      whole = false;
      continue;
    }
    const field = input.fields.find((one) => one.name === name);
    const cell = field?.start === undefined ? row.cells[name] : field.start;
    const read =
      field === undefined || cell === undefined || !sendable(cell)
        ? null
        : avalonFieldSent(
            { name, type: field.type, signed: true, start: cell },
            avalonDraftValue(cell),
            { decimalMark: "." },
          );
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

export interface AvalonSameChoices {
  /** The records it looks like, to show beside what was entered. */
  readonly like: ReadonlyArray<AvalonEngineRow>;
  /** "It's the same one": nothing is sent, and the form closes. */
  readonly sameLabel: string;
  readonly bothLabel: string;
  /** Sends everything again, saying these are different. A new tap, with its own request id. */
  readonly both: ReadonlyArray<AvalonEngineCommand>;
}

export function avalonSameChoices(
  answer: Extract<AvalonEngineActResult, { readonly _tag: "same" }>,
  commands: ReadonlyArray<AvalonEngineCommand>,
  m: M = mSource,
): AvalonSameChoices {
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

export type AvalonEditOver = NonNullable<
  Extract<AvalonEngineActResult, { readonly _tag: "refused" }>["over"]
>;

/**
 * Authoritative pre-save server state learned from stale-edit conflict responses while an edit
 * form stays open. `known` lists the exact fields whose values at `rev` are verified; any other
 * field may have changed since the form opened and cannot safely be undone.
 */
export interface AvalonEditConflictBaseline {
  readonly rev: number;
  readonly cells: Readonly<Record<string, AvalonEngineCell>>;
  readonly known: ReadonlySet<string>;
}

/**
 * Merges a conflict refusal's `over` payload into the edit baseline for retry and Undo.
 * Overlapping fields adopt the server's `over.cells`; disjoint fields in the same attempted edit
 * keep their verified prior values only when `over.cells` is non-empty and the prior value at the
 * attempted revision was authoritative.
 */
export function avalonMergeEditConflict(input: {
  readonly prev: AvalonEditConflictBaseline | null;
  readonly initialCells: Readonly<Record<string, AvalonEngineCell>>;
  readonly commands: ReadonlyArray<AvalonEngineCommand>;
  readonly over: AvalonEditOver;
}): AvalonEditConflictBaseline {
  const { prev, initialCells, commands, over } = input;
  const overNames = Object.keys(over.cells);
  if (overNames.length === 0) return { rev: over.rev, cells: {}, known: new Set() };
  const cells: Record<string, AvalonEngineCell> = {};
  const known = new Set<string>();
  const edit = commands.length === 1 && commands[0]?.do === "edit" ? commands[0] : undefined;
  if (edit !== undefined) {
    const priorCells = prev === null ? initialCells : prev.cells;
    const priorMatchesRev = prev === null || edit.rev === prev.rev;
    for (const name of Object.keys(edit.with)) {
      if (Object.hasOwn(over.cells, name)) {
        cells[name] = over.cells[name] ?? null;
        known.add(name);
      } else if (
        priorMatchesRev &&
        (prev === null ? Object.hasOwn(priorCells, name) : prev.known.has(name))
      ) {
        cells[name] = priorCells[name] ?? null;
        known.add(name);
      }
    }
  }
  for (const name of overNames) {
    cells[name] = over.cells[name] ?? null;
    known.add(name);
  }
  return { rev: over.rev, cells, known };
}

export interface AvalonRefusal {
  readonly say: string;
  /** The form's own field to go back to, when the form has it. */
  readonly field: string | null;
  /** Records that would have to change first; each opens. */
  readonly fix: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly row: AvalonEngineRow;
  }>;
}

/** A receipt called what its bill is called says nothing beside that bill. */
const namedByOther = (row: AvalonEngineRow, rows: ReadonlyArray<AvalonEngineRow>) =>
  Object.values(row.cells).some(
    (cell) =>
      cell !== null &&
      typeof cell === "object" &&
      "to" in cell &&
      cell.to.some(({ id }) =>
        rows.some((one) => one !== row && one.id === id && one.title === row.title),
      ),
  );

/** A long note says enough of itself to be known by. */
const SHOWN = 160;

/** What someone else saved in the same fields meanwhile, and that a second save writes over it. */
const overtakenSays = (
  over: NonNullable<Extract<AvalonEngineActResult, { readonly _tag: "refused" }>["over"]>,
  doable: { readonly asks: ReadonlyArray<Pick<AvalonEngineColumn, "name" | "label" | "type">> },
  m: M,
  look: AvalonLookContext,
) => {
  const who = over.by ?? m(COPY.overtakenByYou);
  const now = doable.asks.flatMap((field) => {
    if (!(field.name in over.cells)) return [];
    const text = avalonCellText(field.type, over.cells[field.name], look);
    const short =
      text !== null && text.length > SHOWN ? `${text.slice(0, SHOWN).trimEnd()}…` : text;
    return [{ name: field.name, label: field.label, text: short === null ? null : `“${short}”` }];
  });
  const [first] = now;
  if (first === undefined) return null;
  if (now.length > 1)
    return {
      field: null,
      say: m(
        COPY.overtakenMany(
          who,
          now.map((one) => `${one.label}: ${one.text ?? m(COPY.none)}`).join("; "),
        ),
      ),
    };
  return {
    field: first.name,
    say: m(first.text === null ? COPY.overtakenBlank(who) : COPY.overtaken(who, first.text)),
  };
};

export const avalonRefusal = (
  answer: Extract<AvalonEngineActResult, { readonly _tag: "refused" }>,
  doable?: { readonly asks: ReadonlyArray<Pick<AvalonEngineColumn, "name" | "label" | "type">> },
  m: M = mSource,
  /** The record whose page the form stands on: nobody needs to be sent there. */
  about?: string,
  look?: AvalonLookContext,
): AvalonRefusal => ({
  say: answer.say,
  field:
    doable !== undefined && !doable.asks.some((one) => one.name === answer.field)
      ? null
      : (answer.field ?? null),
  ...(answer.over === undefined || doable === undefined || look === undefined
    ? {}
    : overtakenSays(answer.over, doable, m, look)),
  fix: answer.fix
    .filter((row) => row.id !== about && !namedByOther(row, answer.fix))
    .map((row) => ({ id: row.id, title: row.title.trim() || m(COPY.untitled), row })),
});

/**
 * The form for one thing this person paid themselves, with who paid and that it is owed back filled
 * in. Null where the Space takes none from them, or its host can't say what those fields are.
 */
export function avalonPaidMyself(
  page: Pick<AvalonEnginePageView, "space" | "blocks">,
  m: M,
): AvalonEngineDoable | null {
  if (page.space.paused || page.space.ownMail === undefined) return null;
  const add = page.blocks
    .flatMap((block) => ("can" in block ? block.can : []))
    .find((one) => one.id === "add" && one.kind === page.space.ownMail);
  // A custom form or a limited role can give us just one half of the reimbursement.
  if (
    add === undefined ||
    !add.asks.some((field) => field.type._tag === "person" && field.own != null) ||
    !add.asks.some((field) => field.type._tag === "choice" && field.own != null)
  )
    return null;
  return {
    ...add,
    label: m(AVALON_ENGINE_MAIL_COPY.whatIPaid),
    asks: add.asks.map((field) =>
      field.own === undefined ? field : { ...field, start: field.own },
    ),
  };
}

/**
 * What the ready-made Clients and Invoices Spaces use a client's place for, in a country that taxes a
 * sale by where it goes. Null for any other field: a company's own may be a place for any reason.
 */
export const avalonPlaceHint = (
  field: Pick<AvalonEngineFormField, "name" | "type">,
  country: string | null | undefined,
): string | Msg | null => {
  const region = regionOf(country);
  if (region?.byState === undefined || region.tax === null) return null;
  if (field.type._tag !== "text" || field.type.as !== "place") return null;
  if (field.name === "place_of_supply")
    return msg`The state or country this client is in. If you charge ${{ tax: region.tax }}, this decides which kind. If they have a ${{ number: region.taxIdLabel }}, the state in it is used instead.`;
  return field.name === "bill_to_place"
    ? msg`The state or country the client is in. If you charge ${{ tax: region.tax }}, this decides which kind. Left empty, it comes from their tax number or their client page.`
    : null;
};
