import { useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";

/**
 * A folder's whole path, wrapped rather than cut as the bar's subtitle is. A tap lists the folders
 * above, nearest first, and opens the one picked.
 */
export function AvalonFilesPath(props: {
  readonly names: ReadonlyArray<string>;
  /** The index in `names` of the folder picked; the last name is the folder open now. */
  readonly onOpen: (index: number) => void;
}) {
  const gt = useGT();
  const path = props.names.join(" › ");
  const above = props.names.slice(0, -1);
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={gt`Path: ${{ path }}. Open a folder above`}
      title={gt`Open a folder above`}
      actions={above
        .map((name, index) => ({ id: String(index), title: name, image: "folder" }))
        .reverse()}
      onPressAction={({ nativeEvent }) => {
        const index = Number(nativeEvent.event);
        if (Number.isInteger(index) && index >= 0 && index < above.length) props.onOpen(index);
      }}
    >
      <View pointerEvents="none" className="min-h-11 flex-row items-center gap-2 px-5 py-1">
        <SymbolView
          name="folder"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
        <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
          {path}
        </Text>
        <SymbolView
          name="chevron.down"
          size={11}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
          weight="semibold"
        />
      </View>
    </Menu>
  );
}
