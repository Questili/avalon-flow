import {
  AVALON_HOME,
  AVALON_HOME_FILTERS,
  type AvalonHomeFilter,
} from "@t3tools/client-runtime/avalon/avalonHome";
import { useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";

import { Chip } from "../../../components/ui/Chip";

/** All, what needs this person, or what is new. */
export function AvalonHomeFilters(props: {
  readonly filter: AvalonHomeFilter;
  /** How many need this person, said on that chip. */
  readonly needs: number;
  readonly onPick: (filter: AvalonHomeFilter) => void;
}) {
  const m = useMessages();
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={m(AVALON_HOME.filter)}
      className="flex-row flex-wrap gap-x-2"
    >
      {AVALON_HOME_FILTERS.map(({ id, label }) => {
        const words =
          id === "needsYou" && props.needs > 0 ? `${m(label)} · ${props.needs}` : m(label);
        return (
          <Pressable
            key={id}
            accessibilityRole="radio"
            accessibilityLabel={words}
            accessibilityState={{ checked: props.filter === id }}
            className="min-h-11 justify-center active:opacity-60 android:min-h-12"
            onPress={() => props.onPick(id)}
          >
            <Chip label={words} selected={props.filter === id} whole />
          </Pressable>
        );
      })}
    </View>
  );
}
