import { useAtomValue } from "@effect/atom-react";
import { AskForm } from "./SpaceAskForm";
import {
  spaceEntryAction,
  spaceEntryAdds,
  type SpaceEntryAdd,
} from "@t3tools/client-runtime/avalon/avalonSpaceEntry";
import {
  AVALON_LISTS,
  AVALON_LISTS_PAGE,
  AVALON_YES_NO,
  avalonFieldCheck,
  avalonListFieldsForViewer,
  avalonListOpenToTeam,
  avalonListSend,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonPersonChoices } from "@t3tools/client-runtime/avalon/avalonMoneyForms";
import {
  AVALON_WORK_NO_DRAFT,
  avalonWorkAssignees,
  avalonWorkDraftCheck,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonFormTyped } from "@t3tools/client-runtime/avalon/avalonWorkForms";
import type {
  AvalonFieldValue,
  AvalonListDefinition,
  AvalonListId,
  AvalonRecordKey,
  AvalonSpacePage,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useState } from "react";

import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { avalonClient } from "../avalonClient";
import { AvalonCountryFirstField } from "../AvalonCountryFirst";
import { AvalonEntryPick } from "../AvalonWorkEntryEdit";
import { AvalonLoadFailed } from "../AvalonWorkParts";
import { AvalonSettingsField, AvalonSettingsFormDialog } from "../settings/AvalonSettingsControls";
import { avalonHostConnected } from "../useAvalonHost";
import { avalonListsOf, useAvalonLists } from "../useAvalonMoney";
import { useAvalonOwnerLevel, useAvalonPlaceReach } from "../useAvalonOwnerLevel";
import { useAvalonShell } from "../useAvalonShell";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "../useAvalonWork";
import type { Kit } from "./kit";

/**
 * The team lists `page` shows that this reader may add entries to (`spaceEntryAdds`), while the
 * client lets them add through Work at all.
 */
export function useSpaceEntryAdds(
  page: AvalonSpacePage | undefined,
  kit: Pick<Kit, "view" | "target" | "openKey" | "mayChange">,
): ReadonlyArray<SpaceEntryAdd> {
  const canCreate = useAtomValue(avalonClient.workCreate.permissionAtom(kit.target.environmentId));
  return canCreate
    ? spaceEntryAdds(page, kit.view, kit.openKey).filter(
        (add) => kit.mayChange !== false || !spaceEntryAction(kit.view, add.list, ""),
      )
    : [];
}

/**
 * Lists' own new entry form for one team list, from the list's definition as Lists reads it: its
 * title, notes and the fields this reader may fill. Work adds it under the person's own rules.
 */
export function SpaceEntryNewDialog(props: {
  readonly kit: Pick<Kit, "target"> | Kit;
  readonly list: AvalonListId;
  readonly onAdded: (key: AvalonRecordKey) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const kit = props.kit;
  if ("view" in kit) {
    const item = spaceEntryAction(kit.view, props.list, gt`Add entry`);
    if (item)
      return kit.mayChange === false || !kit.view.can.add.includes(item.list) ? null : (
        <AskForm
          key={kit.view.me + item.list}
          kit={kit}
          item={item}
          onAdded={props.onAdded}
          onDone={props.onClose}
        />
      );
  }
  return <WorkEntryDialog {...props} />;
}

function WorkEntryDialog(props: Parameters<typeof SpaceEntryNewDialog>[0]) {
  const gt = useGT();
  const m = useMessages();
  const { target } = props.kit;
  const lists = useAvalonLists(target, { enabled: true, archived: true });
  const shell = useAvalonShell(target.environmentId);
  const ownerLevel = useAvalonOwnerLevel(target.environmentId);
  const reach = useAvalonPlaceReach(target.environmentId);
  const money = ownerLevel || reach?.money === true;
  const def = avalonListsOf(lists).find((one) => one.list === props.list);
  const title = gt`Add entry`;
  const ready = lists.state._tag === "ready" && !lists.state.stale;
  if (ready && def !== undefined && def.archivedAt === null && avalonListOpenToTeam(def, shell))
    return (
      <EntryForm
        // A change in the definition or in what this reader may see starts a fresh form.
        key={`${def.list}:${def.rev}:${money}`}
        target={target}
        def={avalonListFieldsForViewer(def, money)}
        onAdded={props.onAdded}
        onClose={props.onClose}
      />
    );
  const failed = lists.state._tag === "failed" || (lists.state._tag === "ready" && !ready);
  return (
    <AvalonSettingsFormDialog
      title={title}
      submitLabel={gt`Add`}
      busy={false}
      notReady=""
      typed={false}
      onSubmit={() => undefined}
      onClose={props.onClose}
    >
      {failed ? (
        <AvalonLoadFailed
          what={AVALON_LISTS.loadFailed}
          cause={lists.state._tag === "failed" ? lists.state.cause : null}
          onRetry={lists.refresh}
        />
      ) : lists.state._tag === "loading" ? null : (
        <p className="text-sm text-muted-foreground">{m(AVALON_LISTS_PAGE.cannotAdd)}</p>
      )}
    </AvalonSettingsFormDialog>
  );
}

function EntryForm(props: {
  readonly target: AvalonWorkTarget;
  readonly def: AvalonListDefinition;
  readonly onAdded: (key: AvalonRecordKey) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { target, def } = props;
  const { environmentId, orgId } = target;
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const directory = useAvalonWorkDirectory(target, true);
  // One id for the form's life: trying again after a dropped answer never adds a second entry.
  const [clientRequestId] = useState(randomUUID);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Files and linked records use their own pickers on the saved entry.
  const editable = def.fields.filter(
    (field) => !field.retired && field.type !== "file" && field.type !== "link",
  );
  const assignees = avalonWorkAssignees({ ...directory, orgId, current: null });
  const people = [...assignees.people, ...assignees.leads]
    .filter(
      ({ principal }) =>
        principal._tag !== "person" || !directory.names.apart?.has(principal.personId),
    )
    .map(({ key, name }) => ({ value: key, label: name }));
  const save = async () => {
    if (saving) return;
    const checked = avalonWorkDraftCheck({ ...AVALON_WORK_NO_DRAFT, title, notes });
    if (!checked.ok) return setProblem(checked.problem);
    const fields: Record<string, AvalonFieldValue> = {};
    for (const field of editable) {
      const value = avalonFieldCheck(field, draft[field.key] ?? null, def.currency);
      if (!value.ok) return setProblem(value.problem);
      if (value.value !== null) fields[field.key] = value.value;
    }
    setSaving(true);
    setProblem(null);
    const outcome = await avalonListSend({
      online: () => avalonHostConnected(environmentId),
      send: () =>
        create({
          environmentId,
          input: { orgId, list: def.list, ...checked.input, fields, clientRequestId },
        }),
    });
    setSaving(false);
    if (!outcome.ok) return setProblem(outcome.problem);
    props.onAdded(outcome.value.key);
  };
  return (
    <AvalonSettingsFormDialog
      title={def.name}
      submitLabel={gt`Add`}
      busy={saving}
      notReady={title.trim() === "" ? "" : null}
      problem={problem}
      typed={avalonFormTyped({ title: "", notes: "", draft: {} }, { title, notes, draft })}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <AvalonSettingsField name="title" label={AVALON_LISTS.entry.title}>
        {(ids) => (
          <Input
            id={ids.control}
            value={title}
            disabled={saving}
            autoComplete="off"
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
        )}
      </AvalonSettingsField>
      <AvalonSettingsField name="notes" label={AVALON_LISTS.entry.notes}>
        {(ids) => (
          <Textarea
            id={ids.control}
            value={notes}
            disabled={saving}
            onChange={(event) => setNotes(event.target.value)}
          />
        )}
      </AvalonSettingsField>
      {editable.map((field) => {
        const value = draft[field.key] ?? null;
        const change = (next: string | null) =>
          setDraft((held) => ({ ...held, [field.key]: next }));
        const row = (
          <AvalonSettingsField key={field.key} name={field.key} label={field.label}>
            {(ids) => {
              if (field.type === "yesno" || field.type === "choice" || field.type === "person") {
                const choices =
                  field.type === "yesno"
                    ? AVALON_YES_NO
                    : field.type === "person"
                      ? avalonPersonChoices(field.key, people)
                      : (field.choices ?? []).map((choice) => ({ value: choice, label: choice }));
                return (
                  <div>
                    <AvalonEntryPick
                      label={field.label}
                      shown={choices.find((one) => one.value === value)?.label ?? null}
                      current={value}
                      choices={choices}
                      disabled={saving}
                      onPick={change}
                    />
                  </div>
                );
              }
              if (field.type === "date")
                return (
                  <Input
                    id={ids.control}
                    type="date"
                    value={value ?? ""}
                    disabled={saving}
                    onChange={(event) => change(event.target.value || null)}
                  />
                );
              if (field.type === "text")
                return (
                  <Textarea
                    id={ids.control}
                    value={value ?? ""}
                    disabled={saving}
                    onChange={(event) => change(event.target.value)}
                  />
                );
              return (
                <Input
                  id={ids.control}
                  value={value ?? ""}
                  inputMode="decimal"
                  autoComplete="off"
                  disabled={saving}
                  {...(field.type === "money"
                    ? { placeholder: AVALON_LISTS.entry.amountPlaceholder }
                    : {})}
                  onChange={(event) => change(event.target.value)}
                />
              );
            }}
          </AvalonSettingsField>
        );
        // Until the company has a country, an amount can't be read: the field asks for it instead.
        return field.type === "money" ? (
          <AvalonCountryFirstField
            key={field.key}
            environmentId={environmentId}
            label={field.label}
          >
            {row}
          </AvalonCountryFirstField>
        ) : (
          row
        );
      })}
    </AvalonSettingsFormDialog>
  );
}
