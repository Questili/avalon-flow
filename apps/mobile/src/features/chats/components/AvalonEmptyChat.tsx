import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";

/** A chat with no messages yet: T3's plain empty layout, with a title that keeps whole words. */
export function AvalonEmptyChat(props: { readonly title: string; readonly detail: string | null }) {
  return (
    <View className="items-center px-8 py-8">
      {/* Past one and a half times its size, a short title's longest word breaks across lines on a phone. */}
      <Text
        textRole="title"
        maxFontSizeMultiplier={1.5}
        className="text-center font-t3-bold text-foreground"
      >
        {props.title}
      </Text>
      {props.detail === null ? null : (
        <Text
          textRole="body"
          className="mt-2 text-center font-sans leading-normal text-foreground-muted"
        >
          {props.detail}
        </Text>
      )}
    </View>
  );
}
