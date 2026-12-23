import { kinActLabel, kinActSays } from "@t3tools/client-runtime/kin/engine/act";
import { kinAmountTexts } from "@t3tools/client-runtime/kin/engine/cells";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import {
  kinFieldSent,
  kinFormAmount,
  kinFormCommand,
  kinFormMark,
  kinFormParts,
  kinFormStart,
  kinRefusal,
  type KinEngineDraft,
} from "@t3tools/client-runtime/kin/engine/forms";
import { kinPickNear } from "@t3tools/client-runtime/kin/engine/picks";
import type { KinLookContext } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineDoable, KinEngineFormField, KinEngineRow } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from "react";
import { type ScrollViewInstance, View } from "react-native";

import { FitSheet } from "../../../components/ui/FitSheet";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { useBarOverlap } from "../../../components/ui/useBarInset";
import type { EngineFileChoices, EngineFileUpload } from "./EngineFileField";
import { EngineFormField, type EngineChoices } from "./EngineFormFields";
import { useKinCountryFirst } from "../state/useKinMoney";
import type { KinWorkTarget } from "../state/useKinWork";
import { EngineCountryFirst } from "./EngineCountryFirst";
import type { EngineAdd } from "./engineAdds";
import { EngineAnswerBody } from "./EngineSheets";
import { engineCurrencyOf } from "./enginePage";
import type { EngineBefore } from "./engineUndo";
import { engineConfirmed, useEngineActs, type EngineSend } from "./useEngineActs";
import { useKinEngineTold, useKinEngineUnseen } from "./useKinEngine";

/** Above what was typed there is room to name this many records. */
const NAMED_AT_MOST = 3;
/** Room kept above a field that is scrolled to. */
const ABOVE_FIELD = 12;

export interface EngineFormProps {
  readonly target: KinWorkTarget;
  /** What is being done, with every field it asks for. */
  readonly doable: KinEngineDoable;
  readonly row: KinEngineRow | null;
  /** The record whose page opened this form, so a new part doesn't re-ask its parent link. */
  readonly about?: KinEngineRow | undefined;
  /** The stage a move takes the record from, and what the one it goes to is called. */
  readonly stage?: string | undefined;
  readonly became?: string | undefined;
  /** What an amount is typed in when neither the act nor its record says. */
  readonly currency: string | null;
  readonly country: string | null | undefined;
  readonly context: KinLookContext;
  readonly choices: EngineChoices;
  readonly files: EngineFileChoices;
  readonly uploadFile: EngineFileUpload;
  readonly send: EngineSend;
  readonly onTyped: (typed: boolean) => void;
  readonly onBusy?: (busy: boolean) => void;
  readonly onClose: () => void;
  /** Saved: the sheet closes without asking about what was typed. */
  readonly onSaved: () => void;
  readonly onOpen: (row: KinEngineRow) => void;
  /** Adds a record for a field to point at, in a form over this one. */
  readonly onAdd: EngineAdd;
  /** It was opened to choose a record, so one that is already here is chosen, not opened. */
  readonly onChoose?: ((row: KinEngineRow) => void) | undefined;
}

/** What an act asks for, in a sheet that saves from its bar as every other form here does. */
export function EngineForm(props: EngineFormProps) {
  const gt = useGT();
  const m = useMessages();
  const { doable, context } = props;
  const row = props.row ?? undefined;
  const [typed, setTyped] = useState<KinEngineDraft>({});
  const begun = { ...kinFormStart(doable, row), ...typed };
  const draft = { ...begun, ...useKinEngineTold(props.target, doable, begun, row), ...typed };
  const [checked, setChecked] = useState(false);
  /** Files on their way: a save now would leave them behind. */
  const [uploading, setUploading] = useState(0);
  const acts = useEngineActs(props.send);
  const busy = acts.busy !== null;
  const reportBusy = useEffectEvent((next: boolean) => props.onBusy?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports saving state to the parent screen so Android back cannot pop the sheet mid-request
  useEffect(() => {
    reportBusy(busy);
  }, [busy]);
  const currency = engineCurrencyOf(doable, row, draft["currency"]) ?? props.currency ?? undefined;
  const typing = {
    currency,
    sure: engineCurrencyOf(doable, row, draft["currency"]) !== undefined,
    m,
  };
  const sent = kinFormCommand(doable, draft, row, typing);
  const country = useKinCountryFirst(props.target);
  const waits = country === null ? null : kinFormAmount(doable, draft);
  const unseen = useKinEngineUnseen(props.target, doable, draft, row?.id);
  const { answer } = acts;
  const refusal =
    answer?._tag === "refused" ? kinRefusal(answer, doable, m, props.about?.id) : null;
  /** The field it is about says it, so nothing more has to. */
  const named = refusal !== null && refusal.fix.length === 0 ? refusal.field : null;
  const problemOf = (name: string) =>
    refusal?.field === name ? refusal.say : checked && !sent.ok ? sent.problems[name] : undefined;
  const [all, setAll] = useState(false);
  const { first, later: rest } = kinFormParts(
    doable,
    kinFormStart(doable, row),
    props.about,
    draft,
  );
  // A problem is never left behind the fold.
  const open = all || rest.some((field) => problemOf(field.name) !== undefined);
  // "Record payment · ₹10,000": the question before saving repeats the one amount in it.
  const amounts = doable.asks.filter((field) => field.type._tag === "money");
  const [amount] = amounts;
  const read =
    amounts.length === 1 && amount !== undefined && currency !== undefined
      ? kinFieldSent(amount, draft[amount.name], typing)
      : null;
  const said =
    read?.ok === true &&
    typeof read.value === "object" &&
    read.value !== null &&
    "minor" in read.value
      ? kinAmountTexts({ _tag: "money", amounts: [read.value] }, context)[0]
      : undefined;
  const label = doable.id === "edit" ? gt`Save` : doable.label;
  const saves = said === undefined ? label : `${label} · ${said}`;
  const before: EngineBefore | undefined =
    row === undefined
      ? undefined
      : {
          title: row.title,
          label: doable.id === "edit" ? gt`Changed` : (props.became ?? doable.label),
          // A record's own page may send what a change starts from with the fields, not the record.
          row: {
            ...row,
            cells: {
              ...Object.fromEntries(doable.asks.map((field) => [field.name, field.start ?? null])),
              ...row.cells,
            },
          },
          stage: props.stage,
          typeOf: (name) => doable.asks.find((field) => field.name === name)?.type,
        };
  const scroll = useRef<ScrollViewInstance>(null);
  /** The sheet's bar lies over the top of the form. */
  const overlap = useBarOverlap();
  const content = useRef<ComponentRef<typeof View>>(null);
  const boxes = useRef(new Map<string, ComponentRef<typeof View>>());
  /** What to bring into view: a field to put right, or the top, where an answer is drawn. */
  const [show, setShow] = useState<{ readonly field: string | null } | null>(null);
  const boxOf = useEffectEvent((field: string | null) => boxes.current.get(field ?? named ?? ""));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the native scroll view once what a save found is drawn, so a problem is never left out of sight
  useEffect(() => {
    if (show === null) return;
    const box = boxOf(show.field);
    if (box === undefined || content.current === null)
      return scroll.current?.scrollTo({ y: -overlap, animated: true });
    box.measureLayout(content.current, (_x, y) =>
      scroll.current?.scrollTo({
        y: Math.max(-overlap, y - overlap - ABOVE_FIELD),
        animated: true,
      }),
    );
  }, [show, overlap]);
  /** Rows of an open record come one after another: the form stays for the next. */
  const again = useRef(false);
  const rows = doable.id === "add" && props.onChoose === undefined && props.about !== undefined;
  const saved = () => {
    if (!again.current) return props.onSaved();
    setTyped({});
    setChecked(false);
    props.onTyped(false);
    setShow({ field: null });
  };
  const save = (more = false) => {
    if (busy || uploading > 0 || waits !== null) return;
    again.current = more;
    setChecked(true);
    if (!sent.ok) {
      const { problems } = sent;
      return setShow({
        field: [...first, ...rest].find((one) => problems[one.name] !== undefined)?.name ?? null,
      });
    }
    const { command, uploads } = sent;
    if (command === null) return props.onSaved();
    engineConfirmed(
      doable,
      {
        title: saves,
        message: [
          kinActSays(doable, m),
          doable.final === true ? gt`You can't undo this yourself.` : null,
        ]
          .filter((one) => one !== null)
          .join(" "),
      },
      () =>
        void acts.run(doable.label, [command], before, { uploads }).then((done) => {
          if (done) saved();
          else setShow({ field: null });
        }),
    );
  };
  const lead = first[0]?.type._tag;
  const alone = doable.asks.length === 1;
  const markOf = kinFormMark(open ? [...first, ...rest] : first, m);
  const fields = (asks: ReadonlyArray<KinEngineFormField>, leads: boolean) =>
    asks.map((field, index) => (
      <EngineFormField
        key={field.name}
        boxRef={(node) => {
          if (node === null) boxes.current.delete(field.name);
          else boxes.current.set(field.name, node);
        }}
        field={field}
        {...(country !== null && waits === field.name
          ? { ask: <EngineCountryFirst country={country} /> }
          : {})}
        value={draft[field.name] ?? ""}
        problem={problemOf(field.name)}
        note={field.type._tag === "person" ? unseen(field.name, m) : null}
        mark={markOf(field)}
        // Until the country is chosen nobody knows what the amount is in.
        currency={country === null ? currency : undefined}
        country={props.country}
        disabled={busy}
        // The first field to type in is the one people came for; picking fields wait for a tap.
        autoFocus={
          leads && index === 0 && (lead === "text" || lead === "number" || lead === "money")
        }
        context={context}
        choices={(asked, words) =>
          props.choices(asked, words, kinPickNear(doable.asks, draft, asked.name))
        }
        files={props.files}
        uploadFile={props.uploadFile}
        alone={alone}
        onUploading={(on) => setUploading((count) => count + (on ? 1 : -1))}
        onAdd={props.onAdd}
        onChange={(value) => {
          setTyped((held) => ({ ...held, [field.name]: value }));
          if (answer?._tag === "same") acts.clear();
          props.onTyped(true);
        }}
      />
    ));
  return (
    <FitSheet
      avoidsKeyboard
      scrollViewRef={scroll}
      // Without it iOS stops short of the top, with the answer drawn there still under the bar.
      scrollToOverflowEnabled
      innerViewRef={content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerClassName="gap-5 px-4 pt-4"
      header={
        <SheetHeader
          title={kinActLabel(doable, m)}
          dismissDisabled={busy}
          onCancel={props.onClose}
          {...(answer?._tag === "same"
            ? {}
            : {
                confirm: {
                  label: saves,
                  onPress: () => save(),
                  loading: busy,
                  disabled: busy || uploading > 0 || waits !== null,
                },
              })}
        />
      }
    >
      {acts.problem === null ? null : (
        <Notice tone="danger" message={acts.problem} onDismiss={acts.clear} />
      )}
      {answer === null || named !== null ? null : (
        <EngineAnswerBody
          answer={
            refusal === null || answer._tag !== "refused"
              ? answer
              : { ...answer, fix: refusal.fix.map((one) => one.row) }
          }
          busy={busy}
          atMost={NAMED_AT_MOST}
          onClose={answer._tag === "same" ? props.onSaved : acts.clear}
          onOpen={props.onOpen}
          onChoose={props.onChoose}
          onKeepBoth={() => {
            if (answer._tag !== "same") return;
            void acts.keepBoth().then((done) => {
              if (done) saved();
              else setShow({ field: null });
            });
          }}
        />
      )}
      {checked && !sent.ok ? <Notice message={gt`Some of this still needs filling in.`} /> : null}
      <ListSection {...(lead === "file" && alone ? { title: first[0]?.label } : {})}>
        {fields(first, true)}
        {rest.length === 0 || open ? null : (
          <ListActionRow
            tone="accent"
            label={gt`More details`}
            icon="chevron.down"
            onPress={() => setAll(true)}
          />
        )}
        {open ? fields(rest, false) : null}
        {rows && answer?._tag !== "same" ? (
          <ListActionRow
            tone="accent"
            label={m(KIN_ENGINE_COPY.addAnother)}
            icon="plus"
            disabled={busy || uploading > 0 || waits !== null}
            onPress={() => save(true)}
          />
        ) : null}
      </ListSection>
    </FitSheet>
  );
}
