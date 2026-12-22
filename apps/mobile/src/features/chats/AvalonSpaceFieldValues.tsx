import {
  avalonSpaceDraft,
  avalonSpaceEdit,
  avalonSpaceClearable,
  spaceFileEdit,
  type SpaceOption,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";

import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import {
  avalonWorkTitleCount,
  avalonWorkTitleTooLong,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_SPACE_COPY as copy } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceCanChoose,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceRow,
  type AvalonSpaceView,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState, lazy, Suspense } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AvalonDayField } from "./components/AvalonDayField";
import { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import type { useAvalonSpaceSend } from "./state/useAvalonSpaces";

const AvalonSpacePicker = lazy(() => import("./AvalonSpacePicker"));
type Send = ReturnType<typeof useAvalonSpaceSend>;
/** What saving a field needs: the Space's own `send`, or a child row's or a form's draft. */
export type FieldSend = {
  readonly change: (
    one: Parameters<Send["change"]>[0],
  ) => Promise<{ readonly ok: boolean; readonly problem?: string }>;
};

export function AvalonSpaceFieldValues({
  kit,
  list,
  fields,
  row,
  send,
  people,
  zone,
  headingField,
}: {
  kit?: AvalonSpaceKit;
  zone: string | undefined;
  headingField?: string | undefined;
  list: AvalonSpaceList;
  fields: readonly AvalonSpaceField[];
  row: AvalonSpaceRow;
  /** Where each saved field goes: the Space's own rows, or a child row or form's draft. */
  send: FieldSend;
  /** Who a person field may name; without it, a person field only reads. */
  people?: AvalonSpaceView["people"];
}) {
  const m = useMessages();
  const [now] = useState(() => new Date());
  const [draft, setDraft] = useState<{
    name: string;
    value: string;
    rev: number;
    picked: readonly SpaceOption[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    if (!draft || busy) return;
    const field = fields.find((one) => one.name === draft.name);
    if (!field?.writes || !row.can.edit) return;
    const current = row.values[field.name];
    const values = avalonSpaceEdit(
      field,
      draft.value,
      current && typeof current === "object" && "currency" in current
        ? current.currency
        : kit?.currency,
    );
    if (!values) return setProblem(AVALON_LISTS.entry.amountPlaceholder);
    setBusy(true);
    setProblem(null);
    const out = await send
      .change({
        _tag: "edit",
        list,
        key: row.key,
        rev: draft.rev,
        ...(field.attachment
          ? spaceFileEdit(
              field.name,
              draft.picked.map((one) => one.id),
            )
          : { values }),
      })
      .catch(() => null);
    setBusy(false);
    if (!out?.ok) return setProblem(out?.problem ?? m(copy.drawFailed));
    setDraft(null);
  };
  return (
    <>
      {fields.map((field) => {
        const raw = row.values[field.name];
        const value = avalonSpaceDraft(field, raw, zone);
        const files = row.files?.[field.name] ?? [];
        const open =
          kit && field.to && raw && typeof raw === "object" && "key" in raw
            ? kit.link?.(field.to, raw.key)
            : undefined;
        const linked =
          open && raw && typeof raw === "object" && "key" in raw ? (
            <ListActionRow label={raw.title} detail={raw.key} onPress={open} />
          ) : null;
        const options = field.kind === "person" ? people : field.options;
        const shown = field.attachment
          ? files.join(", ")
          : (kit?.text(field, raw) ??
            options?.find((option) => option.id === value)?.name ??
            value);
        const taskTitle = (list === "work" || list.startsWith("list:")) && field.name === "title";
        // A name can't be emptied, and only a custom or team list choice can be cleared: the host
        // keeps a status, a stage or who looks after a client.
        const kept =
          field.name === "title" ||
          (options !== undefined && !avalonSpaceClearable(list, field.name));
        const stuck = field.name === "state" && row.can.states?.length === 0;
        const unpicked = field.kind === "person" && people === undefined;
        if (headingField === field.name) return null;
        if (!field.writes || !row.can.edit || stuck || unpicked)
          return (
            <View
              key={field.name}
              className="flex-row items-baseline justify-between gap-4 border-t border-border-subtle px-4 py-2.5"
            >
              <Text textRole="footnote" className="shrink-0 text-foreground-muted">
                {field.label}
              </Text>
              {linked ?? (
                <Text textRole="body" selectable className="min-w-0 flex-1 text-right tabular-nums">
                  {shown || m(copy.none)}
                </Text>
              )}
            </View>
          );
        if (draft?.name !== field.name)
          return (
            <View key={field.name}>
              {linked}
              <ListActionRow
                label={field.label}
                {...(linked ? {} : { detail: shown || m(copy.none) })}
                accessibilityLabel={field.label + ": " + (shown || m(copy.none))}
                disabled={draft !== null}
                onPress={() => {
                  setProblem(null);
                  setDraft({
                    name: field.name,
                    value,
                    rev: row.rev,
                    picked: field.attachment
                      ? files.map((id) => ({ id, name: id }))
                      : value
                        ? [{ id: value, name: shown }]
                        : [],
                  });
                }}
              />
            </View>
          );
        return (
          <View key={field.name} className="gap-3 px-4 py-3">
            {kit && (field.attachment || field.kind === "link") ? (
              <>
                <Text>{field.label}</Text>
                <Suspense fallback={null}>
                  <AvalonSpacePicker
                    kit={kit}
                    field={field}
                    held={draft.picked}
                    disabled={busy}
                    onChange={(picked) =>
                      setDraft({ ...draft, picked, value: picked[0]?.id ?? "" })
                    }
                  />
                </Suspense>
              </>
            ) : options ? (
              <>
                <Text>{field.label}</Text>
                <View className="gap-1">
                  {options
                    .filter(
                      (option) =>
                        (row.can.states !== undefined && option.id === value) ||
                        avalonSpaceCanChoose(list, field.name, option.id, row),
                    )
                    .map((option) => (
                      <Pressable
                        key={option.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected: option.id === draft.value, disabled: busy }}
                        accessibilityLabel={option.name}
                        disabled={busy}
                        className="min-h-[48px] justify-center items-start active:opacity-70"
                        onPress={() => {
                          if (!busy)
                            setDraft({
                              ...draft,
                              value: !kept && draft.value === option.id ? "" : option.id,
                            });
                        }}
                      >
                        <Text>
                          {option.id === draft.value ? "✓ " : ""}
                          {option.name}
                        </Text>
                      </Pressable>
                    ))}
                </View>
              </>
            ) : field.kind === "date" ? (
              <AvalonDayField
                label={field.label}
                day={draft.value || null}
                zone={zone ?? null}
                now={now}
                none={m(copy.none)}
                disabled={busy}
                onPick={(day) => setDraft({ ...draft, value: day ?? "" })}
              />
            ) : (
              <AvalonWorkTextField
                label={field.label}
                disabled={busy}
                value={draft.value}
                {...(taskTitle
                  ? { hint: avalonWorkTitleCount(draft.value) ?? undefined }
                  : field.multiline
                    ? { multiline: true }
                    : { maxLength: 500 })}
                {...(field.kind === "number" ? { keyboard: "numbers" as const } : {})}
                onChangeText={(text) => setDraft({ ...draft, value: text })}
              />
            )}
            {problem ? (
              <Text accessibilityRole="alert" className="text-danger-foreground">
                {problem}
              </Text>
            ) : null}
            <View className="gap-1">
              <ListActionRow
                tone="default"
                label={m(copy.cancel)}
                disabled={busy}
                onPress={() => setDraft(null)}
              />
              <ListActionRow
                tone="accent"
                label={m(copy.saveField)}
                loading={busy}
                disabled={
                  (field.attachment
                    ? files.length === draft.picked.length &&
                      files.every((id, index) => id === draft.picked[index]?.id)
                    : draft.value.trim() === value) ||
                  (kept && !draft.value.trim()) ||
                  (taskTitle && avalonWorkTitleTooLong(draft.value))
                }
                onPress={() => void save()}
              />
            </View>
          </View>
        );
      })}
    </>
  );
}
