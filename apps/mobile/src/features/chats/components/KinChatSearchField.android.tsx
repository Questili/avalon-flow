import { DockedSearchBar, Icon, Text } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../../components/ui/Button";
import { NativeThemeHost } from "../../../components/ui/NativeThemeHost.android";
import type { KinChatSearchFieldProps } from "./KinChatSearchField";

const SEARCH_ICON = require("../../../../assets/icons/search.xml");

export function KinChatSearchField({
  value,
  placeholder,
  onChangeText,
  onCancel,
}: KinChatSearchFieldProps) {
  const gt = useGT();
  return (
    <View className="flex-row items-center gap-2 px-4 py-2" onAccessibilityEscape={onCancel}>
      <NativeThemeHost ignoreSafeAreaKeyboardInsets style={{ flex: 1, height: 56 }}>
        <DockedSearchBar onQueryChange={onChangeText} modifiers={[fillMaxWidth()]}>
          <DockedSearchBar.LeadingIcon>
            <Icon source={SEARCH_ICON} size={24} />
          </DockedSearchBar.LeadingIcon>
          <DockedSearchBar.Placeholder>
            <Text>{placeholder}</Text>
          </DockedSearchBar.Placeholder>
        </DockedSearchBar>
      </NativeThemeHost>
      {value.length > 0 ? (
        <View>
          <Button tone="text" size="compact" label={gt`Cancel`} onPress={onCancel} />
        </View>
      ) : null}
    </View>
  );
}
