import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useAvalonListViewer } from "./state/avalonChatOnly";
import { avalonViewerReachKey } from "@t3tools/client-runtime/avalon/avalonJoin";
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
import {
  avalonOwnerLevel,
  type AvalonFieldValue,
  type AvalonListDefinition,
  type AvalonListId,
} from "@t3tools/contracts";
import { msg, useMessages } from "gt-react-native";
import { useState } from "react";

import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { useAtomCommand } from "../../state/use-atom-command";
import { AvalonCountryFirstField } from "./components/AvalonCountryFirst";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonListPickRow } from "./components/AvalonListPickRow";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import {
  AvalonGateView,
  AvalonWorkFrame,
  AvalonWorkTextField,
  useAvalonAskBeforeDiscard,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import { avalonHostConnected, useAvalonGate } from "./state/useAvalonHost";
import { avalonListsOf, useAvalonLists } from "./state/useAvalonMoney";
import { useAvalonWorkDirectory, type AvalonWorkTarget } from "./state/useAvalonWork";

type Params = Pick<AvalonWorkTarget, "environmentId" | "orgId"> & { readonly list: AvalonListId };

export function AvalonListEntryNewScreen({ route }: StaticScreenProps<Params>) {
  const m = useMessages();
  const navigation = useNavigation();
  const target = route.params;
  const { environmentId, orgId, list } = target;
  const gate = useAvalonGate(
    avalonClient.workCreate.permissionStateAtom(environmentId),
    environmentId,
  );
  const me = useAvalonListViewer(environmentId, orgId);
  const lists = useAvalonLists(target, { enabled: gate === null, archived: true });
  const def = avalonListsOf(lists).find((one) => one.list === list);
  const title = m(msg("Add entry"));
  const close = () => navigation.goBack();
  if (
    gate !== null ||
    lists.state._tag !== "ready" ||
    lists.state.stale ||
    me === null ||
    def === undefined ||
    def.archivedAt !== null ||
    !avalonListOpenToTeam(def, me.shell)
  ) {
    return (
      <AvalonWorkFrame title={title} onClose={close}>
        {gate === null &&
        (lists.state._tag === "failed" || (lists.state._tag === "ready" && lists.state.stale)) ? (
          <AvalonLoadFailed
            title={AVALON_LISTS.loadFailed}
            cause={lists.state._tag === "failed" ? lists.state.cause : null}
            onRetry={lists.refresh}
          />
        ) : (
          <AvalonGateView
            gate={gate ?? (lists.state._tag === "loading" ? "loading" : "refused")}
            refused={{ title, detail: m(AVALON_LISTS_PAGE.cannotAdd) }}
            label={title}
          />
        )}
      </AvalonWorkFrame>
    );
  }
  const money = avalonOwnerLevel(me.access) || me.places?.money === true;
  // A new reader or a change in what can be written must not inherit an old draft.
  return (
    <EntryForm
      key={`${environmentId}:${orgId}:${me.personId}:${avalonViewerReachKey(me)}:${me.countryNeeded}:${list}:${def.rev}`}
      target={target}
      def={avalonListFieldsForViewer(def, money)}
      onClose={close}
    />
  );
}

function EntryForm(props: {
  readonly target: AvalonWorkTarget;
  readonly def: AvalonListDefinition;
  readonly onClose: () => void;
}) {
  const m = useMessages();
  const { target, def, onClose } = props;
  const { environmentId, orgId } = target;
  const create = useAtomCommand(avalonClient.workCreate, { reportFailure: false });
  const directory = useAvalonWorkDirectory(target, true);
  const [clientRequestId] = useState(uuidv4);
  const [now] = useState(() => new Date());
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const leave = useAvalonAskBeforeDiscard(!!title || !!notes || Object.values(draft).some(Boolean));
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
    if (saving || !title.trim()) return;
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
    leave();
    onClose();
  };
  return (
    <AvalonWorkFrame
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
        <AvalonWorkTextField
          label={AVALON_LISTS.entry.title}
          value={title}
          onChangeText={setTitle}
          autoFocus
          wraps
          disabled={saving}
        />
        <AvalonWorkTextField
          label={AVALON_LISTS.entry.notes}
          value={notes}
          onChangeText={setNotes}
          multiline
          disabled={saving}
        />
      </ListSection>
      {editable.length > 0 ? (
        <ListSection title={AVALON_LISTS.edit.fields}>
          {editable.map((field) => {
            const value = draft[field.key] ?? null;
            const change = (next: string | null) =>
              setDraft((held) => ({ ...held, [field.key]: next }));
            const shared = { label: field.label, disabled: saving };
            if (field.type === "date") {
              return (
                <AvalonDayField
                  key={field.key}
                  {...shared}
                  day={value}
                  zone={directory.names.zone}
                  now={now}
                  none={AVALON_LISTS.entry.noDate}
                  onPick={change}
                />
              );
            }
            if (field.type === "yesno" || field.type === "choice" || field.type === "person") {
              const choices =
                field.type === "yesno"
                  ? AVALON_YES_NO
                  : field.type === "person"
                    ? avalonPersonChoices(field.key, people)
                    : (field.choices ?? []).map((choice) => ({ value: choice, label: choice }));
              return (
                <AvalonListPickRow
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
              <AvalonCountryFirstField
                key={field.key}
                target={target}
                label={field.label}
                money={field.type === "money"}
              >
                <AvalonWorkTextField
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
              </AvalonCountryFirstField>
            );
          })}
        </ListSection>
      ) : null}
    </AvalonWorkFrame>
  );
}
