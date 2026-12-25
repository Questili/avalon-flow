import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import type { AvalonDictationMissing } from "../state/avalonDictationMissing";
import { avalonDictationMissingAtom } from "../state/avalonDictationSetup";

const MISSING: Record<AvalonDictationMissing, string> = {
  phone: msg(
    "This phone can't turn speech into text by itself. In Voice settings you can choose a computer or service that does.",
  ),
  offline: msg(
    "The computer that turns your speech into text isn't connected. Reconnect it, or choose another way in Voice settings.",
  ),
  model: msg(
    "The computer that turns your speech into text has no speech model yet. You can install one in Voice settings.",
  ),
  unsupported: msg(
    "The computer you chose can't turn speech into text. Choose another way in Voice settings.",
  ),
  key: msg(
    "The service that turns your speech into text needs an API key. You can add it in Voice settings.",
  ),
};

/**
 * Where the dictation button goes when dictation isn't ready: it says what is missing and leads to
 * the settings that fix it, instead of leaving no sign that dictation exists.
 */
export function AvalonDictationSetupButton(props: { readonly size: "regular" | "large" }) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const { scale } = useAndroidControlSizing();
  const missing = useAtomValue(avalonDictationMissingAtom);
  if (missing === null) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Set up dictation`}
      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
      onPress={() =>
        void Dialog.confirm({
          title: gt`Dictation isn't ready`,
          message: m(MISSING[missing]),
          confirmText: gt`Voice settings`,
          onConfirm: () => navigation.navigate("SettingsVoice"),
        })
      }
    >
      <SymbolView
        name="mic"
        size={Math.round((props.size === "large" ? 24 : 20) * scale)}
        tintColorClassName="accent-icon-subtle"
        type="monochrome"
      />
    </Pressable>
  );
}
