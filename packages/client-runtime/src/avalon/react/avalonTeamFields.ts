import {
  avalonSpaceIsBuiltin,
  type AvalonSpaceCustomField,
  type AvalonSpaceShapeInput,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { msg, type M } from "gt-i18n";
import { useState } from "react";

type Field = AvalonSpaceCustomField;
type Edit = NonNullable<AvalonSpaceShapeInput["field"]>;
type Draft =
  | {
      action: "add";
      list: Field["list"];
      label: string;
      kind: Extract<Edit, { _tag: "add" }>["kind"];
      choices: string;
    }
  | { action: "rename"; field: Field; label: string }
  | { action: "retire" | "restore"; field: Field };

const kinds = {
  text: msg("Text"),
  date: msg({ context: "a list field's type" })`Date`,
  choice: msg("Choice"),
  step: msg("Step"),
};
const titles = {
  add: msg("Add field"),
  rename: msg("Rename field"),
  retire: msg("Retire field"),
  restore: msg("Restore field"),
};

export const TEAM_FIELDS_COPY = {
  heading: msg("Fields and steps"),
  add: titles.add,
  rename: msg("Rename"),
  retire: msg("Retire"),
  restore: msg("Restore"),
  list: msg("List"),
  name: msg("Field name"),
  type: msg("Field type"),
  choices: msg("Choices, one per line"),
  step: msg("Mark this step To do or Done. It won’t change the record’s status."),
};

export function useTeamFields(
  view: AvalonSpaceView,
  rev: number | undefined,
  m: M,
  reset: () => void,
  save: (field: Edit) => void,
) {
  const [draft, setDraft] = useState<Draft | null>(null);
  if (!view.team?.edit) return null;
  const labels = {
    clients: view.space === "prospects" ? msg("Prospects") : msg("Clients"),
    deals: msg("Deals"),
    work: msg("Tasks"),
    projects: msg("Projects"),
    invoices: msg("Invoices"),
  };
  const available = view.lists.flatMap(({ list, fields }) =>
    avalonSpaceIsBuiltin(list) && fields.length > 1 ? [{ list, fields }] : [],
  );
  const first = available[0];
  if (!first) return null;
  const custom = (view.team.fields ?? []).filter((item) =>
    available.some((one) => one.list === item.list),
  );
  function begin(next: Draft | null) {
    reset();
    setDraft(next);
  }
  const menu = {
    add: () => begin({ action: "add", list: first.list, kind: "text", label: "", choices: "" }),
    items: custom.map((field) => ({
      name: field.name,
      label: field.label,
      detail: [
        m(labels[field.list]),
        m(kinds[field.format ?? field.kind]),
        ...(field.retired ? [m(msg("Retired"))] : []),
      ].join(" · "),
      rename: () => begin({ action: "rename", field, label: field.label }),
      retired: field.retired,
      toggle: () => begin({ action: field.retired ? "restore" : "retire", field }),
    })),
  };
  if (!draft) return { ...menu, form: null };
  const list = draft.action === "add" ? draft.list : draft.field.list;
  const source = available.find((one) => one.list === list);
  if (!source || (draft.action !== "add" && !custom.some((one) => one.name === draft.field.name)))
    return { ...menu, form: null };

  const label = "label" in draft ? draft.label.trim() : null;
  const choices =
    draft.action === "add" && draft.kind === "choice"
      ? draft.choices
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean)
      : undefined;
  const duplicate = (field: { name: string; label: string }) =>
    (draft.action === "add" || field.name !== draft.field.name) &&
    field.label.trim().toLowerCase() === label?.toLowerCase();
  let issue: string | null = null;
  if (view.team.rev !== rev) {
    issue = m(msg("The team layout changed. Reopen Team layout to review it before saving."));
  } else if (label && /\p{Cc}/u.test(label)) {
    issue = m(msg("Remove tabs and control characters from the field name."));
  } else if (
    label &&
    (source.fields.some(duplicate) ||
      custom.some((field) => field.list === list && duplicate(field)))
  ) {
    issue = m(msg("This list already has a field with that name."));
  } else if (choices) {
    if (choices.some((value) => value.length > 60 || /\p{Cc}/u.test(value))) {
      issue = m(msg("Use up to 60 characters per choice, without tabs or control characters."));
    } else if (
      choices.length < 2 ||
      choices.length > 30 ||
      new Set(choices.map((value) => value.toLowerCase())).size !== choices.length
    ) {
      issue = m(msg("Enter 2 to 30 different choices."));
    }
  }
  const valid =
    !issue && label !== "" && !(draft.action === "rename" && label === draft.field.label);
  const submit = () => {
    if (!valid) return;
    if (draft.action === "add")
      save({
        _tag: "add",
        list,
        kind: draft.kind,
        label: draft.label.trim(),
        ...(choices ? { choices } : {}),
      });
    else if (draft.action === "rename")
      save({ _tag: "rename", name: draft.field.name, label: draft.label.trim() });
    else save({ _tag: "retire", name: draft.field.name, retired: draft.action === "retire" });
  };
  return {
    ...menu,
    form: {
      title: m(titles[draft.action]),
      hint:
        draft.action === "retire"
          ? m(msg("This hides the field for everyone. Restore it to bring back its values."))
          : m(msg("Anyone who can see a record can see this field and its value.")),
      list: m(labels[list]),
      lists:
        draft.action === "add" && available.length > 1
          ? available.map((one) => ({
              label: m(labels[one.list]),
              selected: list === one.list,
              choose: () => begin({ ...draft, list: one.list }),
            }))
          : null,
      name:
        "label" in draft
          ? {
              value: draft.label,
              change: (value: string) => begin({ ...draft, label: value }),
            }
          : null,
      target: draft.action === "add" ? null : draft.field.label,
      kinds:
        draft.action === "add"
          ? (["text", "date", "choice", "step"] as const).map((kind) => ({
              label: m(kinds[kind]),
              selected: draft.kind === kind,
              choose: () => begin({ ...draft, kind }),
            }))
          : null,
      choices:
        draft.action === "add" && draft.kind === "choice"
          ? {
              value: draft.choices,
              change: (value: string) => begin({ ...draft, choices: value }),
            }
          : null,
      step: draft.action === "add" && draft.kind === "step",
      issue,
      valid,
      submit,
      cancel: () => begin(null),
    },
  };
}
