import { kinAmountTexts } from "@t3tools/client-runtime/kin/engine/cells";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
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
import { EngineAnswerBody } from "./EngineSheets";
import { EngineFormField, type EngineChoices } from "./EngineFormFields";
import {
  ENGINE_BLANK,
  engineCurrency,
  engineDraftOf,
  engineFormSent,
  type EngineDrafts,
} from "./engineFields";
import {
  engineCommand,
  engineConfirmed,
  engineKeepingBoth,
  useEngineActs,
  type EngineSend,
} from "./useEngineActs";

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
  const { doable, row } = props;
  const [drafts, setDrafts] = useState<EngineDrafts>(() =>
    Object.fromEntries(doable.asks.map((field) => [field.name, engineDraftOf(field.start)])),
  );
  const [checked, setChecked] = useState(false);
  const acts = useEngineActs(props.send);
  const busy = acts.busy !== null;
  const currencyOf = (field: (typeof doable.asks)[number]) =>
    engineCurrency(field, row, props.currency);
  const sent = engineFormSent({
    asks: doable.asks,
    drafts,
    currency: currencyOf,
    changesOnly: doable.id === "edit",
  });
  const { answer } = acts;
  const refusedField = answer?._tag === "refused" ? answer.field : undefined;
  const problemOf = (name: string) => {
    if (refusedField === name && answer?._tag === "refused") return answer.say;
    const problem = checked && !sent.ok ? sent.problems[name] : undefined;
    return problem === undefined ? undefined : m(problem);
  };
  const amounts = doable.asks.filter((field) => field.type._tag === "money");
  const [amount] = amounts;
  const minor =
    sent.ok && amounts.length === 1 && amount !== undefined ? sent.fields[amount.name] : undefined;
  const said =
    typeof minor === "number" && amount !== undefined
      ? kinAmountTexts(
          { _tag: "money", amounts: [{ minor, currency: currencyOf(amount) ?? "" }] },
          props.context,
        )[0]
      : undefined;
  const save = () => {
    if (busy) return;
    setChecked(true);
    if (!sent.ok) return;
    const command = engineCommand(doable, row, sent.fields);
    if (command === null) return;
    if (doable.id === "edit" && Object.keys(sent.fields).length === 0) return props.onSaved();
    engineConfirmed(
      doable,
      { title: doable.label, message: gt`You can't undo this yourself.` },
      () =>
        void acts.run(doable.label, [command]).then((done) => {
          if (done !== null) props.onSaved();
        }),
    );
  };
  const typeable = doable.asks.findIndex((field) => {
    const { _tag } = field.type;
    return _tag === "text" || _tag === "number" || _tag === "money";
  });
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
              onClose={props.onSaved}
              onOpen={props.onOpen}
              onKeepBoth={() => {
                if (answer._tag !== "same") return;
                void acts.run(answer.title, engineKeepingBoth(answer)).then((done) => {
                  if (done !== null) props.onSaved();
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
      {doable.asks.length === 0 ? (
        <Notice message={m(KIN_ENGINE_COPY.none)} />
      ) : (
        <ListSection>
          {doable.asks.map((field, index) => (
            <EngineFormField
              key={field.name}
              field={field}
              draft={drafts[field.name] ?? ENGINE_BLANK}
              problem={problemOf(field.name)}
              currency={currencyOf(field)}
              disabled={busy}
              // The first field to type in is the one people came for; picking fields wait for a tap.
              autoFocus={index === 0 && typeable === 0}
              context={props.context}
              choices={props.choices}
              onChange={(draft) => {
                setDrafts((held) => ({ ...held, [field.name]: draft }));
                props.onTyped(true);
              }}
            />
          ))}
        </ListSection>
      )}
    </FitSheet>
  );
}
