import {
  AVALON_UI_COPY,
  avalonUiReviewCell,
  type AvalonChangeReview as ReviewProps,
} from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import { useMessages } from "gt-react-native";
import { View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";

export function AvalonChangeReview({ record, changes, creating, busy, settle }: ReviewProps) {
  const m = useMessages();
  const cancel = () => void settle(false);
  return (
    <Sheet title={m(AVALON_UI_COPY.review)} dismissDisabled={busy} onClose={cancel}>
      <SheetScrollView contentContainerClassName="gap-4 px-5 pt-4">
        <Text textRole="headline" className="font-t3-bold">
          {record}
        </Text>
        {changes.map((change) => (
          <View key={change.field} className="gap-2 border-t border-border pt-3">
            <Text className="font-t3-medium">{change.field}</Text>
            {creating ? (
              <Text>{avalonUiReviewCell(change.after)}</Text>
            ) : (
              <View className="flex-row flex-wrap gap-3">
                {(["before", "after"] as const).map((side) => (
                  <View key={side} className="grow basis-32 gap-1">
                    <Text textRole="footnote" className="text-foreground-muted">
                      {side === "before" ? m(AVALON_UI_COPY.before) : m(AVALON_UI_COPY.after)}
                    </Text>
                    <Text>{avalonUiReviewCell(change[side])}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        ))}
        <View className="flex-row flex-wrap gap-3 pt-2">
          <View className="grow basis-32">
            <Button
              fullWidth
              tone="outline"
              label={m(AVALON_UI_COPY.cancel)}
              disabled={busy}
              onPress={cancel}
            />
          </View>
          <View className="grow basis-32">
            <Button
              fullWidth
              tone="primary"
              label={m(AVALON_UI_COPY.confirm)}
              loading={busy}
              onPress={() => void settle(true)}
            />
          </View>
        </View>
      </SheetScrollView>
    </Sheet>
  );
}
