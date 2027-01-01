import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import { avalonActLabel, type AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import {
  AVALON_ADD_ROUNDS,
  avalonAddNext,
  avalonAddTakenBack,
  avalonAdded,
  avalonAlso,
  avalonUndoSays,
  type AvalonAdded,
} from "@t3tools/client-runtime/avalon/engine/added";
import { avalonAmountTexts } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import {
  avalonAmountCurrency,
  avalonFieldSent,
  avalonFormAmount,
  avalonFormCommand,
  avalonFormKept,
  avalonFormMark,
  avalonFormParts,
  avalonFormSettled,
  avalonFormStart,
  avalonLocalDraft,
  avalonRefusal,
  avalonRowCurrency,
  type AvalonEngineDraft,
} from "@t3tools/client-runtime/avalon/engine/forms";
import {
  avalonFormOddDays,
  avalonLookNow,
  avalonOddDayAsk,
  avalonOddDaySays,
} from "@t3tools/client-runtime/avalon/engine/oddDays";
import { avalonPickNear } from "@t3tools/client-runtime/avalon/engine/picks";
import type { AvalonLookContext } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import type {
  AvalonEngineDoable,
  AvalonEngineFormField,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useEffectEvent, useRef, useState } from "react";
import { type ScrollViewInstance, View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { FitSheet } from "../../../components/ui/FitSheet";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { SheetHeader } from "../../../components/ui/SheetHeader";
import { useBarOverlap } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import type { EngineFileChoices, EngineFileUpload } from "./EngineFileField";
import { EngineFormField, withEngineChoices, type EngineChoices } from "./EngineFormFields";
import { useAvalonCountryFirst } from "../state/useAvalonMoney";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { EngineCountryFirst } from "./EngineCountryFirst";
import type { EngineAdd } from "./engineAdds";
import { EngineAnswerBody } from "./EngineSheets";
import { engineFormBefore, engineStepSays } from "./engineUndo";
import { useEngineActs, type EngineSend } from "./useEngineActs";
import { useAvalonEngineTold, useAvalonEngineUnseen } from "./useAvalonEngine";

/** Above what was typed there is room to name this many records. */
const NAMED_AT_MOST = 3;
/** Room kept above a field that is scrolled to. */
const ABOVE_FIELD = 12;

export interface EngineFormProps {
  /** Tries a draft's made-up records, in a sheet of the draft's page rather than its own route. */
  readonly practice?: boolean;
  readonly target: AvalonWorkTarget;
  /** What is being done, with every field it asks for. */
  readonly doable: AvalonEngineDoable;
  readonly row: AvalonEngineRow | null;
  /** Said under what it asks. */
  readonly says?: string | undefined;
  /** The record whose page opened this form, so a new part doesn't re-ask its parent link. */
  readonly about?: AvalonEngineRow | undefined;
  /** The stage a move takes the record from, and what the one it goes to is called. */
  readonly stage?: string | undefined;
  readonly became?: string | undefined;
  /** What an amount is typed in when neither the act nor its record says. */
  readonly currency: string | null;
  readonly country: string | null | undefined;
  readonly closed: AvalonClosedDays;
  readonly context: AvalonLookContext;
  readonly choices: EngineChoices;
  readonly files: EngineFileChoices;
  readonly uploadFile: EngineFileUpload;
  /** Releases staged uploads that were removed or replaced before save. */
  readonly onReleaseUploads?: ((ids: ReadonlyArray<string>) => void) | undefined;
  /** True while a one-step nested linked add is in flight, locking parent Save and Add. */
  readonly adding?: boolean | undefined;
  readonly send: (
    commands: Parameters<EngineSend>[0],
    before: Parameters<EngineSend>[1],
    uploads: Parameters<EngineSend>[2],
    /** The form stays for the next one, over any page that could offer Undo, so it does itself. */
    stays: boolean,
  ) => Promise<AvalonEngineAnswer>;
  readonly takeBack: (added: AvalonAdded) => Promise<AvalonEngineAnswer>;
  readonly onTyped: (typed: boolean) => void;
  readonly onBusy?: (busy: boolean) => void;
  readonly onClose: () => void;
  /** Saved: the sheet closes without asking about what was typed. */
  readonly onSaved: () => void;
  readonly onOpen: (row: AvalonEngineRow) => void;
  /** Adds a record for a field to point at, in a form over this one. */
  readonly onAdd: EngineAdd;
  /** It was opened to choose a record, so one that is already here is chosen, not opened. */
  readonly onChoose?: ((row: AvalonEngineRow) => void) | undefined;
}

/** What an act asks for, in a sheet that saves from its bar as every other form here does. */
export function EngineForm(props: EngineFormProps) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const { doable, context } = props;
  const row = props.row ?? undefined;
  const [typed, setTyped] = useState<AvalonEngineDraft>({});
  const begun = { ...avalonFormStart(doable, row, locale), ...typed };
  const liveCountry = useAvalonCountryFirst(props.target, m);
  const country = props.practice ? null : liveCountry;
  // Practice ids may also exist in the live Space. Never resolve those against live records.
  const liveDoable = props.practice ? { ...doable, asks: [] } : doable;
  const [asksCountry] = useState(country !== null);
  const { starts, forms } = useAvalonEngineTold(props.target, liveDoable, begun, row);
  const draft = {
    ...begun,
    ...avalonLocalDraft(doable, starts, locale),
    ...(asksCountry && country === null
      ? avalonFormSettled(doable, begun, props.currency ?? undefined)
      : {}),
    ...typed,
  };
  const dayLook = avalonLookNow(context, useNowMinuteMs());
  const odd = avalonFormOddDays(
    doable,
    avalonFormStart(doable, row, locale),
    draft,
    forms,
    dayLook,
  );
  /** A day that may be a slip is asked about once, before anything is sent. */
  const agreed = useRef<string | null>(null);
  /** Two quick taps bring up one question. */
  const asking = useRef(false);
  const [checked, setChecked] = useState(false);
  /** Files on their way: a save now would leave them behind. */
  const [uploading, setUploading] = useState(0);
  /** Records come one after another: the form stays for the next. */
  const again = useRef(false);
  const [rounds, setRounds] = useState(AVALON_ADD_ROUNDS);
  const last = rounds.added.at(-1);
  /** What the last Undo couldn't take back. */
  const [left, setLeft] = useState<string | null>(null);
  const acts = useEngineActs(async (commands, before, uploads) => {
    const stays = again.current;
    const said = await props.send(commands, before, uploads, stays);
    if (stays && said._tag === "done")
      setRounds((held) => avalonAddNext(held, avalonAdded(commands[0], said)));
    return said;
  });
  const busy = acts.busy !== null;
  const locked = busy || props.adding === true;
  const reportBusy = useEffectEvent((next: boolean) => props.onBusy?.(next));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports saving state to the parent screen so Android back cannot pop the sheet mid-request
  useEffect(() => {
    reportBusy(busy);
  }, [busy]);
  const known = avalonRowCurrency(row);
  const currency = known ?? props.currency ?? undefined;
  const typing = {
    currency,
    locale,
    sure: known !== undefined,
    m,
  };
  const seen =
    row === undefined || acts.over === null
      ? row
      : { ...row, rev: acts.over.rev, cells: { ...row.cells, ...acts.over.cells } };
  const sent = avalonFormCommand(doable, draft, seen, { ...typing, typed });
  const waits = country === null ? null : avalonFormAmount(doable, draft);
  /** Only somebody else can say what the amount is in, and the form says so under it. */
  const stuck = waits !== null && country?.choose === null;
  const unseen = useAvalonEngineUnseen(props.target, liveDoable, draft, row?.id);
  const { answer } = acts;
  const refusal =
    answer?._tag === "refused" ? avalonRefusal(answer, doable, m, props.about?.id, context) : null;
  /** The field it is about says it, so nothing more has to. */
  const named = refusal !== null && refusal.fix.length === 0 ? refusal.field : null;
  const problemOf = (name: string) =>
    refusal?.field === name
      ? refusal.say
      : // The country question under this amount says what it needs.
        checked && !sent.ok && name !== waits
        ? sent.problems[name]
        : undefined;
  const [all, setAll] = useState(false);
  const { first, later: rest } = avalonFormParts(
    doable,
    avalonFormStart(doable, row, locale),
    props.about,
    draft,
    m,
  );
  // A problem is never left behind the fold.
  const open = all || rest.some((field) => problemOf(field.name) !== undefined);
  // "Record payment · ₹10,000": the save button repeats the one amount in it.
  const amounts = doable.asks.filter((field) => field.type._tag === "money");
  const [amount] = amounts;
  const amountIn =
    amounts.length === 1 && amount !== undefined
      ? (avalonAmountCurrency(doable, draft, amount) ?? currency)
      : undefined;
  const read =
    amount !== undefined && amountIn !== undefined
      ? avalonFieldSent({ ...amount, currency: amountIn }, draft[amount.name], typing)
      : null;
  const said =
    read?.ok === true &&
    typeof read.value === "object" &&
    read.value !== null &&
    "minor" in read.value
      ? avalonAmountTexts({ _tag: "money", amounts: [read.value] }, context)[0]
      : undefined;
  const label = doable.id === "edit" ? gt`Save` : doable.label;
  const saves = said === undefined ? label : `${label} · ${said}`;
  const before = engineFormBefore({
    doable,
    row,
    over: acts.over,
    label: doable.id === "edit" ? gt`Changed` : (props.became ?? doable.label),
    stage: props.stage,
  });
  const scroll = useRef<ScrollViewInstance>(null);
  /** A routed sheet's bar lies over the top of the form; practice draws its bar above it. */
  const barOverlap = useBarOverlap();
  const overlap = props.practice ? 0 : barOverlap;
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
  // One that is filled in on its own page opens there next, so another doesn't follow it here.
  const rows =
    doable.id === "add" &&
    props.onChoose === undefined &&
    (props.about !== undefined || doable.holds === undefined);
  const warning = engineStepSays(doable, m, m(AVALON_ENGINE_COPY.cantUndo));
  const saved = () => {
    if (!again.current) return props.onSaved();
    setTyped({});
    setLeft(null);
    setChecked(false);
    agreed.current = null;
    props.onTyped(false);
    setShow({ field: null });
  };
  const undoLast = async (one: AvalonAdded) => {
    setLeft(null);
    const gone = await acts.run(gt`Undo`, one.back, undefined, {
      send: async () => {
        const said = await props.takeBack(one);
        if (said._tag === "done") setLeft(avalonUndoSays(said, m) ?? avalonAlso(said, m));
        return said;
      },
    });
    if (gone) setRounds((held) => avalonAddTakenBack(held, one));
    else setShow({ field: null });
  };
  const save = (more = false) => {
    if (locked || uploading > 0 || stuck) return;
    again.current = more;
    setChecked(true);
    if (waits !== null) return setShow({ field: waits });
    if (!sent.ok) {
      const { problems } = sent;
      return setShow({
        field: [...first, ...rest].find((one) => problems[one.name] !== undefined)?.name ?? null,
      });
    }
    const { command, uploads } = sent;
    if (command === null) return props.onSaved();
    const ask = avalonOddDayAsk(odd, agreed.current, dayLook, label);
    if (ask !== null) {
      if (asking.current) return;
      asking.current = true;
      return void Dialog.confirm({
        title: ask.title,
        message: ask.detail,
        confirmText: ask.action,
        cancelText: ask.cancel,
        onConfirm: () => {
          asking.current = false;
          agreed.current = ask.key;
          save(more);
        },
        onCancel: () => {
          asking.current = false;
          setShow({ field: ask.field });
        },
      });
    }
    void acts.run(doable.label, [command], before, { uploads }).then((done) => {
      if (done) saved();
      else setShow({ field: null });
    });
  };
  const lead = first[0]?.type._tag;
  const alone = doable.asks.length === 1;
  const markOf = avalonFormMark(open ? [...first, ...rest] : first, m);
  const sharedNote =
    row && avalonFormStart(doable, row, locale)["private"] === "yes" && draft["private"] === "no"
      ? m(AVALON_ENGINE_COPY.sharedHistoryNote)
      : null;
  const fields = (asks: ReadonlyArray<AvalonEngineFormField>, leads: boolean) =>
    asks.map((field, index) => (
      <EngineFormField
        key={`${field.name}:${rounds.round}`}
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
        note={
          odd.has(field.name)
            ? avalonOddDaySays(odd.get(field.name)!, dayLook)
            : field.type._tag === "person"
              ? unseen(field.name, m)
              : (field.name === "private" && sharedNote) ||
                avalonFormKept(doable, avalonFormStart(doable, row, locale), draft, field.name, m)
        }
        mark={markOf(field)}
        // Until the country is chosen nobody knows what the amount is in.
        currency={
          country === null ? (avalonAmountCurrency(doable, draft, field) ?? currency) : undefined
        }
        country={props.country}
        closed={props.closed}
        disabled={locked}
        // The first field to type in is the one people came for; picking fields wait for a tap.
        autoFocus={
          leads && index === 0 && (lead === "text" || lead === "number" || lead === "money")
        }
        context={context}
        choices={withEngineChoices(props.choices, (asked, words) =>
          props.choices(asked, words, avalonPickNear(doable.asks, draft, asked.name)),
        )}
        files={props.files}
        uploadFile={props.uploadFile}
        onReleaseUploads={props.onReleaseUploads}
        alone={alone}
        onUploading={(on) => setUploading((count) => Math.max(0, count + (on ? 1 : -1)))}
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
          title={avalonActLabel(doable, m)}
          // The route here is the draft's page: its header and swipe back aren't this form's to set.
          {...(props.practice ? { presentation: "inline" } : { dismissDisabled: locked })}
          onCancel={props.onClose}
          {...(answer?._tag === "same"
            ? {}
            : {
                confirm: {
                  label: saves,
                  onPress: () => save(),
                  loading: busy,
                  disabled: locked || uploading > 0 || stuck,
                },
              })}
        />
      }
    >
      {props.practice ? <Notice message={m(AVALON_SCREEN_COPY.practiceRecordsNotice)} /> : null}
      {acts.problem === null ? null : (
        <Notice tone="danger" message={acts.problem} onDismiss={acts.clear} />
      )}
      {last === undefined ? null : (
        <Notice
          icon="checkmark.circle"
          message={m(AVALON_ENGINE_COPY.addedSoFar(rounds.added.length))}
          action={{ label: gt`Undo`, onPress: () => void undoLast(last), pending: busy }}
        />
      )}
      {left === null ? null : <Notice message={left} onDismiss={() => setLeft(null)} />}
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
      {checked && (!sent.ok || waits !== null) ? (
        <Notice message={gt`Some of this still needs filling in.`} />
      ) : null}
      {warning === null ? null : <Notice icon="info.circle" message={warning} />}
      <ListSection
        {...(lead === "file" && alone ? { title: first[0]?.label } : {})}
        {...(props.says === undefined ? {} : { footer: props.says })}
      >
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
        {rows && !props.practice && answer?._tag !== "same" ? (
          <ListActionRow
            tone="accent"
            label={m(AVALON_ENGINE_COPY.addAnother)}
            icon="plus"
            disabled={locked || uploading > 0 || stuck}
            onPress={() => save(true)}
          />
        ) : null}
      </ListSection>
    </FitSheet>
  );
}
