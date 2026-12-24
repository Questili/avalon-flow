import {
  AVALON_ENGINE_FILES,
  avalonFilesAdded,
  avalonRecordFileLook,
  type AvalonRecordFileLook,
} from "@t3tools/client-runtime/avalon/engine/files";
import type { AvalonCellPart } from "@t3tools/client-runtime/avalon/engine/lookTypes";
import { avalonRetryText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FILES } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonEngineFormField } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { SearchField } from "../../../components/ui/SearchField";
import { useHardwareBack } from "../../../lib/backHandler";
import { useDebouncedValue } from "../../../state/queries";
import { AvalonFilePicture } from "../components/AvalonFilePicture";
import type { AvalonCapture } from "../state/avalonFilesLocal";
import { useAvalonCamera } from "../state/useAvalonCamera";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** Files in the company's Files whose name matches; null when they couldn't be read. */
export type EngineFileChoices = (text: string) => Promise<ReadonlyArray<AvalonCellPart> | null>;

/** Picks or takes files on this phone and uploads them, to travel with the save. */
export type EngineFileUpload = (
  from: "file" | "photo" | AvalonCapture,
  many: boolean,
) => Promise<
  | { readonly ok: true; readonly files: ReadonlyArray<AvalonCellPart> }
  | { readonly ok: false; readonly problem: string }
>;

export const engineFileIcon = (look: Pick<AvalonRecordFileLook, "icon">): AppSymbolName =>
  look.icon === "image" ? "photo" : look.icon === "file" ? "doc" : "doc.text";

/** Past this a picture's bytes are read only once someone opens it. */
const PICTURE_MAX_BYTES = 6 * 1024 * 1024;

/** One file on a record; a tap opens it where Files would. */
export function EngineFileRow(props: {
  readonly target: AvalonWorkTarget | null;
  readonly part: AvalonCellPart;
  /** The field it is in. */
  readonly label: string;
  readonly onOpen: (id: string, name: string) => void;
}) {
  const { part, target } = props;
  const m = useMessages();
  const look = avalonRecordFileLook(part, m);
  const { id } = part;
  const words = {
    label: part.text,
    description: `${props.label} · ${look.line}`,
    ...(target !== null &&
    id !== null &&
    look.opens &&
    look.icon === "image" &&
    (part.file?.bytes ?? 0) <= PICTURE_MAX_BYTES
      ? { meta: <AvalonFilePicture target={target} id={id} /> }
      : { icon: engineFileIcon(look) }),
  };
  return look.opens && id !== null ? (
    <ListRow {...words} onPress={() => props.onOpen(id, part.text)} />
  ) : (
    <ListRowLayout {...words} />
  );
}

/** A form's file field: what it holds, then a photo, a file from this phone, or one in Files. */
export function EngineFileField(props: {
  readonly field: AvalonEngineFormField;
  readonly held: ReadonlyArray<AvalonCellPart>;
  readonly disabled: boolean;
  /** The form asks nothing else, so the ways to add one are in sight. */
  readonly alone: boolean;
  readonly choices: EngineFileChoices;
  readonly upload: EngineFileUpload;
  readonly onUploading: (uploading: boolean) => void;
  readonly onChange: (held: ReadonlyArray<AvalonCellPart>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { field, held } = props;
  const many = field.type._tag === "file" && field.type.many;
  const { camera, captureMedia } = useAvalonCamera();
  const input = useRef<TextInputInstance>(null);
  const [open, setOpen] = useState(props.alone);
  const [text, setText] = useState("");
  const [sending, setSending] = useState<"file" | "photo" | "camera" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useDebouncedValue(text, 250);
  const [found, setFound] = useState<ReadonlyArray<AvalonCellPart> | "reading" | "failed">(
    "reading",
  );
  const read = useEffectEvent((words: string) => props.choices(words));
  useHardwareBack(open && !props.alone, () => {
    setOpen(false);
    return true;
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for files by name while the field is open, once typing pauses
  useEffect(() => {
    if (!open) return;
    let current = true;
    void read(asked.trim()).then((options) => {
      if (current) setFound(options ?? "failed");
    });
    return () => {
      current = false;
    };
  }, [open, asked]);
  const off = props.disabled || sending !== null;
  const add = (added: ReadonlyArray<AvalonCellPart>) => {
    props.onChange(avalonFilesAdded(held, added, many));
    if (!many && !props.alone) setOpen(false);
  };
  // What the field holds may have changed by the time an upload ends.
  const arrived = useEffectEvent(add);
  const send = async (from: "file" | "photo" | "camera") => {
    if (off) return;
    setSending(from);
    setProblem(null);
    props.onUploading(true);
    const out = await props.upload(from === "camera" ? { capture: captureMedia } : from, many);
    props.onUploading(false);
    setSending(null);
    if (!out.ok) return setProblem(out.problem);
    if (out.files.length > 0) arrived(out.files);
  };
  const ways = [
    { from: "camera", icon: "camera", label: gt`Take a photo` },
    { from: "photo", icon: "photo", label: gt`Choose a photo` },
    { from: "file", icon: "doc", label: gt`Upload a file` },
  ] as const;
  const options =
    typeof found === "string"
      ? found
      : found.filter((one) => !held.some((other) => other.id === one.id));
  const names = held.map((one) => one.text).join(", ");
  return (
    <>
      {props.alone ? null : (
        <ListRow
          icon="doc"
          label={field.label}
          {...(names === "" ? { detail: gt`Add` } : { description: names })}
          disabled={off}
          onPress={() => setOpen(!open)}
        />
      )}
      {open ? (
        <>
          {held.map((one) => {
            const look = avalonRecordFileLook(one, m);
            return (
              <View key={one.id ?? one.text}>
                <ListRowLayout
                  icon={engineFileIcon(look)}
                  label={one.text}
                  description={look.line}
                />
                <ListActionRow
                  icon="xmark"
                  tone="danger"
                  label={m(AVALON_ENGINE_FILES.takeOff(one.text))}
                  disabled={off}
                  onPress={() => props.onChange(held.filter((other) => other !== one))}
                />
              </View>
            );
          })}
          {ways.map((way) => (
            <ListActionRow
              key={way.from}
              icon={way.icon}
              tone="accent"
              label={way.label}
              loading={sending === way.from}
              disabled={off}
              onPress={() => void send(way.from)}
            />
          ))}
          {problem === null ? null : (
            <Text
              textRole="footnote"
              accessibilityLiveRegion="polite"
              className="px-4 pb-2 text-danger-foreground"
            >
              {problem}
            </Text>
          )}
          <View className="px-4 pt-1 pb-2">
            <SearchField
              inputRef={input}
              autoFocus={false}
              accessibilityLabel={m(AVALON_FILES.search)}
              clearAccessibilityLabel={gt`Clear`}
              placeholder={m(AVALON_ENGINE_FILES.fromFiles)}
              value={text}
              onChangeText={setText}
            />
          </View>
          {options === "reading" ? (
            <View
              className="items-center py-4"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel={gt`Loading`}
            >
              <AppActivityIndicator />
            </View>
          ) : options === "failed" ? (
            <ListActionRow
              tone="accent"
              label={avalonRetryText(gt`Couldn't load these.`, m)}
              onPress={() => {
                setFound("reading");
                void props.choices(text.trim()).then((next) => setFound(next ?? "failed"));
              }}
            />
          ) : options.length === 0 ? (
            <ListRowLayout
              label={m(
                asked.trim() === "" ? AVALON_ENGINE_FILES.noneRecent : AVALON_FILES.searchNothing,
              )}
              disabled
            />
          ) : (
            options.map((option) => {
              const look = avalonRecordFileLook(option, m);
              return (
                <ListActionRow
                  key={option.id}
                  icon={engineFileIcon(look)}
                  label={option.text}
                  description={look.line}
                  disabled={off}
                  onPress={() => add([option])}
                />
              );
            })
          )}
        </>
      ) : null}
      {camera}
    </>
  );
}
