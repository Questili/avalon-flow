import {
  AvalonListNewFieldType,
  type AvalonListDefineInput,
  type AvalonListNewFieldType as FieldType,
  type AvalonOrgId,
} from "@t3tools/contracts";
import { mSource, msg, type M } from "gt-i18n";

import { AVALON_LIST_ACCEPT } from "./avalonLists.ts";

/**
 * New list: a name, typed fields and categories, as an agent's `list_define` names them. The host
 * makes it at once (the owner level's tap is the agreement) and its sentence is shown when it
 * refuses: a taken name or one of Avalon Flow's own lists.
 */

/** The host's own limits (`AvalonListDefineInput`). */
const MAX_LABEL = 60;
const MAX_FIELDS = 20;
const MAX_CHOICES = 30;
const MAX_CATEGORIES = 30;

export const AVALON_LIST_NEW_FIELD_TYPES: ReadonlyArray<FieldType> =
  AvalonListNewFieldType.literals;

export const AVALON_LIST_NEW = {
  newList: msg("New list"),
  title: msg("New list"),
  description: msg(
    "Keep track of anything with a name and a few details. It shows here under Lists, and agents can add to it.",
  ),
  submit: msg("Create list"),
  create: msg({ context: "button, makes the new list" })`Create`,
  discardTitle: msg("Discard this list?"),
  keepEditing: msg("Keep editing"),
  discard: msg({ context: "button, throws away an unsaved form" })`Discard`,
  failed: msg("Couldn't create this list."),
  name: msg("Name"),
  namePlaceholder: msg("Leave requests"),
  fields: msg("Fields"),
  fieldsHelp: msg("Each entry has a title, a state and a date already; add what else it keeps."),
  fieldLabel: msg("Field name"),
  fieldType: msg("Type"),
  choices: msg("Choices"),
  choicesHelp: msg("Separated by commas."),
  addField: msg("Add field"),
  removeField: msg("Remove field"),
  categories: msg("Categories"),
  categoriesHelp: msg("Optional, separated by commas."),
  amount: msg("Entries carry an amount"),
  amountHelp: msg("Adds a total, in the company's currency."),
  types: {
    text: msg({ context: "a list field's type" })`Text`,
    number: msg({ context: "a list field's type" })`Number`,
    date: msg({ context: "a list field's type" })`Date`,
    yesno: msg({ context: "a list field's type" })`Yes or no`,
    choice: msg({ context: "a list field's type" })`Choice`,
    person: msg({ context: "a list field's type" })`Person`,
    money: msg({ context: "a list field's type" })`Money`,
    file: msg({ context: "a list field's type" })`File`,
  } satisfies Record<FieldType, unknown>,
  problems: {
    name: msg("Give the list a name with letters in it."),
    tooLong: msg("Keep names under 60 characters."),
    fieldLabel: msg("Name this field with letters in it."),
    sameField: msg("Two fields have this name."),
    choices: msg("A choice field needs its choices."),
    tooManyChoices: msg("Up to 30 choices."),
    tooManyFields: msg("Up to 20 fields."),
    tooManyCategories: msg("Up to 30 categories."),
  },
} as const;

export interface AvalonListNewField {
  /** The form's own handle for the row, never sent. */
  readonly id: string;
  readonly label: string;
  readonly type: FieldType;
  /** A choice field's choices as typed, separated by commas. */
  readonly choices: string;
}

export interface AvalonListNewDraft {
  readonly name: string;
  readonly fields: ReadonlyArray<AvalonListNewField>;
  /** Separated by commas. */
  readonly categories: string;
  readonly amount: boolean;
}

export type AvalonListNewProblems = {
  readonly name?: string;
  readonly categories?: string;
  readonly fields?: string;
  /** By the field row's `id`. */
  readonly field?: Readonly<Record<string, string>>;
};

export const avalonListNewEmptyDraft = (): AvalonListNewDraft => ({
  name: "",
  fields: [],
  categories: "",
  amount: false,
});

export const avalonListNewField = (id: string): AvalonListNewField => ({
  id,
  label: "",
  type: "text",
  choices: "",
});

const LETTER = /\p{L}/u;
const items = (typed: string) => [
  ...new Set(
    typed
      .split(",")
      .map((one) => one.trim())
      .filter((one) => one !== ""),
  ),
];
/** The same words in any case are one field to the host. */
const sameKey = (label: string) => label.toLowerCase().split(/\s+/u).join(" ");

/**
 * The form as the host takes it, or each part's problem. Only the shapes are checked here; the
 * host's own checks answer the rest. A field row left with no name is dropped.
 */
export function avalonListNewCheck(
  orgId: AvalonOrgId,
  draft: AvalonListNewDraft,
  resolve: M = mSource,
):
  | { readonly ok: true; readonly input: AvalonListDefineInput }
  | { readonly ok: false; readonly problems: AvalonListNewProblems } {
  const copy = AVALON_LIST_NEW.problems;
  const problems: {
    name?: string;
    categories?: string;
    fields?: string;
    field?: Record<string, string>;
  } = {};
  const fieldProblem = (id: string, text: string) => {
    problems.field = { ...problems.field, [id]: text };
  };

  const name = draft.name.trim();
  if (!LETTER.test(name)) problems.name = resolve(copy.name);
  else if (name.length > MAX_LABEL) problems.name = resolve(copy.tooLong);

  const named = draft.fields.filter((field) => field.label.trim() !== "");
  if (named.length > MAX_FIELDS) problems.fields = resolve(copy.tooManyFields);
  const seen = new Set<string>();
  const fields: Array<AvalonListDefineInput["fields"][number]> = [];
  for (const field of named) {
    const label = field.label.trim();
    const key = sameKey(label);
    if (!LETTER.test(label)) fieldProblem(field.id, resolve(copy.fieldLabel));
    else if (label.length > MAX_LABEL) fieldProblem(field.id, resolve(copy.tooLong));
    else if (seen.has(key)) fieldProblem(field.id, resolve(copy.sameField));
    seen.add(key);
    if (field.type !== "choice") {
      fields.push({ label, type: field.type });
      continue;
    }
    const choices = items(field.choices);
    if (choices.length === 0) fieldProblem(field.id, resolve(copy.choices));
    else if (choices.length > MAX_CHOICES) fieldProblem(field.id, resolve(copy.tooManyChoices));
    else if (choices.some((one) => one.length > MAX_LABEL))
      fieldProblem(field.id, resolve(copy.tooLong));
    fields.push({ label, type: "choice", choices });
  }

  const categories = items(draft.categories);
  if (categories.length > MAX_CATEGORIES) problems.categories = resolve(copy.tooManyCategories);
  else if (categories.some((one) => one.length > MAX_LABEL))
    problems.categories = resolve(copy.tooLong);

  if (Object.keys(problems).length > 0) return { ok: false, problems };
  return {
    ok: true,
    input: {
      orgId,
      name,
      fields,
      ...(categories.length === 0 ? {} : { categories }),
      ...(draft.amount ? { amount: true } : {}),
      accept: [...AVALON_LIST_ACCEPT],
    },
  };
}
