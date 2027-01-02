import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import { avalonEngineTime, avalonZoneBeside } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
  avalonCurrencyName,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import {
  avalonClearDateTime,
  avalonCurrencyFirst,
  avalonIsSwitch,
  avalonPlaceHint,
  avalonSwitched,
  type AvalonDraftValue,
} from "@t3tools/client-runtime/avalon/engine/forms";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import type {
  AvalonCellPart,
  AvalonLookContext,
} from "@t3tools/client-runtime/avalon/engine/lookTypes";
import {
  avalonPickAddLabel,
  type AvalonPickAdd,
  type AvalonPickNear,
  type AvalonPickOption,
} from "@t3tools/client-runtime/avalon/engine/picks";
import { avalonAmountTyped } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonEngineFormField } from "@t3tools/contracts/avalonEngine";
import { avalonPlaces, avalonPlacesLike } from "@t3tools/contracts/avalonPlaces";
import { useGT, useMessages } from "gt-react-native";
import { type ComponentRef, type Ref, useEffect, useEffectEvent, useRef, useState } from "react";
import { type TextInputInstance, useWindowDimensions, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { SearchField } from "../../../components/ui/SearchField";
import { TimeField } from "../../../components/ui/TimeField";
import { useHardwareBack } from "../../../lib/backHandler";
import { useDebouncedValue } from "../../../state/queries";
import { AvalonCodePicker } from "../components/AvalonCountryPicker";
import { AvalonDayField } from "../components/AvalonDayField";
import { AvalonListPickRow } from "../components/AvalonListPickRow";
import { AvalonWorkTextField } from "../components/AvalonWorkPieces";
import type { EngineAdd } from "./engineAdds";
import { FITS_BESIDE } from "./EngineBlocks";
import { EngineFileField, type EngineFileChoices, type EngineFileUpload } from "./EngineFileField";
import {
  beginPickerSearch,
  initialPickerSearch,
  pickerSearchView,
  settlePickerSearch,
  type PickerSearchState,
} from "./enginePickerSearch";

export interface EngineFound {
  readonly options: ReadonlyArray<AvalonCellPart & Pick<AvalonPickOption, "beside">>;
  /** Set when one of these can be added from here. */
  readonly add?: AvalonPickAdd | null;
  /** What the host says when there is nothing to choose, with who can add one. */
  readonly none?: string;
}
/** Records or people whose name matches; null when they couldn't be read. */
export type EngineChoices = ((
  field: AvalonEngineFormField,
  text: string,
  /** What the form's other fields point at: what goes with it comes first. */
  near?: AvalonPickNear,
) => Promise<EngineFound | null>) & {
  /** Changes whenever the people directory arrives or updates, so person pickers re-read cleanly. */
  readonly directoryKey?: string | undefined;
};

/** Wraps `choices` while keeping its directory revision metadata intact. */
export const withEngineChoices = (
  choices: EngineChoices,
  read: (
    field: AvalonEngineFormField,
    text: string,
    near?: AvalonPickNear,
  ) => Promise<EngineFound | null>,
): EngineChoices =>
  Object.assign(
    read,
    choices.directoryKey === undefined ? {} : { directoryKey: choices.directoryKey },
  );

/** A person or record, or several: the row says what's picked, and a tap unfolds search under it. */
function PickField(props: {
  readonly field: AvalonEngineFormField;
  readonly held: ReadonlyArray<AvalonCellPart>;
  readonly mark: string | null;
  readonly disabled: boolean;
  readonly choices: EngineChoices;
  readonly onAdd: EngineAdd;
  readonly onChange: (held: ReadonlyArray<AvalonCellPart>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { fontScale } = useWindowDimensions();
  const { field } = props;
  const many = "many" in field.type && field.type.many === true;
  const input = useRef<TextInputInstance>(null);
  const mounted = useRef(true);
  const generationRef = useRef(0);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const asked = useDebouncedValue(text, 250);
  const [found, setFound] = useState<PickerSearchState<EngineFound>>(() => initialPickerSearch());
  /** Goes up when one was added from here, so the list is read again with it in. */
  const [added, setAdded] = useState(0);
  /** Goes up on an explicit Retry so Retry runs through the same cancellable, stamped read. */
  const [attempt, setAttempt] = useState(0);
  const [adding, setAdding] = useState(false);
  const directoryKey = field.type._tag === "person" ? (props.choices.directoryKey ?? "") : "";
  const read = useEffectEvent(async (words: string, _trigger: string) => {
    try {
      return await props.choices(field, words);
    } catch {
      return null;
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mounted state for async linked-add completion
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const view = pickerSearchView(found, text);
  const listed = view._tag === "ready" ? view.data : null;
  // One added a moment ago may be named only once the host has listed it.
  const held = props.held.map((one) => listed?.options.find((other) => other.id === one.id) ?? one);
  useHardwareBack(open, () => {
    setOpen(false);
    return true;
  });
  const query = asked.trim();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for matches while the picker is open, once typing pauses or directory arrives
  useEffect(() => {
    if (!open && added === 0) return;
    const generation = (generationRef.current += 1);
    setFound(beginPickerSearch(query, generation));
    let current = true;
    void read(query, `${added}:${attempt}:${directoryKey}`).then((data) => {
      if (current) setFound((prev) => settlePickerSearch(prev, { query, generation, data }));
    });
    return () => {
      current = false;
      generationRef.current += 1;
    };
  }, [open, query, added, attempt, directoryKey]);
  const picked = new Set(held.map((one) => one.id));
  const pick = (option: AvalonCellPart) => {
    if (many) {
      props.onChange(
        picked.has(option.id) ? held.filter((one) => one.id !== option.id) : [...held, option],
      );
      return;
    }
    props.onChange(picked.has(option.id) && !field.need ? [] : [option]);
    setOpen(false);
  };
  // Only once the host has answered for these very words, so nobody adds what is already there.
  const add = listed === null ? null : (listed.add ?? null);
  const addLabel = avalonPickAddLabel(
    { options: (listed?.options ?? []).map((one) => ({ id: one.id ?? "", name: one.text })), add },
    text,
    m,
  );
  const take = useEffectEvent((made: AvalonCellPart) => {
    if (!mounted.current) return;
    props.onChange(many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setText("");
    setAdded((count) => count + 1);
    setOpen(many);
  });
  const runAdd = () => {
    if (add === null || props.disabled || adding) return;
    setAdding(true);
    void Promise.resolve()
      .then(() => props.onAdd(add, text, take))
      .catch(() => undefined)
      .finally(() => {
        if (mounted.current) setAdding(false);
      });
  };
  const names = held.map((one) => one.text).join(", ");
  const limit = fontScale >= 1.3 ? 10 : FITS_BESIDE;
  return (
    <>
      <ListRow
        label={field.label}
        {...(names === ""
          ? { detail: props.mark ?? gt`Choose` }
          : names.length <= limit
            ? { detail: names }
            : { description: names })}
        disabled={props.disabled}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <>
          <View className="px-4 pb-2">
            <SearchField
              inputRef={input}
              autoFocus={false}
              accessibilityLabel={gt`Search ${{ field: field.label }}`}
              clearAccessibilityLabel={gt`Clear`}
              placeholder={gt`Search`}
              value={text}
              onChangeText={setText}
            />
          </View>
          {view._tag === "reading" ? (
            <View
              className="items-center py-4"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Loading`}
            >
              <AppActivityIndicator />
            </View>
          ) : view._tag === "failed" ? (
            <ListActionRow
              tone="accent"
              label={avalonRetryText(gt`Couldn't load these.`, m)}
              onPress={() => setAttempt((count) => count + 1)}
            />
          ) : view.data.options.length === 0 ? (
            addLabel === null ? (
              <ListRowLayout label={view.data.none ?? gt`Nothing found`} disabled />
            ) : null
          ) : (
            view.data.options.map((option) => (
              <ListChoiceRow
                key={option.id}
                label={option.text}
                {...(option.beside === undefined ? {} : { description: option.beside })}
                selected={picked.has(option.id)}
                disabled={props.disabled}
                onPress={() => pick(option)}
              />
            ))
          )}
          {add === null || addLabel === null ? null : (
            <ListActionRow
              icon="plus"
              tone="accent"
              label={addLabel}
              loading={adding}
              disabled={props.disabled || adding}
              onPress={runAdd}
            />
          )}
        </>
      ) : null}
    </>
  );
}

const KEYBOARDS = { phone: "phone", email: "email", web: "plain" } as const;
const keyboardFor = (as: string | undefined) =>
  as !== undefined && Object.hasOwn(KEYBOARDS, as)
    ? KEYBOARDS[as as keyof typeof KEYBOARDS]
    : undefined;

/** One thing a form asks for, in the app's own field for that kind of value. */
export function EngineFormField({
  boxRef,
  ...props
}: {
  /** Where the field is, for a form that has to scroll to it. */
  readonly boxRef?: Ref<ComponentRef<typeof View>>;
  readonly field: AvalonEngineFormField;
  readonly value: AvalonDraftValue;
  readonly problem: string | undefined;
  /** Worth knowing about what is picked, and no reason not to. */
  readonly note?: string | null;
  /** Something to settle before what was typed here can be saved. */
  readonly ask?: React.ReactNode;
  /** What it says while it is blank: that it must be filled in, or may be left. */
  readonly mark?: string | null;
  readonly currency: string | undefined;
  /** The company's own, which says what places there are to pick. */
  readonly country: string | null | undefined;
  readonly closed: AvalonClosedDays;
  readonly disabled: boolean;
  readonly autoFocus: boolean;
  readonly context: AvalonLookContext;
  readonly choices: EngineChoices;
  readonly files: EngineFileChoices;
  readonly uploadFile: EngineFileUpload;
  readonly onReleaseUploads?: ((ids: ReadonlyArray<string>) => void) | undefined;
  readonly onUploading: (uploading: boolean) => void;
  /** The form asks nothing else. */
  readonly alone: boolean;
  readonly onAdd: EngineAdd;
  readonly onChange: (value: AvalonDraftValue) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { field, value, context, disabled, onChange } = props;
  const { type } = field;
  const text = typeof value === "string" ? value : "";
  const [day = "", time = null] = text.split("T");
  const [clearedTime, setClearedTime] = useState(0);
  const { label } = field;
  const { mark = null } = props;
  const body = () => {
    if (avalonIsSwitch(field))
      return (
        <ListToggleRow
          label={label}
          value={value === avalonSwitched(field, true)}
          disabled={disabled}
          onValueChange={(on) => onChange(avalonSwitched(field, on))}
        />
      );
    switch (type._tag) {
      case "text": {
        if (type.as === "place" && type.many !== true && avalonPlaces(props.country).length > 0) {
          const hint = m(avalonPlaceHint(field, props.country));
          return (
            <>
              <AvalonCodePicker
                label={label}
                detail={text === "" ? (mark ?? gt`Choose`) : text}
                find={gt`Search ${{ field: label }}`}
                clear={gt`Clear`}
                none={gt`Nothing found`}
                choices={(query) => avalonPlacesLike(props.country, query)}
                chosen={(place) => place.name === text}
                disabled={disabled}
                onPick={(place) => onChange(place.name === text && !field.need ? "" : place.name)}
              />
              {hint === null ? null : (
                <Text textRole="footnote" className="px-4 pb-3 text-foreground-muted">
                  {hint}
                </Text>
              )}
            </>
          );
        }
        const keyboard = keyboardFor(type.as);
        return (
          <AvalonWorkTextField
            label={label}
            hint={type.many ? m(AVALON_ENGINE_COPY.several) : undefined}
            value={text}
            onChangeText={onChange}
            disabled={disabled}
            autoFocus={props.autoFocus}
            {...(mark === null ? {} : { placeholder: mark })}
            multiline={type.long === true || type.as === "address"}
            {...(keyboard === undefined ? {} : { keyboard })}
          />
        );
      }
      case "number":
        return (
          <AvalonWorkTextField
            label={type.unit === undefined ? label : `${label}, ${type.unit}`}
            value={text}
            onChangeText={onChange}
            disabled={disabled}
            autoFocus={props.autoFocus}
            {...(mark === null ? {} : { placeholder: mark })}
            keyboard={field.signed ? "numbers" : "decimal"}
          />
        );
      case "money":
        return (
          <AvalonWorkTextField
            label={props.currency === undefined ? label : `${label}, ${props.currency}`}
            hint={avalonAmountTyped(text, props.currency, context.locale) ?? undefined}
            value={text}
            onChangeText={onChange}
            disabled={disabled}
            autoFocus={props.autoFocus}
            {...(mark === null ? {} : { placeholder: mark })}
            keyboard="numbers"
          />
        );
      case "date":
        return (
          <>
            <AvalonDayField
              label={label}
              {...(day === "" && field.need ? { detail: mark ?? gt`Choose` } : {})}
              day={day === "" ? null : day}
              zone={context.zone ?? null}
              now={new Date(context.now)}
              closed={props.closed}
              none={field.need ? null : gt`No date`}
              disabled={disabled}
              onPick={(next) =>
                onChange(next === null ? "" : time === null ? next : `${next}T${time}`)
              }
            />
            {type.time && day !== "" ? (
              <>
                <TimeField
                  key={clearedTime}
                  label={gt({ context: "time of day" })`Time`}
                  time={time}
                  shown={
                    time === null
                      ? gt`Any time`
                      : [
                          avalonEngineTime(`${day}T${time}`, context),
                          avalonZoneBeside(day, context),
                        ]
                          .filter(Boolean)
                          .join(" ")
                  }
                  is24Hour={avalonEngineTime(`${day}T13:00`, context)?.includes("13")}
                  disabled={disabled}
                  onPick={(next) => onChange(`${day}T${next}`)}
                />
                {time === null ? null : (
                  <ListActionRow
                    icon="xmark"
                    tone="accent"
                    label={gt`Any time`}
                    accessibilityLabel={gt`Clear time for ${{ field: label }}`}
                    disabled={disabled}
                    onPress={() => {
                      setClearedTime((count) => count + 1);
                      onChange(avalonClearDateTime(text));
                    }}
                  />
                )}
              </>
            ) : null}
          </>
        );
      case "choice": {
        const currencies = avalonCurrencyFirst(field);
        if (currencies !== null)
          return (
            <AvalonCodePicker
              label={label}
              detail={text === "" ? (mark ?? gt`Choose`) : avalonCurrencyName(text)}
              find={m(AVALON_ENGINE_MAIL_COPY.findCurrency)}
              clear={gt`Clear`}
              none={m(AVALON_ENGINE_MAIL_COPY.noCurrencyFound)}
              choices={(query) => avalonCurrenciesFound(avalonCurrencyChoices(currencies), query)}
              chosen={(one) => one.code === text}
              disabled={disabled}
              onPick={(one) => onChange(one.code)}
            />
          );
        return (
          <AvalonListPickRow
            labelFirst
            needs={field.need ? (mark ?? gt`Choose`) : undefined}
            label={label}
            shown={type.of.find((one) => one.id === text)?.label ?? null}
            current={text === "" ? null : text}
            choices={type.of.map((one) => ({ value: one.id, label: one.label }))}
            disabled={disabled}
            onPick={(next) => onChange(next ?? "")}
          />
        );
      }
      case "person":
      case "link":
        return (
          <PickField
            field={field}
            mark={mark}
            held={typeof value === "object" ? value : []}
            disabled={disabled}
            choices={props.choices}
            onAdd={props.onAdd}
            onChange={onChange}
          />
        );
      case "file":
        return (
          <EngineFileField
            field={field}
            held={typeof value === "object" ? value : []}
            disabled={disabled}
            alone={props.alone}
            choices={props.files}
            upload={props.uploadFile}
            onReleaseUploads={props.onReleaseUploads}
            onUploading={props.onUploading}
            onChange={onChange}
          />
        );
    }
  };
  return (
    <View ref={boxRef} collapsable={false}>
      {body()}
      {props.problem === undefined ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-4 pb-3 text-danger-foreground"
        >
          {props.problem}
        </Text>
      )}
      {props.ask}
      {props.note == null ? null : (
        <Text
          textRole="footnote"
          accessibilityLiveRegion="polite"
          className="px-4 pb-3 text-foreground-muted"
        >
          {props.note}
        </Text>
      )}
    </View>
  );
}
