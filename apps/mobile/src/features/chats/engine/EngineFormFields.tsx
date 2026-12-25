import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import { avalonEngineTime, avalonZoneBeside } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
  avalonCurrencyName,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import {
  avalonCurrencyFirst,
  avalonIsSwitch,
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
import { avalonPlaces, avalonPlacesLike, type AvalonEngineFormField } from "@t3tools/contracts";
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

export interface EngineFound {
  readonly options: ReadonlyArray<AvalonCellPart & Pick<AvalonPickOption, "beside">>;
  /** Set when one of these can be added from here. */
  readonly add?: AvalonPickAdd | null;
  /** What the host says when there is nothing to choose, with who can add one. */
  readonly none?: string;
}
/** Records or people whose name matches; null when they couldn't be read. */
export type EngineChoices = (
  field: AvalonEngineFormField,
  text: string,
  /** What the form's other fields point at: what goes with it comes first. */
  near?: AvalonPickNear,
) => Promise<EngineFound | null>;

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
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const asked = useDebouncedValue(text, 250);
  const [found, setFound] = useState<
    (EngineFound & { readonly words: string }) | "reading" | "failed"
  >("reading");
  /** Goes up when one was added from here, so the list is read again with it in. */
  const [added, setAdded] = useState(0);
  const read = useEffectEvent(async (words: string) => {
    const now = await props.choices(field, words);
    return now === null ? ("failed" as const) : { ...now, words };
  });
  const listed = typeof found === "object" ? found : null;
  // One added a moment ago may be named only once the host has listed it.
  const held = props.held.map((one) => listed?.options.find((other) => other.id === one.id) ?? one);
  useHardwareBack(open, () => {
    setOpen(false);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for matches while the picker is open, once typing pauses
  useEffect(() => {
    if (!open && added === 0) return;
    let current = true;
    void read(asked.trim()).then((now) => {
      if (current) setFound(now);
    });
    return () => {
      current = false;
    };
  }, [open, asked, added]);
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
  const add = listed?.words === text.trim() ? (listed.add ?? null) : null;
  const addLabel = avalonPickAddLabel(
    { options: (listed?.options ?? []).map((one) => ({ id: one.id ?? "", name: one.text })), add },
    text,
    m,
  );
  const take = (made: AvalonCellPart) => {
    props.onChange(many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setText("");
    setAdded((count) => count + 1);
    setOpen(many);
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
          {found === "reading" ? (
            <View
              className="items-center py-4"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Loading`}
            >
              <AppActivityIndicator />
            </View>
          ) : found === "failed" ? (
            <ListActionRow
              tone="accent"
              label={avalonRetryText(gt`Couldn't load these.`, m)}
              onPress={() => {
                setFound("reading");
                void read(text.trim()).then(setFound);
              }}
            />
          ) : found.options.length === 0 ? (
            addLabel === null ? (
              <ListRowLayout label={found.none ?? gt`Nothing found`} disabled />
            ) : null
          ) : (
            found.options.map((option) => (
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
              disabled={props.disabled}
              onPress={() => props.onAdd(add, text, take)}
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
        if (type.as === "place" && type.many !== true && avalonPlaces(props.country).length > 0)
          return (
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
          );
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
            hint={avalonAmountTyped(text, props.currency) ?? undefined}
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
              <TimeField
                label={gt({ context: "time of day" })`Time`}
                time={time}
                shown={
                  time === null
                    ? gt`Any time`
                    : [avalonEngineTime(`${day}T${time}`, context), avalonZoneBeside(day, context)]
                        .filter(Boolean)
                        .join(" ")
                }
                is24Hour={avalonEngineTime(`${day}T13:00`, context)?.includes("13")}
                disabled={disabled}
                onPick={(next) => onChange(`${day}T${next}`)}
              />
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
