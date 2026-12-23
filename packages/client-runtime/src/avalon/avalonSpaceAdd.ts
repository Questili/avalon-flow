import {
  AvalonPartyCreateInput,
  AvalonRecordKey,
  isCalendarDay,
  type AvalonSpaceValue,
  type AvalonListDefinition,
  type AvalonListId,
  type AvalonShell,
  type AvalonSpaceActions,
  type AvalonSpaceField,
  avalonSpaceRegisterId,
  type AvalonSpaceValues,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { msg, type Msg } from "gt-i18n";
import { AVALON_LIST_DEFAULT_FILTER } from "./avalonLists.ts";
import type { AvalonListOpen } from "./avalonMoney.ts";
import { AVALON_QUOTES_LIST } from "./avalonMoneyAnswers.ts";
import { avalonMoneyTabs } from "./avalonMoneyHome.ts";
import { avalonSectionOn } from "./avalonShell.ts";
import { avalonSpaceOwnerOf } from "./avalonSpaceDisplay.ts";
import { avalonSpaceMoney, type SpaceFiles } from "./avalonSpaceFields.ts";
import { spaceEntryForm, spaceEntryAction } from "./avalonSpaceEntry.ts";
import { AVALON_WORK_FORM_LIMITS } from "./avalonWorkForms.ts";

type Item = AvalonSpaceActions["items"][number];
type Option = { readonly id: string; readonly name: string };

export interface SpaceAddQuestion {
  readonly name: string;
  readonly label: string;
  readonly kind: AvalonSpaceField["kind"];
  readonly field: AvalonSpaceField;
  /** A choice's values, or the people a client can be handed to. */
  readonly options: ReadonlyArray<Option> | undefined;
  readonly multiline: boolean;
  readonly max: number;
  readonly required: boolean;
  readonly valid: (value: string) => boolean;
}

export type SpaceAddPlan =
  | { readonly _tag: "entry"; readonly list: AvalonListId }
  | { readonly _tag: "deal" }
  | {
      readonly _tag: "ask";
      readonly ask: ReadonlyArray<SpaceAddQuestion>;
      readonly fixed: ReadonlyArray<{ readonly field: AvalonSpaceField; readonly value: string }>;
    }
  | { readonly _tag: "refused"; readonly why: string | Msg };

const AVALON_SPACE_ADD_COPY = {
  repeats: (field: string) => msg`This action asks for ${{ field }} twice, so it can't run.`,
  askedAndSet: (field: string) =>
    msg`This action both asks for ${{ field }} and fills it in, so it can't run.`,
  noTitle: msg("This action never asks for a name, so it can't add anything."),
  askState: msg("New entries start with the list's own status, so this action can't ask for one."),
  field: (field: string) => msg`${{ field }} can't be filled in when adding from this space.`,
  preset: (field: string) => msg`This action sets ${{ field }} to a value the list doesn't accept.`,
  dealPreset: msg("A new deal opens the deal form, which can't take this action's preset values."),
  dealAsk: (field: string) =>
    msg`The deal form doesn't ask for ${{ field }}, so this action can't run.`,
  list: msg("Entries in this list can't be added from a space."),
};

/** The questions Deals' own new-deal form asks on both web and phone. */
const DEAL_FORM = new Set(["title", "party", "stage", "value", "expected"]);
const CLIENT_KINDS = new Set(["prospect", "client", "vendor"]);
/** A list entry's text field, as Work stores it. */
const ENTRY_TEXT_MAX = 500;
const isNumber = (value: string) =>
  /^-?\d{1,15}(?:\.\d{1,6})?$/.test(value) && Number.isFinite(Number(value));
const clientText = {
  title: {
    valid: Schema.is(AvalonPartyCreateInput.fields.name),
    max: AVALON_WORK_FORM_LIMITS.name,
  },
  source: { valid: Schema.is(AvalonPartyCreateInput.fields.source), max: 120 },
  notes: {
    valid: Schema.is(AvalonPartyCreateInput.fields.notes),
    max: AVALON_WORK_FORM_LIMITS.notes,
  },
};
const fits = (max: number) => (value: string) => value.trim() !== "" && value.length <= max;

/** How `field` is filled in on a new entry of `list`, or null when the host's writer refuses it. */
function questionOf(
  view: Pick<AvalonSpaceView, "people">,
  list: "clients" | "register",
  field: AvalonSpaceField,
): Omit<SpaceAddQuestion, "required"> | null {
  if (!field.writes) return null;
  const base = { field, name: field.name, label: field.label, multiline: field.multiline === true };
  if (list === "clients") {
    if (field.kind === "person" && field.name === "owner") {
      const options = view.people.filter((person) => avalonSpaceOwnerOf(person.id) !== null);
      const ids = new Set(options.map((person) => person.id));
      return { ...base, kind: "choice", options, max: 120, valid: (value) => ids.has(value) };
    }
    if (field.kind !== "text" || !Object.hasOwn(clientText, field.name)) return null;
    const text = clientText[field.name as keyof typeof clientText];
    return { ...base, kind: "text", options: undefined, ...text };
  }
  if (
    field.kind === "date" ||
    field.kind === "money" ||
    field.kind === "link" ||
    field.attachment
  ) {
    if (field.kind === "link" && !field.to) return null;
    return {
      ...base,
      kind: field.kind,
      options: undefined,
      max: 120,
      valid:
        field.kind === "date"
          ? isCalendarDay
          : field.kind === "link"
            ? Schema.is(AvalonRecordKey)
            : fits(120),
    };
  }
  if (field.kind === "choice" || field.kind === "person") {
    const options =
      field.kind === "person"
        ? view.people.filter((one) => avalonSpaceOwnerOf(one.id) !== null)
        : (field.options ?? []);
    const ids = new Set(options.map((option) => option.id));
    return {
      ...base,
      kind: "choice",
      options,
      max: 120,
      valid: (value) => ids.has(value),
    };
  }
  if (field.kind === "number")
    return { ...base, kind: "number", options: undefined, max: 23, valid: isNumber };
  if (field.kind !== "text") return null;
  const max = field.name === "title" ? AVALON_WORK_FORM_LIMITS.name : ENTRY_TEXT_MAX;
  return { ...base, kind: "text", options: undefined, max, valid: fits(max) };
}

/**
 * How a space's add action runs here: a list's own entry form, Deals' own form, a short form of its
 * questions with its presets, or refused with the reason. An action runs as defined or not at all:
 * a question or preset the host would drop or refuse refuses the whole action before anyone types.
 */
export function spaceAddPlan(
  view: Pick<AvalonSpaceView, "lists" | "people">,
  item: Item,
): SpaceAddPlan {
  const entry = spaceEntryForm(item);
  if (entry !== null) {
    const form = spaceEntryAction(view, entry, item.label);
    if (!form) return { _tag: "entry", list: entry };
    item = form;
  }
  const refused = (why: string | Msg) => ({ _tag: "refused", why }) as const;
  const register = avalonSpaceRegisterId(item.list) !== null;
  if (!register && item.list !== "clients" && item.list !== "deals")
    return refused(AVALON_SPACE_ADD_COPY.list);
  const fields = view.lists.find((one) => one.list === item.list)?.fields ?? [];
  const labelOf = (name: string) => fields.find((one) => one.name === name)?.label ?? name;
  const set = item.set ?? {};
  const twice = item.ask.find((name, index) => item.ask.indexOf(name) !== index);
  if (twice !== undefined) return refused(AVALON_SPACE_ADD_COPY.repeats(labelOf(twice)));
  const both = item.ask.find((name) => Object.hasOwn(set, name));
  if (both !== undefined) return refused(AVALON_SPACE_ADD_COPY.askedAndSet(labelOf(both)));
  if (item.list === "deals") {
    if (Object.keys(set).length > 0) return refused(AVALON_SPACE_ADD_COPY.dealPreset);
    const other = item.ask.find((name) => !DEAL_FORM.has(name));
    return other === undefined
      ? { _tag: "deal" }
      : refused(AVALON_SPACE_ADD_COPY.dealAsk(labelOf(other)));
  }
  if (!item.ask.includes("title") && !set.title) return refused(AVALON_SPACE_ADD_COPY.noTitle);
  const kindOf = register ? "register" : "clients";
  const ask: SpaceAddQuestion[] = [];
  for (const [index, name] of item.ask.entries()) {
    if (register && name === "state") return refused(AVALON_SPACE_ADD_COPY.askState);
    const field = fields.find((one) => one.name === name);
    const question = field && questionOf(view, kindOf, field);
    if (!question) return refused(AVALON_SPACE_ADD_COPY.field(labelOf(name)));
    ask.push({ ...question, required: index === 0 || name === "title" });
  }
  const fixed = [];
  for (const [name, value] of Object.entries(set)) {
    if (!register && name === "kind") {
      if (!CLIENT_KINDS.has(value)) return refused(AVALON_SPACE_ADD_COPY.preset(labelOf(name)));
      continue;
    }
    const field = fields.find((one) => one.name === name);
    const question = field && questionOf(view, kindOf, field);
    if (!field || !question) return refused(AVALON_SPACE_ADD_COPY.field(labelOf(name)));
    if (field.attachment || field.kind === "money" || !question.valid(value))
      return refused(AVALON_SPACE_ADD_COPY.preset(labelOf(name)));
    fixed.push({ field, value });
  }
  return { _tag: "ask", ask, fixed };
}

/**
 * The values an asked action sends: its presets and every answer, trimmed, an unanswered optional
 * one as null. Null while a required answer is missing or any answer doesn't fit.
 */
export function spaceAddValues(
  item: Item,
  ask: ReadonlyArray<SpaceAddQuestion>,
  answers: Readonly<Record<string, string | undefined>>,
  currency?: string,
  files: SpaceFiles = {},
): AvalonSpaceValues | null {
  const values: Record<string, AvalonSpaceValue> = { ...item.set };
  for (const question of ask) {
    if (question.field.attachment) {
      if (question.required && !files[question.name]?.length) return null;
      continue;
    }
    const value = answers[question.name]?.trim() || null;
    if (
      value === null &&
      !question.required &&
      avalonSpaceRegisterId(item.list) !== null &&
      ["owner", "category", "amount", "date", "due"].includes(question.name)
    )
      continue;
    if (value && question.kind === "money") {
      const money = avalonSpaceMoney(value, currency);
      if (!money) return null;
      values[question.name] = money;
      continue;
    }
    if (value === null ? question.required : !question.valid(value)) return null;
    values[question.name] = value;
  }
  return values;
}

/** Whether this viewer may run a space action item on this surface. */
export function avalonSpaceActionAllowed(
  item: Item,
  view: Pick<AvalonSpaceView, "lists" | "can">,
  can: { readonly deal: boolean; readonly entry: boolean; readonly change: boolean },
): boolean {
  if (!view.can.add.includes(item.list)) return false;
  if (item.list === "deals") return can.deal;
  if (avalonSpaceRegisterId(item.list) === null) return can.change;
  const entry = spaceEntryForm(item);
  return (
    can.entry &&
    (can.change || (entry !== null && spaceEntryAction(view, entry, item.label) === null))
  );
}

export type AvalonSpaceMoneyPageCommand =
  | "moneyDates"
  | "moneySubscriptions"
  | "moneyBills"
  | "moneyMonth"
  | "moneyOutlook"
  | "moneyReports"
  | "moneyInvoices"
  | "moneyQuotes"
  | "moneyGoals";

export type AvalonSpaceMoneyPageTarget =
  | {
      readonly kind: "page";
      readonly command: Exclude<AvalonSpaceMoneyPageCommand, "moneyInvoices" | "moneyQuotes">;
    }
  | { readonly kind: "list"; readonly open: AvalonListOpen };

/** Resolves a Space Money navigation command to its gated target, or null when suppressed. */
export function avalonSpaceMoneyPageTarget(input: {
  readonly command: AvalonSpaceMoneyPageCommand;
  readonly ownerLevel: boolean;
  readonly countryNeeded?: boolean | undefined;
  readonly shell: AvalonShell | null | undefined;
  readonly canDates?: boolean | undefined;
  readonly canReadBills?: boolean | undefined;
  readonly lists?: ReadonlyArray<AvalonListDefinition> | undefined;
  readonly goals?:
    | { readonly ready: boolean; readonly count: number; readonly canSave: boolean }
    | undefined;
}): AvalonSpaceMoneyPageTarget | null {
  if (!input.ownerLevel) return null;
  const { command } = input;
  if (command === "moneyDates") return input.canDates ? { kind: "page", command } : null;
  if (input.countryNeeded === true) return null;
  if (command === "moneyBills") return input.canReadBills ? { kind: "page", command } : null;
  if (command === "moneyGoals")
    return input.goals?.ready && (input.goals.count > 0 || input.goals.canSave)
      ? { kind: "page", command }
      : null;
  if (command === "moneyInvoices") {
    const open = avalonMoneyTabs(input.lists ?? [], avalonSectionOn(input.shell, "invoices")).find(
      (tab) => tab.id === "invoices",
    )?.open;
    return open ? { kind: "list", open } : null;
  }
  if (command === "moneyQuotes") {
    return avalonSectionOn(input.shell, "invoices") &&
      (input.lists ?? []).some((one) => one.list === AVALON_QUOTES_LIST)
      ? { kind: "list", open: { list: AVALON_QUOTES_LIST, filter: AVALON_LIST_DEFAULT_FILTER } }
      : null;
  }
  return { kind: "page", command };
}
