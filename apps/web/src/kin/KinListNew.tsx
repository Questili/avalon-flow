import {
  KIN_LIST_NEW as COPY,
  KIN_LIST_NEW_FIELD_TYPES,
  kinListNewCheck,
  kinListNewEmptyDraft,
  kinListNewField,
  type KinListNewDraft,
  type KinListNewProblems,
} from "@t3tools/client-runtime/kin/kinListNew";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import type { KinListId, KinListNewFieldType } from "@t3tools/contracts";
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
import { kinGroupFormAtom } from "./kinGroupForm";
import { kinLeadFormAtom } from "./kinLeadForm";
import { kinPeoplePickAtom } from "./kinPeoplePickerState";
import { KinSettingsField, KinSettingsFormDialog } from "./settings/KinSettingsControls";
import { useKinListNew } from "./useKinMoney";
import { useKinOwnerLevel } from "./useKinOwnerLevel";
import type { KinWorkTarget } from "./useKinWork";

/** Lists' New list: the button and its form. Opens the list it made. */
export function KinListNewButton(
  props: KinWorkTarget & { readonly onMade: (list: KinListId) => void },
) {
  const m = useMessages();
  const { allowed } = useKinListNew(props);
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return (
    <>
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          appAtomRegistry.set(kinPeoplePickAtom, null);
          appAtomRegistry.set(kinGroupFormAtom, null);
          appAtomRegistry.set(kinLeadFormAtom, null);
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
  props: KinWorkTarget & {
    readonly onMade: (list: KinListId) => void;
    readonly onClose: () => void;
  },
) {
  const m = useMessages();
  const { create } = useKinListNew(props);
  const ownerLevel = useKinOwnerLevel(props.environmentId);
  const fieldTypes = ownerLevel
    ? KIN_LIST_NEW_FIELD_TYPES
    : KIN_LIST_NEW_FIELD_TYPES.filter((type) => type !== "money");
  const [initial] = useState(kinListNewEmptyDraft);
  const [draft, setDraft] = useState<KinListNewDraft>(initial);
  const [rows, setRows] = useState(0);
  const [problems, setProblems] = useState<KinListNewProblems>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const edit = (patch: Partial<KinListNewDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setProblems({});
  };
  const editField = (id: string, patch: Partial<KinListNewDraft["fields"][number]>) =>
    edit({
      fields: draft.fields.map((field) => (field.id === id ? { ...field, ...patch } : field)),
    });
  const addField = () => {
    edit({ fields: [...draft.fields, kinListNewField(`field-${rows}`)] });
    setRows(rows + 1);
  };

  const submit = async () => {
    setProblem(null);
    const checked = kinListNewCheck(props.orgId, draft, m);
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
    <KinSettingsFormDialog
      title={m(COPY.title)}
      description={m(COPY.description)}
      submitLabel={m(COPY.submit)}
      busy={saving}
      problem={problem}
      typed={kinFormTyped(initial, draft)}
      onSubmit={() => void submit()}
      onClose={props.onClose}
    >
      <KinSettingsField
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
      </KinSettingsField>
      <KinSettingsField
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
                        editField(field.id, { type: value as KinListNewFieldType })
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
      </KinSettingsField>
      <KinSettingsField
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
      </KinSettingsField>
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
    </KinSettingsFormDialog>
  );
}
