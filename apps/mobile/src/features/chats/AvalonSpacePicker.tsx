import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_FIELD_FILES_MAX, AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_SPACE_COPY as copy } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { SpaceOption } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { AVALON_PICKER_COPY } from "@t3tools/client-runtime/avalon/avalonWorkList";
import type { AvalonSpaceField } from "@t3tools/contracts";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { AvalonWorkTextField } from "./components/AvalonWorkPieces";
import { AvalonSpaceInlineList } from "./AvalonSpaceInline";
import type { AvalonSpaceKit } from "./state/avalonSpaceKit";
import { useAvalonSpaceOptions } from "./state/useAvalonSpaces";

type Props = {
  kit: AvalonSpaceKit;
  field: AvalonSpaceField;
  held: readonly SpaceOption[];
  disabled: boolean;
  onChange: (next: readonly SpaceOption[]) => void;
};
export default function AvalonSpacePicker(props: Props) {
  const { kit, field, held, disabled, onChange } = props;
  const [open, setOpen] = useState(false);
  return (
    <View className="gap-1">
      {held.map((one) => (
        <ListActionRow
          key={one.id}
          label={one.name}
          detail={kit.m(copy.remove)}
          disabled={disabled}
          onPress={() => onChange(held.filter((item) => item.id !== one.id))}
        />
      ))}
      {held.length < AVALON_FIELD_FILES_MAX ? (
        <ListActionRow
          label={
            open
              ? kit.m(copy.cancel)
              : field.attachment
                ? AVALON_LISTS.entry.addFile
                : kit.m(copy.search)
          }
          disabled={disabled}
          onPress={() => setOpen(!open)}
        />
      ) : null}
      {open && !disabled ? (
        <Options
          {...props}
          onChange={(next) => {
            setOpen(false);
            onChange(next);
          }}
        />
      ) : null}
    </View>
  );
}

function Options({ kit, field, held, onChange }: Props) {
  const result = useAvalonSpaceOptions(kit.target, kit.view, field);
  const choices = result.options?.filter((option) => !held.some((one) => one.id === option.id));
  return (
    <View className="gap-1">
      <AvalonWorkTextField
        label={kit.m(copy.search)}
        value={result.text}
        maxLength={200}
        onChangeText={result.setText}
      />
      {result.options === null ? (
        <ListActionRow label={kit.m(AVALON_RETRY)} onPress={result.retry} />
      ) : !choices ? (
        <Text>{kit.m(copy.loading)}</Text>
      ) : !choices.length ? (
        <Text>{kit.m(copy.noMatches)}</Text>
      ) : (
        <AvalonSpaceInlineList
          key={result.text}
          data={choices}
          keyExtractor={(option) => option.id}
          renderItem={({ item: option }) => (
            <ListActionRow
              key={option.id}
              label={option.name}
              onPress={() => onChange(field.attachment ? [...held, option] : [option])}
            />
          )}
        />
      )}
      {result.more ? <Text textRole="footnote">{AVALON_PICKER_COPY.narrow}</Text> : null}
    </View>
  );
}
