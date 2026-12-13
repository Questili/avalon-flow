import { kinWorkTitleCount, kinWorkTitleTooLong } from "@t3tools/client-runtime/kin/kinWork";
import { KIN_SPACE_COPY as copy } from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceValueKey,
  kinSpaceCanChoose,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceRow,
} from "@t3tools/contracts";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { KinWorkTextField } from "./components/KinWorkPieces";
import type { useKinSpaceSend } from "./state/useKinSpaces";

type Send = ReturnType<typeof useKinSpaceSend>;

export function KinSpaceFieldValues({
  list,
  fields,
  row,
  send,
}: {
  list: KinSpaceList;
  fields: readonly KinSpaceField[];
  row: KinSpaceRow;
  send: Send;
}) {
  const m = useMessages();
  const [draft, setDraft] = useState<{ name: string; value: string; rev: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setProblem(null);
    const out = await send
      .change({
        _tag: "edit",
        list,
        key: row.key,
        rev: draft.rev,
        values: { [draft.name]: draft.value.trim() || null },
      })
      .catch(() => null);
    setBusy(false);
    if (!out?.ok) return setProblem(out?.problem ?? m(copy.drawFailed));
    setDraft(null);
  };
  return (
    <>
      {fields.map((field) => {
        const value = kinSpaceValueKey(row.values[field.name]) ?? "";
        const shown = field.options?.find((option) => option.id === value)?.name ?? value;
        // A task's or team list entry's own title and status can't be cleared.
        const taskField =
          (list === "work" || list.startsWith("list:")) &&
          (field.name === "title" || field.name === "state");
        const stuck = field.name === "state" && row.can.states?.length === 0;
        if (!field.writes || !row.can.edit || stuck)
          return (
            <View key={field.name} className="gap-1 px-4 py-2">
              <Text textRole="footnote" className="text-foreground-muted">
                {field.label}
              </Text>
              <Text selectable>{shown || m(copy.none)}</Text>
            </View>
          );
        if (draft?.name !== field.name)
          return (
            <ListActionRow
              key={field.name}
              label={field.label}
              detail={shown || m(copy.none)}
              accessibilityLabel={field.label + ": " + (shown || m(copy.none))}
              disabled={draft !== null}
              onPress={() => {
                setProblem(null);
                setDraft({ name: field.name, value, rev: row.rev });
              }}
            />
          );
        return (
          <View key={field.name} className="gap-3 px-4 py-3">
            {field.options ? (
              <>
                <Text>{field.label}</Text>
                <View className="gap-1">
                  {field.options
                    .filter(
                      (option) =>
                        (row.can.states !== undefined && option.id === value) ||
                        kinSpaceCanChoose(list, field.name, option.id, row),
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
                              value: !taskField && draft.value === option.id ? "" : option.id,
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
            ) : (
              <KinWorkTextField
                label={field.label}
                disabled={busy}
                value={draft.value}
                {...(taskField
                  ? { hint: kinWorkTitleCount(draft.value) ?? undefined }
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
                  draft.value.trim() === value ||
                  (taskField && (!draft.value.trim() || kinWorkTitleTooLong(draft.value)))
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
