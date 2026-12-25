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
import {
  beginPickerSearch,
  initialPickerSearch,
  pickerSearchView,
  settlePickerSearch,
  type PickerSearchState,
} from "./enginePickerSearch";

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
  /** Releases staged uploads that were removed, replaced, or finished after field unmount. */
  readonly onReleaseUploads?: ((ids: ReadonlyArray<string>) => void) | undefined;
  readonly onUploading: (uploading: boolean) => void;
  readonly onChange: (held: ReadonlyArray<AvalonCellPart>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { field, held } = props;
  const many = field.type._tag === "file" && field.type.many;
  const { camera, captureMedia } = useAvalonCamera();
  const input = useRef<TextInputInstance>(null);
  const mounted = useRef(true);
  const generationRef = useRef(0);
  const [open, setOpen] = useState(props.alone);
  const [text, setText] = useState("");
  const [sending, setSending] = useState<"file" | "photo" | "camera" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const asked = useDebouncedValue(text, 250);
  const [found, setFound] = useState<PickerSearchState<ReadonlyArray<AvalonCellPart>>>(() =>
    initialPickerSearch(),
  );
  const [attempt, setAttempt] = useState(0);
  const read = useEffectEvent(async (words: string, _attempt: number) => {
    try {
      return await props.choices(words);
    } catch {
      return null;
    }
  });
  const releaseParts = useEffectEvent((parts: ReadonlyArray<AvalonCellPart>) => {
    const ids = parts.flatMap((one) => (one.upload === undefined ? [] : [one.upload.id]));
    if (ids.length > 0) props.onReleaseUploads?.(ids);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mounted state so late uploads are released instead of updating an unmounted field
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useHardwareBack(open && !props.alone, () => {
    setOpen(false);
    return true;
  });
  const query = asked.trim();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host for files by name while the field is open, once typing pauses
  useEffect(() => {
    if (!open) return;
    const generation = (generationRef.current += 1);
    setFound(beginPickerSearch(query, generation));
    let current = true;
    void read(query, attempt).then((data) => {
      if (current) setFound((prev) => settlePickerSearch(prev, { query, generation, data }));
    });
    return () => {
      current = false;
      generationRef.current += 1;
    };
  }, [open, query, attempt]);
  const off = props.disabled || sending !== null;
  const applyHeld = (next: ReadonlyArray<AvalonCellPart>) => {
    const kept = new Set(next.flatMap((one) => (one.upload === undefined ? [] : [one.upload.id])));
    const dropped = held.filter((one) => one.upload !== undefined && !kept.has(one.upload.id));
    if (dropped.length > 0) releaseParts(dropped);
    props.onChange(next);
  };
  const add = (added: ReadonlyArray<AvalonCellPart>) => {
    applyHeld(avalonFilesAdded(held, added, many));
    if (!many && !props.alone) setOpen(false);
  };
  // What the field holds may have changed by the time an upload ends.
  const arrived = useEffectEvent(add);
  const send = (from: "file" | "photo" | "camera") => {
    if (off) return;
    setSending(from);
    setProblem(null);
    props.onUploading(true);
    void Promise.resolve()
      .then(() => props.upload(from === "camera" ? { capture: captureMedia } : from, many))
      .then(
        (out) => {
          if (!mounted.current) {
            if (out.ok && out.files.length > 0) releaseParts(out.files);
            return;
          }
          if (!out.ok) return setProblem(out.problem);
          if (out.files.length > 0) arrived(out.files);
        },
        () => {
          if (mounted.current) setProblem(m(AVALON_FILES.uploadFailed));
        },
      )
      .finally(() => {
        props.onUploading(false);
        if (mounted.current) setSending(null);
      });
  };
  const ways = [
    { from: "camera", icon: "camera", label: gt`Take a photo` },
    { from: "photo", icon: "photo", label: gt`Choose a photo` },
    { from: "file", icon: "doc", label: gt`Upload a file` },
  ] as const;
  const view = pickerSearchView(found, text);
  const options =
    view._tag !== "ready"
      ? view._tag
      : view.data.filter((one) => !held.some((other) => other.id === one.id));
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
                  onPress={() => applyHeld(held.filter((other) => other !== one))}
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
              onPress={() => send(way.from)}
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
              onPress={() => setAttempt((count) => count + 1)}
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
