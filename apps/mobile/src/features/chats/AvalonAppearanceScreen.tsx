import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { TextAppearanceSection } from "../settings/appearance/sections/TextAppearanceSection";
import { ThemeAppearanceSection } from "../settings/appearance/sections/ThemeAppearanceSection";

/** T3's Appearance without its coding sections (terminal, code and diffs, tool calls). */
export function AvalonAppearanceScreen() {
  const navigation = useNavigation();
  const gt = useGT();
  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar title={gt`Appearance`} onBack={() => navigation.goBack()} />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
        >
          <ThemeAppearanceSection />
          <TextAppearanceSection />
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
