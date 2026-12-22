import { kinAmountTexts } from "@t3tools/client-runtime/kin/engine/cells";
import {
  kinFieldSent,
  kinFormCommand,
  kinFormStart,
  kinRefusal,
  type KinEngineDraft,
} from "@t3tools/client-runtime/kin/engine/forms";
import type { KinLookContext } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineDoable, KinEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { FitSheet } from "../../../components/ui/FitSheet";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { EngineFormField, type EngineChoices } from "./EngineFormFields";
import { EngineAnswerBody } from "./EngineSheets";
import { engineCurrencyOf } from "./enginePage";
import { engineConfirmed, useEngineActs, type EngineSend } from "./useEngineActs";

/** With the form's own button still in reach, there is room to name this many records. */
const NAMED_AT_MOST = 3;

export interface EngineFormProps {
  /** What is being done, with every field it asks for. */
  readonly doable: KinEngineDoable;
  readonly row: KinEngineRow | null;
  /** The company's own currency, for an amount that has none yet. */
  readonly currency: string | null;
  readonly context: KinLookContext;
  readonly choices: EngineChoices;
  readonly send: EngineSend;
  readonly onTyped: (typed: boolean) => void;
  readonly onClose: () => void;
  /** Saved: the sheet closes without asking about what was typed. */
  readonly onSaved: () => void;
  readonly onOpen: (row: KinEngineRow) => void;
}

/** What an act asks for, in a sheet. The button at its foot says what will happen. */
export function EngineForm(props: EngineFormProps) {
  const gt = useGT();
  const m = useMessages();
  const { doable, context } = props;
  const row = props.row ?? undefined;
  const [draft, setDraft] = useState<KinEngineDraft>(() => kinFormStart(doable, row));
  const [checked, setChecked] = useState(false);
  const acts = useEngineActs(props.send);
  const busy = acts.busy !== null;
  const currency = engineCurrencyOf(doable, row) ?? props.currency ?? undefined;
  const sent = kinFormCommand(doable, draft, row, { currency, m });
  const { answer } = acts;
  const refusal = answer?._tag === "refused" ? kinRefusal(answer, doable, m) : null;
  const problemOf = (name: string) =>
    refusal?.field === name
      ? refusal.say
      : checked && !sent.ok
        ? sent.problems[name]
        : undefined;
  // "Record payment · ₹10,000": the button repeats the one amount it is about to save.
  const amounts = doable.asks.filter((field) => field.type._tag === "money");
  const [amount] = amounts;
  const read =
    amounts.length === 1 && amount !== undefined && currency !== undefined
      ? kinFieldSent(amount, draft[amount.name], { currency, m })
      : null;
  const said =
    read?.ok === true && typeof read.value === "number" && currency !== undefined
      ? kinAmountTexts(
          { _tag: "money", amounts: [{ minor: read.value, currency }] },
          context,
        )[0]
      : undefined;
  const save = () => {
    if (busy) return;
    setChecked(true);
    if (!sent.ok) return;
    const { command } = sent;
    if (command === null) return props.onSaved();
    engineConfirmed(
      doable,
      { title: doable.label, message: gt`You can't undo this yourself.` },
      () =>
        void acts.run(doable.label, [command]).then((done) => {
          if (done) props.onSaved();
        }),
    );
  };
  const first = doable.asks[0]?.type._tag;
  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerClassName="gap-5 px-4 pt-4"
      header={
        <SheetHeader title={doable.label} dismissDisabled={busy} onCancel={props.onClose} />
      }
      footer={
        <View className="gap-3">
          {acts.problem === null ? null : (
            <Notice tone="danger" message={acts.problem} onDismiss={acts.clear} />
          )}
          {answer === null ? null : (
            <EngineAnswerBody
              answer={answer}
              busy={busy}
              atMost={NAMED_AT_MOST}
              onClose={answer._tag === "same" ? props.onSaved : acts.clear}
              onOpen={props.onOpen}
              onKeepBoth={() => {
                if (answer._tag !== "same") return;
                void acts.keepBoth().then((done) => {
                  if (done) props.onSaved();
                });
              }}
            />
          )}
          {checked && !sent.ok ? (
            <Notice message={gt`Some of this still needs filling in.`} />
          ) : null}
          {answer?._tag === "same" ? null : (
            <Button
              fullWidth
              tone="primary"
              label={said === undefined ? doable.label : `${doable.label} · ${said}`}
              loading={busy}
              onPress={save}
            />
          )}
        </View>
      }
    >
      <ListSection>
          {doable.asks.map((field, index) => (
            <EngineFormField
              key={field.name}
              field={field}
              value={draft[field.name] ?? ""}
              problem={problemOf(field.name)}
              currency={currency}
              disabled={busy}
              // The first field to type in is the one people came for; picking fields wait for a tap.
              autoFocus={index === 0 && (first === "text" || first === "number" || first === "money")}
              context={context}
              choices={props.choices}
              onChange={(value) => {
                setDraft((held) => ({ ...held, [field.name]: value }));
                props.onTyped(true);
              }}
            />
          ))}
      </ListSection>
    </FitSheet>
  );
}
