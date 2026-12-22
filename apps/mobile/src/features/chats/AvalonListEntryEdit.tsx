import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useAvalonListViewer } from "./state/avalonChatOnly";
import { avalonListEntryControls } from "@t3tools/client-runtime/avalon/avalonListEntryControls";
import { avalonDatesMonth, avalonShiftMonth } from "@t3tools/client-runtime/avalon/avalonDates";
import { avalonIssuedAmountQuestion } from "@t3tools/client-runtime/avalon/avalonInvoices";
import {
  avalonBillToFieldPatch,
  avalonIsBillToField,
} from "@t3tools/client-runtime/avalon/avalonBillTo";
import {
  AVALON_AMOUNT_SLIP,
  AVALON_FIELD_FILES_MAX,
  AVALON_LISTS,
  avalonAmountAsking,
  avalonAmountCheck,
  avalonFieldCheck,
  type AvalonListEntryView,
  type AvalonListFieldView,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonWorkDayOf, avalonWorkItemState } from "@t3tools/client-runtime/avalon/avalonWork";
import {
  EnvironmentId,
  AvalonOrgId,
  AvalonRecordKey,
  type AvalonFieldValue,
  type AvalonMoney,
  type AvalonRecordDetail,
  AVALON_DEFAULT_HOME_CURRENCY,
  avalonWhenFormat,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { msg, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { SearchField } from "../../components/ui/SearchField";
import { useNowMinuteMs } from "../../lib/clock";
import { AvalonCountryFirstField } from "./components/AvalonCountryFirst";
import { AvalonMonthGrid, avalonPhoneWeekStartsOn } from "./components/AvalonMonthGrid";
import {
  AvalonWorkFrame,
  AvalonWorkLoading,
  AvalonWorkTextField,
} from "./components/AvalonWorkPieces";
import { avalonClient } from "./state/avalonClient";
import {
  useAvalonCountryNeeded,
  avalonListsOf,
  useAvalonEntryChanges,
  useAvalonListContext,
  useAvalonLists,
  useAvalonWorkFiles,
} from "./state/useAvalonMoney";
import {
  useAvalonWorkDirectory,
  useAvalonWorkItemWatch,
  type AvalonWorkDirectory,
  type AvalonWorkTarget,
} from "./state/useAvalonWork";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { useAvalonGate } from "./state/useAvalonHost";
import { useAvalonShell } from "./state/useAvalonShell";
import { AvalonGateView } from "./components/AvalonWorkPieces";

const FIELD = "field:";

export type AvalonEntryEditParams = {
  readonly environmentId: string;
  readonly orgId: string;
  readonly task: string;
  /** "amount", "date", "due", or "field:<key>" for one of the list's own details. */
  readonly what: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);
const decodeKey = Schema.decodeUnknownOption(AvalonRecordKey);

/** One detail of an entry, changed with the control its kind calls for. */
export function AvalonEntryEditScreen({ route }: StaticScreenProps<AvalonEntryEditParams>) {
  const navigation = useNavigation();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  const key = Option.getOrNull(decodeKey(route.params.task));
  if (environmentId === null || orgId === null || key === null) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.entry.title} onClose={() => navigation.goBack()}>
        <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
      </AvalonWorkFrame>
    );
  }
  return (
    <AvalonEntryEditGate
      environmentId={environmentId}
      orgId={orgId}
      itemKey={key}
      what={route.params.what}
    />
  );
}

function AvalonEntryEditGate(
  props: AvalonWorkTarget & { readonly itemKey: AvalonRecordKey; readonly what: string },
) {
  const navigation = useNavigation();
  const m = useMessages();
  const { environmentId, orgId, itemKey, what } = props;
  const gate = useAvalonGate(
    avalonClient.workUpdate.permissionStateAtom(environmentId),
    environmentId,
  );
  const allowed = gate === null;
  const me = useAvalonListViewer(environmentId, orgId);
  const state = avalonWorkItemState(
    useAtomValue(avalonClient.workItem({ environmentId, input: { orgId, key: itemKey } })),
    null,
  );
  const item = state._tag === "ready" ? state.item : null;
  useAvalonWorkItemWatch(props, itemKey, item === null ? null : item.seq);
  const directory = useAvalonWorkDirectory(props, allowed);
  const lists = useAvalonLists(props, { enabled: allowed, archived: true });
  const context = useAvalonListContext(props, directory, allowed);
  const close = () => navigation.goBack();
  const refused = {
    title: AVALON_LISTS.entry.title,
    detail: m(msg("You can’t edit this detail.")),
  };
  if (!allowed) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.entry.title} onClose={close}>
        <AvalonGateView
          gate={gate ?? "refused"}
          refused={refused}
          label={AVALON_LISTS.entry.title}
        />
      </AvalonWorkFrame>
    );
  }
  if (item === null || lists.state._tag === "loading") {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.entry.title} onClose={close}>
        {state._tag === "loading" || lists.state._tag === "loading" ? (
          <AvalonWorkLoading label="Loading entry" />
        ) : (
          <EmptyState variant="plain" {...AVALON_LISTS.entry.gone} />
        )}
      </AvalonWorkFrame>
    );
  }
  if (lists.state._tag === "failed" || (lists.state._tag === "ready" && lists.state.stale)) {
    return (
      <AvalonWorkFrame title={AVALON_LISTS.entry.title} onClose={close}>
        <AvalonLoadFailed
          title={AVALON_LISTS.loadFailed}
          cause={lists.state._tag === "failed" ? lists.state.cause : null}
          onRetry={lists.refresh}
        />
      </AvalonWorkFrame>
    );
  }
  const def = avalonListsOf(lists).find((one) => one.list === item.list) ?? null;
  const { entry, canDraft, canChange, canEditField } = avalonListEntryControls(
    item,
    def,
    context,
    me,
    allowed,
    m,
  );
  const fields =
    entry.billTo === null
      ? entry.fields
      : [...entry.fields, entry.billTo.name, ...entry.billTo.details];
  const field = what.startsWith(FIELD)
    ? (fields.find((held) => held.key === what.slice(FIELD.length) && canEditField(held)) ?? null)
    : null;
  const shared = { ...props, item, entry, directory, onClose: close };
  const editorKey = `${environmentId}:${orgId}:${me?.personId}:${itemKey}:${what}`;
  if (what === "amount" && canDraft && entry.amountEdit !== null)
    return (
      <TypedEdit key={editorKey} {...shared} label={m(AVALON_LISTS.entry.amount)} field={null} />
    );
  if (what === "date" && canChange && entry.dateLabel !== null)
    return <DayEdit {...shared} label={entry.dateLabel} day={entry.dateDay} which="date" />;
  if (what === "due" && canChange && !entry.closed && entry.dueLabel !== null)
    return <DayEdit {...shared} label={entry.dueLabel} day={entry.dueDay} which="due" />;
  if (
    field !== null &&
    (field.type === "text" || field.type === "money" || field.type === "number")
  )
    return (
      <TypedEdit
        key={editorKey}
        {...shared}
        label={field.label}
        field={field}
        currency={def?.currency}
      />
    );
  if (field !== null && field.type === "date")
    return (
      <DayEdit
        {...shared}
        label={field.label}
        day={typeof field.value === "string" ? field.value : null}
        which={field}
      />
    );
  if (field !== null && field.type === "file")
    return <FileEdit key={editorKey} {...shared} field={field} />;
  return (
    <AvalonWorkFrame title={AVALON_LISTS.entry.title} onClose={close}>
      <EmptyState variant="plain" {...refused} />
    </AvalonWorkFrame>
  );
}

type Shared = AvalonWorkTarget & {
  readonly itemKey: AvalonRecordKey;
  readonly item: AvalonRecordDetail;
  readonly entry: AvalonListEntryView;
  readonly directory: AvalonWorkDirectory;
  readonly onClose: () => void;
};

const fieldPatch = (
  entry: AvalonListEntryView,
  field: AvalonListFieldView,
  value: AvalonFieldValue | null,
) => ({
  fields:
    entry.billTo !== null && avalonIsBillToField(field.key)
      ? avalonBillToFieldPatch(field.key, value)
      : { [field.key]: value },
});

/** The amount, or a detail that is typed. */
function TypedEdit(
  props: Shared & {
    readonly label: string;
    readonly field: AvalonListFieldView | null;
    readonly currency?: string | undefined;
  },
) {
  const { item, entry, field } = props;
  const m = useMessages();
  const changes = useAvalonEntryChanges(props, props.itemKey);
  const shell = useAvalonShell(props.environmentId);
  const amount = entry.amountEdit;
  const currency = props.currency ?? amount?.currency ?? AVALON_DEFAULT_HOME_CURRENCY;
  const [text, setText] = useState(field === null ? (amount?.draft ?? "") : field.draft);
  const [problem, setProblem] = useState<string | null>(null);
  const isAmount = field === null || field.type === "money";
  const numeric = isAmount || field.type === "number";
  // An amount waits on the company's country; the field gives way to that step.
  const waiting = useAvalonCountryNeeded(props) && isAmount;
  const save = async () => {
    const checked =
      field === null
        ? avalonAmountCheck(text, currency, amount?.received ?? null, amount?.belowZero ?? false)
        : avalonFieldCheck(field, text, currency);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    const keep = async () => {
      const saved = await changes.update(
        item.rev,
        field === null
          ? { amount: checked.value as never }
          : fieldPatch(entry, field, checked.value as AvalonFieldValue | null),
        field === null ? text.trim() : undefined,
      );
      if (saved) props.onClose();
    };
    const question =
      field === null
        ? avalonIssuedAmountQuestion(item, checked.value as AvalonMoney | null, shell)
        : null;
    if (question === null) return keep();
    Dialog.confirm({
      title: question.title,
      message: question.message,
      confirmText: question.confirm,
      onConfirm: () => void keep(),
    });
  };
  const shown = problem ?? changes.problem;
  const asking = field === null ? avalonAmountAsking(changes.ask, text.trim()) : null;
  return (
    <AvalonWorkFrame
      title={props.label}
      form
      onClose={props.onClose}
      confirm={{
        label: asking === null ? m(AVALON_LISTS.entry.save) : AVALON_AMOUNT_SLIP.save,
        onPress: () => void save(),
        loading: changes.busy,
        disabled: changes.busy || waiting,
      }}
    >
      <View className="px-2">
        <Text textRole="body" className="text-foreground">
          {item.title}
        </Text>
      </View>
      {shown === null ? null : <Notice message={shown} tone="danger" />}
      <ListSection>
        <AvalonCountryFirstField target={props} label={props.label}>
          <AvalonWorkTextField
            label={props.label}
            value={text}
            autoFocus
            multiline={!numeric}
            keyboard={isAmount ? "numbers" : numeric ? "decimal" : "plain"}
            disabled={changes.busy}
            {...(isAmount ? { placeholder: AVALON_LISTS.entry.amountPlaceholder } : {})}
            onChangeText={(next) => {
              setText(next);
              setProblem(null);
            }}
          />
        </AvalonCountryFirstField>
      </ListSection>
      {asking === null ? null : (
        <Text textRole="body" accessibilityLiveRegion="polite" className="px-2 text-foreground">
          {asking.line}
        </Text>
      )}
    </AvalonWorkFrame>
  );
}

/** Any day at all, a month at a time. A tap on a day keeps it. */
function DayEdit(
  props: Shared & {
    readonly label: string;
    readonly day: string | null;
    readonly which: "date" | "due" | AvalonListFieldView;
  },
) {
  const { item, which } = props;
  const m = useMessages();
  const { names } = props.directory;
  const changes = useAvalonEntryChanges(props, props.itemKey);
  const now = new Date(useNowMinuteMs());
  const [month, setMonth] = useState((props.day ?? avalonWorkDayOf(now)).slice(0, 7));
  const grid = avalonDatesMonth(month, [], names, now, undefined, avalonPhoneWeekStartsOn());
  const keep = async (day: string | null) => {
    const saved = await changes.update(
      item.rev,
      which === "date"
        ? day === null
          ? { dateAt: null }
          : { dateAt: day, dateAllDay: true }
        : which === "due"
          ? day === null
            ? { dueAt: null }
            : { dueAt: day, dueAllDay: true }
          : fieldPatch(props.entry, which, day),
    );
    if (saved) props.onClose();
  };
  return (
    <AvalonWorkFrame title={props.label} onClose={props.onClose}>
      <View className="px-2">
        <Text textRole="body" className="text-foreground">
          {item.title}
        </Text>
      </View>
      {changes.problem === null ? null : (
        <Notice message={changes.problem} tone="danger" onDismiss={changes.dismiss} />
      )}
      <AvalonMonthGrid
        label={grid.label}
        weeks={grid.weeks}
        selected={props.day}
        disabled={changes.busy}
        onPick={(day) => void keep(day)}
        onShift={(by) => setMonth(avalonShiftMonth(month, by))}
      />
      {props.day === null ? null : (
        <Button
          tone="secondary"
          label={m(AVALON_LISTS.entry.noDate)}
          disabled={changes.busy}
          onPress={() => void keep(null)}
        />
      )}
    </AvalonWorkFrame>
  );
}

const sentFormat = avalonWhenFormat("date");

/** The files already in the owner's chats, newest first, to keep one on the entry. */
function FileEdit(props: Shared & { readonly field: AvalonListFieldView }) {
  const { item, field } = props;
  const changes = useAvalonEntryChanges(props, props.itemKey);
  const [text, setText] = useState("");
  const input = useRef<TextInputInstance>(null);
  const { state, retry } = useAvalonWorkFiles(props, text);
  const held = field.files.map((file) => file.attachmentId);
  const files =
    state._tag === "ready" ? state.files.filter((file) => !held.includes(file.attachmentId)) : [];
  const full = held.length >= AVALON_FIELD_FILES_MAX;
  return (
    <AvalonWorkFrame title={AVALON_LISTS.entry.filesTitle} form onClose={props.onClose}>
      {changes.problem === null ? null : (
        <Notice message={changes.problem} tone="danger" onDismiss={changes.dismiss} />
      )}
      <View className="flex-row">
        <SearchField
          inputRef={input}
          autoFocus={false}
          accessibilityLabel={AVALON_LISTS.entry.filesSearch}
          clearAccessibilityLabel="Clear search"
          placeholder={AVALON_LISTS.entry.filesSearch}
          value={text}
          onChangeText={setText}
        />
      </View>
      {full ? (
        <EmptyState
          variant="plain"
          title={`${field.label} keeps at most ${AVALON_FIELD_FILES_MAX} files`}
          detail="Take one off the entry first."
        />
      ) : state._tag === "loading" ? (
        <AvalonWorkLoading label="Loading files" />
      ) : state._tag === "failed" ? (
        <AvalonLoadFailed
          title={AVALON_LISTS.entry.filesFailed}
          cause={"cause" in state ? state.cause : null}
          onRetry={retry}
        />
      ) : files.length === 0 ? (
        <Text textRole="body" className="px-2 text-foreground-muted">
          {text.trim() === "" ? AVALON_LISTS.entry.filesNone : AVALON_LISTS.entry.filesNoMatch}
        </Text>
      ) : (
        <ListSection>
          {files.map((file) => (
            <ListRow
              key={file.attachmentId}
              icon={file.mimeType.startsWith("image/") ? "photo" : "doc"}
              label={file.name}
              detail={sentFormat.format(new Date(file.sentAt))}
              disabled={changes.busy}
              onPress={() =>
                void changes
                  .update(item.rev, fieldPatch(props.entry, field, [...held, file.attachmentId]))
                  .then((saved) => {
                    if (saved) props.onClose();
                  })
              }
            />
          ))}
        </ListSection>
      )}
    </AvalonWorkFrame>
  );
}
