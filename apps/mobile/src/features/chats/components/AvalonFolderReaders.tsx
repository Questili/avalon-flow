import { AVALON_FILES, avalonFolderReadersText } from "@t3tools/client-runtime/avalon/avalonFiles";
import type { AvalonFileId } from "@t3tools/contracts/avalonChat";
import { useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { useAvalonFolderReaders } from "../state/useAvalonFiles";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** Who can see the folder on screen, said before anything is put in it. */
export function AvalonFolderReaders(
  props: AvalonWorkTarget & {
    readonly folderId: AvalonFileId;
    readonly top: boolean;
    readonly me: string | null;
  },
) {
  const m = useMessages();
  const locale = useLocale();
  const [all, setAll] = useState(false);
  const readers = useAvalonFolderReaders(props, props.folderId);
  const line =
    readers === null
      ? null
      : avalonFolderReadersText(readers, { me: props.me, locale, top: props.top, all }, m);
  const words = (
    <>
      <SymbolView
        name="person.2"
        size={15}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text textRole="footnote" className="text-foreground-muted">
          {line?.text ?? ""}
        </Text>
        {line !== null && (line.more || all) ? (
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {m(all ? AVALON_FILES.showLess : AVALON_FILES.showMore)}
          </Text>
        ) : null}
      </View>
    </>
  );
  // Its height is kept while the host works it out, so the rows under it don't move.
  const look = "min-h-8 flex-row items-center gap-2 px-5";
  if (line === null) return <View className={look} />;
  return line.more || all ? (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: all }}
      onPress={() => setAll(!all)}
      className={`${look} min-h-11 active:opacity-60 android:min-h-12`}
    >
      {words}
    </Pressable>
  ) : (
    <View className={look}>{words}</View>
  );
}
