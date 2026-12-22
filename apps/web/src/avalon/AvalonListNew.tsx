import {
  AVALON_LIST_NEW as COPY,
  AVALON_LIST_NEW_FIELD_TYPES,
  avalonListNewCheck,
  avalonListNewEmptyDraft,
  avalonListNewField,
  type AvalonListNewDraft,
  type AvalonListNewProblems,
} from "@t3tools/client-runtime/avalon/avalonListNew";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type { AvalonListId, AvalonListNewFieldType } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { avalonGroupFormAtom } from "./avalonGroupForm";
import { avalonLeadFormAtom } from "./avalonLeadForm";
import { avalonPeoplePickAtom } from "./avalonPeoplePickerState";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "./settings/AvalonSettingsControls";
import { useAvalonListNew } from "./useAvalonMoney";
import { useAvalonOwnerLevel } from "./useAvalonOwnerLevel";
import type { AvalonWorkTarget } from "./useAvalonWork";

/** Lists' New list: the button and its form. Opens the list it made. */
export function AvalonListNewButton(
  props: AvalonWorkTarget & { readonly onMade: (list: AvalonListId) => void },
) {
  const m = useMessages();
  const { allowed } = useAvalonListNew(props);
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          appAtomRegistry.set(avalonPeoplePickAtom, null);
          appAtomRegistry.set(avalonGroupFormAtom, null);
          appAtomRegistry.set(avalonLeadFormAtom, null);
          setOpen(true);
        }}
      >
        <PlusIcon />
        {m(COPY.newList)}
      </Button>
      {open ? <NewListDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function NewListDialog(
  props: AvalonWorkTarget & {
    readonly onMade: (list: AvalonListId) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { create } = useAvalonListNew(props);
  const ownerLevel = useAvalonOwnerLevel(props.environmentId);
  const fieldTypes = ownerLevel
    ? AVALON_LIST_NEW_FIELD_TYPES
    : AVALON_LIST_NEW_FIELD_TYPES.filter((type) => type !== "money");
  const [initial] = useState(avalonListNewEmptyDraft);
  const [draft, setDraft] = useState<AvalonListNewDraft>(initial);
  const [rows, setRows] = useState(0);
  const [problems, setProblems] = useState<AvalonListNewProblems>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const edit = (patch: Partial<AvalonListNewDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblems({});
  };
  const editField = (id: string, patch: Partial<AvalonListNewDraft["fields"][number]>) =>
    edit({
      fields: draft.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    });
  const addField = () => {
    edit({ fields: [...draft.fields, avalonListNewField(`field-${rows}`)] });
    setRows(rows + 1);
  };

  const submit = async () => {
    setProblem(null);
    const checked = avalonListNewCheck(props.orgId, draft, m);
    if (!checked.ok) return setProblems(checked.problems);
    setSaving(true);
    const outcome = await create(checked.input, m);
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    props.onClose();
    props.onMade(outcome.list.list);
  };

  const quiet = (text: string | undefined, help: string) =>
    text === undefined ? help : <span className="text-destructive-foreground">{text}</span>;
  const nameProblem = problems.name;

  return (
    <AvalonSettingsFormDialog
      title={m(COPY.title)}
      description={m(COPY.description)}
      submitLabel={m(COPY.submit)}
      busy={saving}
      problem={problem}
      typed={avalonFormTyped(initial, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <AvalonSettingsField
        name="name"
        label={m(COPY.name)}
        {...(nameProblem === undefined ? {} : { help: quiet(nameProblem, "") })}
      >
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.name}
            placeholder={m(COPY.namePlaceholder)}
            disabled={saving}
            autoComplete="off"
            autoFocus
            aria-invalid={problems.name !== undefined}
            onChange={(event) => edit({ name: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField
        name="fields"
        label={m(COPY.fields)}
        help={quiet(problems.fields, m(COPY.fieldsHelp))}
      >
        {(ids) => (
          <div aria-labelledby={ids.label} role="group" className="flex flex-col gap-3">
            {draft.fields.map((field) => {
              const fieldProblem = problems.field?.[field.id];
              return (
                <div key={field.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <Input
                      className="min-w-0 flex-1"
                      aria-label={m(COPY.fieldLabel)}
                      placeholder={m(COPY.fieldLabel)}
                      value={field.label}
                      disabled={saving}
                      autoComplete="off"
                      aria-invalid={fieldProblem !== undefined}
                      onChange={(event) => editField(field.id, { label: event.target.value })}
                    />
                    <Select
                      items={fieldTypes.map((type) => ({
                        value: type,
                        label: m(COPY.types[type]),
                      }))}
                      value={field.type}
                      onValueChange={(value) =>
                        editField(field.id, { type: value as AvalonListNewFieldType })
                      }
                    >
                      <SelectTrigger
                        className="w-32 shrink-0"
                        aria-label={m(COPY.fieldType)}
                        disabled={saving}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectPopup>
                        {fieldTypes.map((type) => (
                          <SelectItem key={type} value={type}>
                            {m(COPY.types[type])}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={m(COPY.removeField)}
                      disabled={saving}
                      onClick={() =>
                        edit({ fields: draft.fields.filter((one) => one.id !== field.id) })
                      }
                    >
                      <XIcon />
                    </Button>
                  </div>
                  {field.type === "choice" ? (
                    <Input
                      aria-label={m(COPY.choices)}
                      placeholder={m(COPY.choicesHelp)}
                      value={field.choices}
                      disabled={saving}
                      autoComplete="off"
                      onChange={(event) => editField(field.id, { choices: event.target.value })}
                    />
                  ) : null}
                  {fieldProblem === undefined ? null : (
                    <p className="text-xs text-destructive-foreground">{fieldProblem}</p>
                  )}
                </div>
              );
            })}
            <div>
              <Button size="xs" variant="outline" disabled={saving} onClick={addField}>
                <PlusIcon />
                {m(COPY.addField)}
              </Button>
            </div>
          </div>
        )}
      </AvalonSettingsField>
      <AvalonSettingsField
        name="categories"
        label={m(COPY.categories)}
        help={quiet(problems.categories, m(COPY.categoriesHelp))}
      >
        {(ids) => (
          <Input
            id={ids.control}
            value={draft.categories}
            disabled={saving}
            autoComplete="off"
            aria-invalid={problems.categories !== undefined}
            onChange={(event) => edit({ categories: event.target.value })}
          />
        )}
      </AvalonSettingsField>
      {ownerLevel ? (
        <div className="flex flex-col gap-0.5">
          <label className="flex min-h-9 items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={draft.amount}
              disabled={saving}
              onCheckedChange={(checked) => edit({ amount: checked === true })}
            />
            {m(COPY.amount)}
          </label>
          <p className="ps-6 text-xs text-muted-foreground">{m(COPY.amountHelp)}</p>
        </div>
      ) : null}
    </AvalonSettingsFormDialog>
  );
}
