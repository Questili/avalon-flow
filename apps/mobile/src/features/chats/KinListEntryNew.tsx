import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useKinListViewer } from "./state/kinChatOnly";
import { kinViewerReachKey } from "@t3tools/client-runtime/kin/kinJoin";
import {
  KIN_LISTS,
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
import {
  kinOwnerLevel,
  type KinFieldValue,
  type KinListDefinition,
  type KinListId,
} from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { useState } from "react";

import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { KinCountryFirstField } from "./components/KinCountryFirst";
import { KinDayField } from "./components/KinDayField";
import { KinListPickRow } from "./components/KinListPickRow";
import { KinLoadFailed } from "./components/KinLoadFailed";
import {
  KinGateView,
  KinWorkFrame,
  KinWorkTextField,
  useKinAskBeforeDiscard,
} from "./components/KinWorkPieces";
import { kinClient } from "./state/kinClient";
import { kinHostConnected, useKinGate } from "./state/useKinHost";
import { kinListsOf, useKinLists } from "./state/useKinMoney";
import { useKinWorkDirectory, type KinWorkTarget } from "./state/useKinWork";

type Params = Pick<KinWorkTarget, "environmentId" | "orgId"> & { readonly list: KinListId };

export function KinListEntryNewScreen({ route }: StaticScreenProps<Params>) {
  const m = useMessages();
  const navigation = useNavigation();
  const target = route.params;
  const { environmentId, orgId, list } = target;
  const gate = useKinGate(kinClient.workCreate.permissionStateAtom(environmentId), environmentId);
  const me = useKinListViewer(environmentId, orgId);
  const lists = useKinLists(target, { enabled: gate === null, archived: true });
  const def = kinListsOf(lists).find((one) => one.list === list);
  const title = m(msg("Add entry"));
  const close = () => navigation.goBack();
  if (
    gate !== null ||
    lists.state._tag !== "ready" ||
    lists.state.stale ||
    me === null ||
    def === undefined ||
    def.archivedAt !== null ||
    !kinListOpenToTeam(def, me.shell)
  ) {
    return (
      <KinWorkFrame title={title} onClose={close}>
        {gate === null &&
        (lists.state._tag === "failed" || (lists.state._tag === "ready" && lists.state.stale)) ? (
          <KinLoadFailed
            title={KIN_LISTS.loadFailed}
            cause={lists.state._tag === "failed" ? lists.state.cause : null}
            onRetry={lists.refresh}
          />
        ) : (
          <KinGateView
            gate={gate ?? (lists.state._tag === "loading" ? "loading" : "refused")}
            refused={{ title, detail: m(msg("You can’t add entries to this list.")) }}
            label={title}
          />
        )}
      </KinWorkFrame>
    );
  }
  const money = kinOwnerLevel(me.access) || me.places?.money === true;
  // A new reader or a change in what can be written must not inherit an old draft.
  return (
    <EntryForm
      key={`${environmentId}:${orgId}:${me.personId}:${kinViewerReachKey(me)}:${me.countryNeeded}:${list}:${def.rev}`}
      target={target}
      def={kinListFieldsForViewer(def, money)}
      onClose={close}
    />
  );
}

function EntryForm(props: {
  readonly target: KinWorkTarget;
  readonly def: KinListDefinition;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { target, def, onClose } = props;
  const { environmentId, orgId } = target;
  const create = useAtomCommand(kinClient.workCreate, { reportFailure: false });
  const directory = useKinWorkDirectory(target, true);
  const [clientRequestId] = useState(uuidv4);
  const [now] = useState(() => new Date());
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useKinAskBeforeDiscard(!!title || !!notes || Object.values(draft).some(Boolean));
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
    if (saving || !title.trim()) return;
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
    leave();
    onClose();
  };
  return (
    <KinWorkFrame
      title={def.name}
      form
      onClose={onClose}
      showTop={problem}
      confirm={{
        label: m(msg("Add")),
        onPress: () => void save(),
        loading: saving,
        disabled: saving || !title.trim(),
      }}
    >
      {problem === null ? null : (
        <Notice tone="danger" message={problem} onDismiss={() => setProblem(null)} />
      )}
      <ListSection>
        <KinWorkTextField
          label={KIN_LISTS.entry.title}
          value={title}
          onChangeText={setTitle}
          autoFocus
          wraps
          disabled={saving}
        />
        <KinWorkTextField
          label={KIN_LISTS.entry.notes}
          value={notes}
          onChangeText={setNotes}
          multiline
          disabled={saving}
        />
      </ListSection>
      {editable.length > 0 ? (
        <ListSection title={KIN_LISTS.edit.fields}>
          {editable.map((field) => {
            const value = draft[field.key] ?? null;
            const change = (next: string | null) =>
              setDraft((held) => ({ ...held, [field.key]: next }));
            const shared = { label: field.label, disabled: saving };
            if (field.type === "date") {
              return (
                <KinDayField
                  key={field.key}
                  {...shared}
                  day={value}
                  zone={directory.names.zone}
                  now={now}
                  none={KIN_LISTS.entry.noDate}
                  onPick={change}
                />
              );
            }
            if (field.type === "yesno" || field.type === "choice" || field.type === "person") {
              const choices =
                field.type === "yesno"
                  ? KIN_YES_NO
                  : field.type === "person"
                    ? kinPersonChoices(field.key, people)
                    : (field.choices ?? []).map((choice) => ({ value: choice, label: choice }));
              return (
                <KinListPickRow
                  key={field.key}
                  {...shared}
                  choices={choices}
                  current={value}
                  shown={choices.find((one) => one.value === value)?.label ?? null}
                  onPick={change}
                />
              );
            }
            return (
              <KinCountryFirstField
                key={field.key}
                target={target}
                label={field.label}
                money={field.type === "money"}
              >
                <KinWorkTextField
                  {...shared}
                  value={value ?? ""}
                  isPrivate={field.sensitive}
                  onChangeText={change}
                  keyboard={
                    field.type === "money"
                      ? "numbers"
                      : field.type === "number"
                        ? "decimal"
                        : "plain"
                  }
                  multiline={field.type === "text"}
                />
              </KinCountryFirstField>
            );
          })}
        </ListSection>
      ) : null}
    </KinWorkFrame>
  );
}
