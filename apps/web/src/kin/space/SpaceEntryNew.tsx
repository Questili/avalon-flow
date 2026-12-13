import { useAtomValue } from "@effect/atom-react";
import { spaceEntryAdds, type SpaceEntryAdd } from "@t3tools/client-runtime/kin/kinSpaceEntry";
import {
  KIN_LISTS,
  KIN_LISTS_PAGE,
  KIN_YES_NO,
  kinFieldCheck,
  kinListFieldsForViewer,
  kinListOpenToTeam,
  kinListSend,
} from "@t3tools/client-runtime/kin/kinLists";
import { kinPersonChoices } from "@t3tools/client-runtime/kin/kinMoneyForms";
import {
  KIN_WORK_NO_DRAFT,
  kinWorkAssignees,
  kinWorkDraftCheck,
} from "@t3tools/client-runtime/kin/kinWork";
import { kinFormTyped } from "@t3tools/client-runtime/kin/kinWorkForms";
import type {
  KinFieldValue,
  KinListDefinition,
  KinListId,
  KinRecordKey,
  KinSpacePage,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import { kinClient } from "../kinClient";
import { KinCountryFirstField } from "../KinCountryFirst";
import { KinEntryPick } from "../KinWorkEntryEdit";
import { KinLoadFailed } from "../KinWorkParts";
import { KinSettingsField, KinSettingsFormDialog } from "../settings/KinSettingsControls";
import { kinHostConnected } from "../useKinHost";
import { kinListsOf, useKinLists } from "../useKinMoney";
import { useKinOwnerLevel, useKinPlaceReach } from "../useKinOwnerLevel";
import { useKinShell } from "../useKinShell";
import { useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";
import type { Kit } from "./kit";
import { CompactTip } from "./SpaceDeal";

/**
 * The team lists `page` shows that this reader may add entries to (`spaceEntryAdds`), while the
 * client lets them add through Work at all.
 */
export function useSpaceEntryAdds(
  page: KinSpacePage | undefined,
  kit: Pick<Kit, "view" | "target" | "openKey">,
): ReadonlyArray<SpaceEntryAdd> {
  const canCreate = useAtomValue(kinClient.workCreate.permissionAtom(kit.target.environmentId));
  return canCreate ? spaceEntryAdds(page, kit.view, kit.openKey) : [];
}

/** The header's Add entry: one button, or a menu of the page's team lists when it shows several. */
export function SpaceEntryAddButton(props: {
  readonly kit: Kit;
  readonly adds: ReadonlyArray<SpaceEntryAdd>;
  readonly primary: boolean;
}) {
  const gt = useGT();
  const [adding, setAdding] = useState<SpaceEntryAdd | null>(null);
  const label = gt`Add entry`;
  const only = props.adds.length === 1 ? props.adds[0]! : null;
  if (props.adds.length === 0) return null;
  const variant = props.primary ? "default" : "outline";
  return (
    <>
      {only ? (
        <CompactTip label={label} compact={!props.primary}>
          <Button
            size="sm"
            variant={variant}
            aria-label={props.primary ? undefined : label}
            onClick={() => setAdding(only)}
          >
            <PlusIcon />
            <span className={props.primary ? undefined : "max-sm:hidden"}>{label}</span>
          </Button>
        </CompactTip>
      ) : (
        <Menu>
          <MenuTrigger render={<Button size="sm" variant={variant} />}>
            <PlusIcon />
            <span className="max-sm:hidden">{label}</span>
            <ChevronDownIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {props.adds.map((add) => (
              <MenuItem key={add.list} onClick={() => setAdding(add)}>
                {add.title ?? add.list}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}
      {adding ? (
        <SpaceEntryNewDialog
          kit={props.kit}
          list={adding.list}
          onClose={() => setAdding(null)}
          onAdded={(key) => {
            setAdding(null);
            if (adding.opens !== null) props.kit.open(adding.opens, key);
          }}
        />
      ) : null}
    </>
  );
}

/**
 * Lists' own new entry form for one team list, from the list's definition as Lists reads it: its
 * title, notes and the fields this reader may fill. Work adds it under the person's own rules.
 */
export function SpaceEntryNewDialog(props: {
  readonly kit: Pick<Kit, "target">;
  readonly list: KinListId;
  readonly onAdded: (key: KinRecordKey) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { target } = props.kit;
  const lists = useKinLists(target, { enabled: true, archived: true });
  const shell = useKinShell(target.environmentId);
  const ownerLevel = useKinOwnerLevel(target.environmentId);
  const reach = useKinPlaceReach(target.environmentId);
  const money = ownerLevel || reach?.money === true;
  const def = kinListsOf(lists).find((one) => one.list === props.list);
  const title = gt`Add entry`;
  const ready = lists.state._tag === "ready" && !lists.state.stale;
  if (ready && def !== undefined && def.archivedAt === null && kinListOpenToTeam(def, shell))
    return (
      <EntryForm
        // A change in the definition or in what this reader may see starts a fresh form.
        key={`${def.list}:${def.rev}:${money}`}
        target={target}
        def={kinListFieldsForViewer(def, money)}
        onAdded={props.onAdded}
        onClose={props.onClose}
      />
    );
  const failed = lists.state._tag === "failed" || (lists.state._tag === "ready" && !ready);
  return (
    <KinSettingsFormDialog
      title={title}
      submitLabel={gt`Add`}
      busy={false}
      notReady=""
      typed={false}
      onSubmit={() => undefined}
      onClose={props.onClose}
    >
      {failed ? (
        <KinLoadFailed
          what={KIN_LISTS.loadFailed}
          cause={lists.state._tag === "failed" ? lists.state.cause : null}
          onRetry={lists.refresh}
        />
      ) : lists.state._tag === "loading" ? null : (
        <p className="text-sm text-muted-foreground">{m(KIN_LISTS_PAGE.cannotAdd)}</p>
      )}
    </KinSettingsFormDialog>
  );
}

function EntryForm(props: {
  readonly target: KinWorkTarget;
  readonly def: KinListDefinition;
  readonly onAdded: (key: KinRecordKey) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { target, def } = props;
  const { environmentId, orgId } = target;
  const create = useAtomCommand(kinClient.workCreate, { reportFailure: false });
  const directory = useKinWorkDirectory(target, true);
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
  const assignees = kinWorkAssignees({ ...directory, orgId, current: null });
  const people = [...assignees.people, ...assignees.leads]
    .filter(
      ({ principal }) =>
        principal._tag !== "person" || !directory.names.apart?.has(principal.personId),
    )
    .map(({ key, name }) => ({ value: key, label: name }));
  const save = async () => {
    if (saving) return;
    const checked = kinWorkDraftCheck({ ...KIN_WORK_NO_DRAFT, title, notes });
    if (!checked.ok) return setProblem(checked.problem);
    const fields: Record<string, KinFieldValue> = {};
    for (const field of editable) {
      const value = kinFieldCheck(field, draft[field.key] ?? null, def.currency);
      if (!value.ok) return setProblem(value.problem);
      if (value.value !== null) fields[field.key] = value.value;
    }
    setSaving(true);
    setProblem(null);
    const outcome = await kinListSend({
      online: () => kinHostConnected(environmentId),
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
    <KinSettingsFormDialog
      title={def.name}
      submitLabel={gt`Add`}
      busy={saving}
      notReady={title.trim() === "" ? "" : null}
      problem={problem}
      typed={kinFormTyped({ title: "", notes: "", draft: {} }, { title, notes, draft })}
      onSubmit={() => void save()}
      onClose={props.onClose}
    >
      <KinSettingsField name="title" label={KIN_LISTS.entry.title}>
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
      </KinSettingsField>
      <KinSettingsField name="notes" label={KIN_LISTS.entry.notes}>
        {(ids) => (
          <Textarea
            id={ids.control}
            value={notes}
            disabled={saving}
            onChange={(event) => setNotes(event.target.value)}
          />
        )}
      </KinSettingsField>
      {editable.map((field) => {
        const value = draft[field.key] ?? null;
        const change = (next: string | null) =>
          setDraft((held) => ({ ...held, [field.key]: next }));
        const row = (
          <KinSettingsField key={field.key} name={field.key} label={field.label}>
            {(ids) => {
              if (field.type === "yesno" || field.type === "choice" || field.type === "person") {
                const choices =
                  field.type === "yesno"
                    ? KIN_YES_NO
                    : field.type === "person"
                      ? kinPersonChoices(field.key, people)
                      : (field.choices ?? []).map((choice) => ({ value: choice, label: choice }));
                return (
                  <div>
                    <KinEntryPick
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
                    ? { placeholder: KIN_LISTS.entry.amountPlaceholder }
                    : {})}
                  onChange={(event) => change(event.target.value)}
                />
              );
            }}
          </KinSettingsField>
        );
        // Until the company has a country, an amount can't be read: the field asks for it instead.
        return field.type === "money" ? (
          <KinCountryFirstField key={field.key} environmentId={environmentId} label={field.label}>
            {row}
          </KinCountryFirstField>
        ) : (
          row
        );
      })}
    </KinSettingsFormDialog>
  );
}
