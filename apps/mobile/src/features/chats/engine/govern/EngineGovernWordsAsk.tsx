import {
  AVALON_WORDS_ASK_COPY,
  avalonWordsAskSays,
} from "@t3tools/client-runtime/avalon/engine/wordsAsk";
import type { AvalonEngineAdjustWords } from "@t3tools/contracts/avalonEngineAdjust";
import { useMessages } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { Notice } from "../../../../components/ui/Notice";
import { Sheet } from "../../../../components/ui/Sheet";
import { SheetScrollView } from "../../../../components/ui/SheetScrollView";
import { cn } from "../../../../lib/cn";

const SHEET_CONTENT = { paddingHorizontal: 16, paddingTop: 16, gap: 20 } as const;

/** Old and new words side by side, before they change on everybody's records. */
export function EngineGovernWordsAsk(props: {
  readonly words: AvalonEngineAdjustWords;
  readonly busy: boolean;
  readonly blocked: boolean;
  readonly onGoOn: () => void;
  readonly onCancel: () => void;
}) {
  const m = useMessages();
  const says = avalonWordsAskSays(m, props.words);
  // Two long words beside each other leave neither any width at the largest text.
  const stacked = useWindowDimensions().fontScale >= 1.5;
  // Half a sheet holds one name and the button; more would push the button out of view.
  const tall = stacked || says.rows.length + says.moved.length > 1;
  return (
    <Sheet
      title={says.title}
      open
      fullHeight={tall}
      onClose={props.onCancel}
      dismissDisabled={props.busy}
    >
      <SheetScrollView contentContainerStyle={SHEET_CONTENT}>
        {says.moved.map((line) => (
          <Notice key={line} tone="warning" icon="exclamationmark.triangle" message={line} />
        ))}
        {says.rows.map((row) => (
          <View key={row.id} className="gap-2">
            <Text textRole="footnote" className="px-2 text-foreground-muted">
              {row.what}
            </Text>
            <View className={cn("gap-2", !stacked && "flex-row")}>
              <Word label={m(AVALON_WORDS_ASK_COPY.now)} word={row.from} stacked={stacked} />
              <Word label={m(AVALON_WORDS_ASK_COPY.next)} word={row.to} stacked={stacked} />
            </View>
            {row.says === null ? null : (
              <Text textRole="body" className="px-2 text-foreground">
                {row.says}
              </Text>
            )}
          </View>
        ))}
        <Button
          fullWidth
          tone="primary"
          label={m(AVALON_WORDS_ASK_COPY.goOn)}
          disabled={props.blocked}
          loading={props.busy}
          onPress={props.onGoOn}
        />
      </SheetScrollView>
    </Sheet>
  );
}

function Word(props: { readonly label: string; readonly word: string; readonly stacked: boolean }) {
  return (
    <View
      accessible
      className={cn("rounded-2xl bg-card px-4 py-3", !props.stacked && "min-w-0 flex-1")}
    >
      <Text textRole="footnote" className="text-foreground-muted">
        {props.label}
      </Text>
      <Text textRole="headline" className="text-foreground">
        {props.word}
      </Text>
    </View>
  );
}
