import { avalonAttentionBadge } from "@t3tools/client-runtime/avalon/avalonAttention";
import { useGT } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";

export interface AvalonTabChip {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
  /** What waits on this person there. */
  readonly count?: number;
  readonly onPress?: () => void;
}

/** A page's own pages as chips, on one line that scrolls sideways so a long language never wraps. */
export function AvalonTabChips(props: {
  readonly label: string;
  readonly tabs: ReadonlyArray<AvalonTabChip>;
}) {
  const gt = useGT();
  return (
    <View accessibilityLabel={props.label}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="-mx-4"
        contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
      >
        {props.tabs.map((tab) => {
          const count = avalonAttentionBadge(tab.count ?? 0);
          return (
            <Chip
              key={tab.id}
              label={count === null ? tab.label : `${tab.label} ${count}`}
              {...(count === null
                ? {}
                : { accessibilityLabel: gt`${{ tab: tab.label }}, ${{ count }} waiting on you` })}
              selected={tab.selected}
              whole
              {...(tab.onPress === undefined ? {} : { onPress: tab.onPress })}
            />
          );
        })}
      </ScrollView>
    </View>
  );
}
