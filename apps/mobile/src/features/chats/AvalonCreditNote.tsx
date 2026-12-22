import { useAtomValue } from "@effect/atom-react";
import {
  AVALON_CREDIT_NOTES,
  AVALON_CREDIT_NOTES_LIST,
  AVALON_INVOICES,
  avalonCreditNoteActions,
  avalonCreditNoteDraftCheck,
  type AvalonCreditNoteView,
} from "@t3tools/client-runtime/avalon/avalonInvoices";
import { AVALON_WORK_COPY } from "@t3tools/client-runtime/avalon/avalonWorkChanges";
import {
  AVALON_DEFAULT_HOME_CURRENCY,
  type AvalonListDefinition,
  type AvalonMoney,
  type AvalonRecordDetail,
} from "@t3tools/contracts";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { uuidv4 } from "../../lib/uuid";
import { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import type { AvalonMakeStep } from "./avalonMakeStep";
import { avalonClient } from "./state/avalonClient";
import type { useAvalonMoneyActions } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type MoneyActions = ReturnType<typeof useAvalonMoneyActions>;

/** A credit note's summary line and taps: Issue, Make PDF, and Void, each confirmed where needed. */
export function AvalonCreditNoteActions(
  props: AvalonWorkTarget & {
    readonly item: AvalonRecordDetail;
    readonly note: AvalonCreditNoteView;
    readonly def: AvalonListDefinition | null;
    readonly actions: MoneyActions;
    readonly busy: boolean;
    readonly onMakePdf: (step: AvalonMakeStep) => void;
  },
) {
  const { environmentId, item, note, actions } = props;
  const can = avalonCreditNoteActions(note, {
    issue: useAtomValue(avalonClient.workIssue.permissionAtom(environmentId)),
    render: useAtomValue(avalonClient.docRender.permissionAtom(environmentId)),
  });
  const [reading, setReading] = useState(false);
  const busy = props.busy || actions.busy || reading;
  const askIssue = async () => {
    setReading(true);
    const next = await actions.nextNumber(item.key);
    setReading(false);
    const ask = note.issueAsk(next);
    Dialog.confirm({
      title: ask.title,
      message: ask.detail,
      confirmText: ask.action,
      onConfirm: () => void actions.issue(item.key),
    });
  };
  return (
    <View className="gap-2">
      {note.takesOff === null ? null : (
        <Text textRole="footnote" className="px-2 text-foreground-muted">
          {note.takesOff}
        </Text>
      )}
      {can.issue ? (
        <Button
          tone="primary"
          fullWidth
          icon="checkmark.circle"
          label={AVALON_CREDIT_NOTES.issue}
          loading={actions.busy || reading}
          disabled={busy}
          onPress={() => void askIssue()}
        />
      ) : null}
      {can.makePdf ? (
        <Button
          tone="secondary"
          fullWidth
          icon="doc.text"
          label={AVALON_INVOICES.makePdf}
          disabled={busy}
          onPress={() =>
            props.onMakePdf({
              list: AVALON_CREDIT_NOTES_LIST,
              currency:
                item.amount?.currency ?? props.def?.currency ?? AVALON_DEFAULT_HOME_CURRENCY,
              party: item.party ?? null,
            })
          }
        />
      ) : null}
      {can.void ? (
        <Button
          tone="text"
          fullWidth
          label={AVALON_CREDIT_NOTES.voidAction}
          disabled={busy}
          onPress={() =>
            Dialog.confirm({
              title: note.voidAsk.title,
              message: note.voidAsk.detail,
              confirmText: note.voidAsk.action,
              destructive: true,
              onConfirm: () => void actions.void(item.key),
            })
          }
        />
      ) : null}
    </View>
  );
}

/** Small inline form on an issued invoice to draft a credit note against its remaining balance. */
export function AvalonCreditNoteDraftForm(props: {
  readonly owed: AvalonMoney;
  readonly busy: boolean;
  readonly onSave: (input: {
    readonly amount: AvalonMoney;
    readonly reason: string;
    readonly originKey: string;
  }) => Promise<boolean>;
  readonly onCancel: () => void;
}) {
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [originKey] = useState(uuidv4);
  const save = async () => {
    const checked = avalonCreditNoteDraftCheck(amount, reason, props.owed);
    if (!checked.ok) return setProblem(checked.problem);
    setProblem(null);
    await props.onSave({ amount: checked.amount, reason: checked.reason, originKey });
  };
  return (
    <View className="gap-2">
      <ListSection title={AVALON_CREDIT_NOTES.title}>
        <AvalonWorkTextField
          label={AVALON_CREDIT_NOTES.amount}
          value={amount}
          autoFocus
          keyboard="numbers"
          disabled={props.busy}
          onChangeText={(next) => {
            setAmount(next);
            setProblem(null);
          }}
        />
        <AvalonWorkTextField
          label={AVALON_CREDIT_NOTES.reason}
          value={reason}
          maxLength={300}
          disabled={props.busy}
          onChangeText={(next) => {
            setReason(next);
            setProblem(null);
          }}
        />
      </ListSection>
      {problem === null ? null : <Notice message={problem} tone="danger" />}
      <Button
        tone="primary"
        fullWidth
        label={AVALON_CREDIT_NOTES.saveDraft}
        loading={props.busy}
        disabled={props.busy}
        onPress={() => void save()}
      />
      <Button
        tone="text"
        fullWidth
        label={AVALON_WORK_COPY.cancel}
        disabled={props.busy}
        onPress={props.onCancel}
      />
    </View>
  );
}
