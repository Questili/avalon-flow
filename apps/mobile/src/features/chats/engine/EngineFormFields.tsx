import { kinEngineTime } from "@t3tools/client-runtime/kin/engine/cells";
import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import type { KinDraftValue } from "@t3tools/client-runtime/kin/engine/forms";
import type { KinCellPart, KinLookContext } from "@t3tools/client-runtime/kin/engine/lookTypes";
import { kinPickAddLabel, type KinPickAdd } from "@t3tools/client-runtime/kin/engine/picks";
import { kinRetryText } from "@t3tools/client-runtime/kin/kinAnswers";
import type { KinEngineFormField } from "@t3tools/contracts";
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
import { KinDayField } from "../components/KinDayField";
import { KinListPickRow } from "../components/KinListPickRow";
import { KinWorkTextField } from "../components/KinWorkPieces";
import type { EngineAdd } from "./engineAdds";
import { FITS_BESIDE } from "./EngineBlocks";

export interface EngineFound {
  readonly options: ReadonlyArray<KinCellPart>;
  /** Set when one of these can be added from here. */
  readonly add?: KinPickAdd | null;
  /** What the host says when there is nothing to choose, with who can add one. */
  readonly none?: string;
}
/** Records, people or files whose name matches; null when they couldn't be read. */
export type EngineChoices = (
  field: KinEngineFormField,
  text: string,
) => Promise<EngineFound | null>;

/** Picks and uploads files from this phone into company Files, returning their file parts. */
export type EngineFileUpload = (
  from: "file" | "photo",
) => Promise<
  | { readonly ok: true; readonly files: ReadonlyArray<KinCellPart> }
  | { readonly ok: false; readonly problem: string }
>;

/** A person, record or file, or several: the row says what's picked, and a tap unfolds search under it. */
function PickField(props: {
  readonly field: KinEngineFormField;
  readonly held: ReadonlyArray<KinCellPart>;
  readonly disabled: boolean;
  readonly choices: EngineChoices;
  readonly uploadFile?: EngineFileUpload | undefined;
  readonly onAdd: EngineAdd;
  readonly onChange: (held: ReadonlyArray<KinCellPart>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { fontScale } = useWindowDimensions();
  const { field } = props;
  const many = "many" in field.type && field.type.many === true;
  const isFile = field.type._tag === "file";
  const input = useRef<TextInputInstance>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadProblem, setUploadProblem] = useState<string | null>(null);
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
  const pick = (option: KinCellPart) => {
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
  const addLabel = kinPickAddLabel(
    { options: (listed?.options ?? []).map((one) => ({ id: one.id ?? "", name: one.text })), add },
    text,
    m,
  );
  const take = (made: KinCellPart) => {
    props.onChange(many ? [...held.filter((one) => one.id !== made.id), made] : [made]);
    setText("");
    setAdded((count) => count + 1);
    setOpen(many);
  };
  const upload = async (from: "file" | "photo") => {
    if (props.uploadFile === undefined || uploading || props.disabled) return;
    setUploading(true);
    setUploadProblem(null);
    const out = await props.uploadFile(from);
    setUploading(false);
    if (!out.ok) return setUploadProblem(out.problem);
    if (out.files.length === 0) return;
    const next = many
      ? [...held, ...out.files.filter((one) => !picked.has(one.id))]
      : [out.files[0]!];
    props.onChange(next);
    if (!many) setOpen(false);
  };
  const names = held.map((one) => one.text).join(", ");
  const limit = fontScale >= 1.3 ? 10 : FITS_BESIDE;
  return (
    <>
      <ListRow
        {...(isFile ? { icon: "doc" as const } : {})}
        label={field.label}
        {...(names === ""
          ? { detail: gt`Choose` }
          : names.length <= limit
            ? { detail: names }
            : { description: names })}
        disabled={props.disabled || uploading}
        onPress={() => setOpen(!open)}
      />
      {open ? (
        <>
          {isFile && held.length > 0
            ? held.map((one) => (
                <ListActionRow
                  key={`held:${one.id ?? one.text}`}
                  icon="xmark"
                  tone="danger"
                  label={gt`Remove ${{ name: one.text }}`}
                  disabled={props.disabled || uploading}
                  onPress={() => props.onChange(held.filter((item) => item.id !== one.id))}
                />
              ))
            : null}
          {isFile && props.uploadFile !== undefined ? (
            <>
              <ListActionRow
                icon="doc"
                tone="accent"
                label={gt`Upload a file`}
                loading={uploading}
                disabled={props.disabled || uploading}
                onPress={() => void upload("file")}
              />
              <ListActionRow
                icon="photo"
                tone="accent"
                label={gt`Upload a photo`}
                disabled={props.disabled || uploading}
                onPress={() => void upload("photo")}
              />
              {uploadProblem === null ? null : (
                <Text
                  textRole="footnote"
                  accessibilityLiveRegion="polite"
                  className="px-4 pb-2 text-danger-foreground"
                >
                  {uploadProblem}
                </Text>
              )}
            </>
          ) : null}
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
              label={kinRetryText(gt`Couldn't load these.`, m)}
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
                selected={picked.has(option.id)}
                disabled={props.disabled || uploading}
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

const KEYBOARDS = { phone: "phone", email: "email", web: "plain", address: undefined } as const;

/** One thing a form asks for, in the app's own field for that kind of value. */
export function EngineFormField(props: {
  /** Where the field is, for a form that has to scroll to it. */
  readonly boxRef?: Ref<ComponentRef<typeof View>>;
  readonly field: KinEngineFormField;
  readonly value: KinDraftValue;
  readonly problem: string | undefined;
  readonly currency: string | undefined;
  readonly disabled: boolean;
  readonly autoFocus: boolean;
  readonly context: KinLookContext;
  readonly choices: EngineChoices;
  readonly uploadFile?: EngineFileUpload | undefined;
  readonly onAdd: EngineAdd;
  readonly onChange: (value: KinDraftValue) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { field, value, context, disabled, onChange } = props;
  const { type } = field;
  const text = typeof value === "string" ? value : "";
  const [day = "", time = null] = text.split("T");
  const { label } = field;
  const body = () => {
    switch (type._tag) {
      case "text": {
        const keyboard = type.as === undefined ? undefined : KEYBOARDS[type.as];
        return (
          <KinWorkTextField
            label={label}
            hint={type.many ? m(KIN_ENGINE_COPY.several) : undefined}
            value={text}
            onChangeText={onChange}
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
            value={text}
            onChangeText={onChange}
            disabled={disabled}
            autoFocus={props.autoFocus}
            keyboard={field.signed ? "numbers" : "decimal"}
          />
        );
      case "money":
        return (
          <KinWorkTextField
            label={props.currency === undefined ? label : `${label}, ${props.currency}`}
            value={text}
            onChangeText={onChange}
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
              icon="calendar.badge.clock"
              {...(day === "" && field.need ? { detail: gt`Choose` } : {})}
              day={day === "" ? null : day}
              zone={context.zone ?? null}
              now={new Date(context.now)}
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
                    : (kinEngineTime(`${day}T${time}`, context) ?? undefined)
                }
                disabled={disabled}
                onPick={(next) => onChange(`${day}T${next}`)}
              />
            ) : null}
          </>
        );
      case "choice":
        return (
          <KinListPickRow
            labelFirst
            needs={field.need ? gt`Choose` : undefined}
            label={label}
            shown={type.of.find((one) => one.id === text)?.label ?? null}
            current={text === "" ? null : text}
            choices={type.of.map((one) => ({ value: one.id, label: one.label }))}
            disabled={disabled}
            onPick={(next) => onChange(next ?? "")}
          />
        );
      case "yesno":
        return (
          <ListToggleRow
            label={field.label}
            value={value === true}
            disabled={disabled}
            onValueChange={onChange}
          />
        );
      case "person":
      case "link":
      case "file":
        return (
          <PickField
            field={field}
            held={typeof value === "object" ? value : []}
            disabled={disabled}
            choices={props.choices}
            uploadFile={props.uploadFile}
            onAdd={props.onAdd}
            onChange={onChange}
          />
        );
    }
  };
  return (
    <View ref={props.boxRef} collapsable={false}>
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
    </View>
  );
}
