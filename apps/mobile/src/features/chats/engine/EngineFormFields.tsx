import { kinEngineTime } from "@t3tools/client-runtime/kin/engine/cells";
import type { KinLookContext } from "@t3tools/client-runtime/kin/engine/lookTypes";
import type { KinEngineFormField } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { TextInputInstance } from "react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../../components/ui/ListChoiceRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../../components/ui/ListToggleRow";
import { SearchField } from "../../../components/ui/SearchField";
import { TimeField } from "../../../components/ui/TimeField";
import { useDebouncedValue } from "../../../state/queries";
import { KinDayField } from "../components/KinDayField";
import { KinListPickRow } from "../components/KinListPickRow";
import { KinWorkTextField } from "../components/KinWorkPieces";
import { engineIsMany, type EngineDraft, type EngineOption } from "./engineFields";

/** Records or people whose name matches; null when they couldn't be read. */
export type EngineChoices = (
  field: KinEngineFormField,
  text: string,
) => Promise<ReadonlyArray<EngineOption> | null>;

/** A person or a record, or several: the row says who, and a tap unfolds a search under it. */
function PickField(props: {
  readonly field: KinEngineFormField;
  readonly draft: EngineDraft;
  readonly disabled: boolean;
  readonly choices: EngineChoices;
  readonly onChange: (draft: EngineDraft) => void;
}) {
  const gt = useGT();
  const { field, draft } = props;
  const many = engineIsMany(field.type);
  const input = useRef<TextInputInstance>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [attempt, setAttempt] = useState(0);
  const asked = useDebouncedValue(text, 250);
  const [found, setFound] = useState<ReadonlyArray<EngineOption> | "reading" | "failed">("reading");
  const read = useEffectEvent((words: string) => props.choices(field, words));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for matches while the picker is open, once typing pauses
  useEffect(() => {
    if (!open) return;
    let current = true;
    void read(asked.trim()).then((options) => {
      if (current) setFound(options ?? "failed");
    });
    return () => {
      current = false;
    };
  }, [open, asked, attempt]);
  const picked = new Set(draft.picked.map((one) => one.id));
  const pick = (option: EngineOption) => {
    if (many) {
      props.onChange({
        ...draft,
        picked: picked.has(option.id)
          ? draft.picked.filter((one) => one.id !== option.id)
          : [...draft.picked, option],
      });
      return;
    }
    props.onChange({ ...draft, picked: picked.has(option.id) && !field.need ? [] : [option] });
    setOpen(false);
  };
  const names = draft.picked.map((one) => one.name).join(", ");
  return (
    <>
      <ListRow
        label={field.label}
        {...(names === "" ? { detail: gt`Choose` } : { description: names })}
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
              label={gt`Couldn't load these. Try again`}
              onPress={() => {
                setFound("reading");
                setAttempt(attempt + 1);
              }}
            />
          ) : found.length === 0 ? (
            <ListRowLayout label={gt`Nothing found`} disabled />
          ) : (
            found.map((option) => (
              <ListChoiceRow
                key={option.id}
                label={option.name}
                selected={picked.has(option.id)}
                disabled={props.disabled}
                onPress={() => pick(option)}
              />
            ))
          )}
        </>
      ) : null}
    </>
  );
}

const KEYBOARDS = { phone: "phone", email: "email", web: "plain", address: undefined } as const;

/** One thing a form asks for, in the app's own field for that kind of value. */
export function EngineFormField(props: {
  readonly field: KinEngineFormField;
  readonly draft: EngineDraft;
  readonly problem: string | undefined;
  readonly currency: string | null;
  readonly disabled: boolean;
  readonly autoFocus: boolean;
  readonly context: KinLookContext;
  readonly choices: EngineChoices;
  readonly onChange: (draft: EngineDraft) => void;
}) {
  const gt = useGT();
  const { field, draft, context, disabled } = props;
  const { type } = field;
  const type_ = (text: string) => props.onChange({ ...draft, text });
  const [day = "", time = null] = draft.text.split("T");
  const label = field.need ? field.label : gt`${{ field: field.label }} (optional)`;
  const body = () => {
    switch (type._tag) {
      case "text": {
        const keyboard = type.as === undefined ? undefined : KEYBOARDS[type.as];
        return (
          <KinWorkTextField
            label={label}
            value={draft.text}
            onChangeText={type_}
            disabled={disabled}
            autoFocus={props.autoFocus}
            multiline={type.long === true || type.as === "address"}
            {...(keyboard === undefined ? {} : { keyboard })}
          />
        );
      }
      case "number":
        return (
          <KinWorkTextField
            label={type.unit === undefined ? label : `${label}, ${type.unit}`}
            value={draft.text}
            onChangeText={type_}
            disabled={disabled}
            autoFocus={props.autoFocus}
            keyboard={field.signed ? "numbers" : "decimal"}
          />
        );
      case "money":
        return (
          <KinWorkTextField
            label={props.currency === null ? label : `${label}, ${props.currency}`}
            value={draft.text}
            onChangeText={type_}
            disabled={disabled}
            autoFocus={props.autoFocus}
            keyboard="numbers"
          />
        );
      case "date":
        return (
          <>
            <KinDayField
              label={label}
              icon="calendar"
              day={day === "" ? null : day}
              zone={context.zone ?? null}
              now={new Date(context.now)}
              none={field.need ? null : gt`No date`}
              disabled={disabled}
              onPick={(next) =>
                type_(next === null ? "" : time === null ? next : `${next}T${time}`)
              }
            />
            {type.time && day !== "" ? (
              <TimeField
                label={gt({ context: "time of day" })`Time`}
                time={time}
                shown={
                  time === null
                    ? gt`Any time`
                    : (kinEngineTime(`${day}T${time}`, context) ?? undefined)
                }
                disabled={disabled}
                onPick={(next) => type_(`${day}T${next}`)}
              />
            ) : null}
          </>
        );
      case "choice":
        return (
          <KinListPickRow
            label={label}
            shown={type.of.find((one) => one.id === draft.text)?.label ?? null}
            current={draft.text === "" ? null : draft.text}
            choices={type.of.map((one) => ({ value: one.id, label: one.label }))}
            disabled={disabled}
            onPick={(next) => type_(next ?? "")}
          />
        );
      case "yesno":
        return (
          <ListToggleRow
            label={field.label}
            value={draft.text === "true"}
            disabled={disabled}
            onValueChange={(next) => type_(String(next))}
          />
        );
      case "person":
      case "link":
        return (
          <PickField
            field={{ ...field, label }}
            draft={draft}
            disabled={disabled}
            choices={props.choices}
            onChange={props.onChange}
          />
        );
      case "file":
        return (
          <ListRowLayout
            label={label}
            description={gt`Files can't be added from this form on a phone yet.`}
            disabled
          />
        );
    }
  };
  return (
    <>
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
    </>
  );
}
