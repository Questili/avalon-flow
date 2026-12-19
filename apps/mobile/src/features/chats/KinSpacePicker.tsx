import { KIN_RETRY } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_FIELD_FILES_MAX, KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";
import { KIN_SPACE_COPY as copy } from "@t3tools/client-runtime/kin/kinSpace";
import type { SpaceOption } from "@t3tools/client-runtime/kin/kinSpaceFields";
import { KIN_PICKER_COPY } from "@t3tools/client-runtime/kin/kinWorkList";
import type { KinSpaceField } from "@t3tools/contracts";
import { useState } from "react";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { KinWorkTextField } from "./components/KinWorkPieces";
import { KinSpaceInlineList } from "./KinSpaceInline";
import type { KinSpaceKit } from "./state/kinSpaceKit";
import { useKinSpaceOptions } from "./state/useKinSpaces";

type Props = {
  kit: KinSpaceKit;
  field: KinSpaceField;
  held: readonly SpaceOption[];
  disabled: boolean;
  onChange: (next: readonly SpaceOption[]) => void;
};
export default function KinSpacePicker(props: Props) {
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
      {held.length < KIN_FIELD_FILES_MAX ? (
        <ListActionRow
          label={
            open
              ? kit.m(copy.cancel)
              : field.attachment
                ? KIN_LISTS.entry.addFile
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
  const result = useKinSpaceOptions(kit.target, kit.view, field);
  const choices = result.options?.filter((option) => !held.some((one) => one.id === option.id));
  return (
    <View className="gap-1">
      <KinWorkTextField
        label={kit.m(copy.search)}
        value={result.text}
        maxLength={200}
        onChangeText={result.setText}
      />
      {result.options === null ? (
        <ListActionRow label={kit.m(KIN_RETRY)} onPress={result.retry} />
      ) : !choices ? (
        <Text>{kit.m(copy.loading)}</Text>
      ) : !choices.length ? (
        <Text>{kit.m(copy.noMatches)}</Text>
      ) : (
        <KinSpaceInlineList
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
      {result.more ? <Text textRole="footnote">{KIN_PICKER_COPY.narrow}</Text> : null}
    </View>
  );
}
