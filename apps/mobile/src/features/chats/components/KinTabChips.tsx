import { ScrollView, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";

export interface KinTabChip {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress?: () => void;
}

/** A page's own pages as chips, on one line that scrolls sideways so a long language never wraps. */
export function KinTabChips(props: {
  readonly label: string;
  readonly tabs: ReadonlyArray<KinTabChip>;
}) {
  return (
    <View accessibilityLabel={props.label}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
      >
        {props.tabs.map((tab) => (
          <Chip
            key={tab.id}
            label={tab.label}
            selected={tab.selected}
            {...(tab.onPress === undefined ? {} : { onPress: tab.onPress })}
          />
        ))}
      </ScrollView>
    </View>
  );
}
