import { AVALON_NOTES, avalonNotesVersions } from "@t3tools/client-runtime/avalon/avalonTemplates";
import type { AvalonWorkNames } from "@t3tools/client-runtime/avalon/avalonWork";
import type { AvalonRecordDetail } from "@t3tools/contracts";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";

/** Earlier versions of an entry's notes, folded away, each with who wrote it and a way back. */
export function AvalonNotesVersions(props: {
  readonly item: AvalonRecordDetail;
  readonly names: AvalonWorkNames;
  readonly now: Date;
  readonly busy: boolean;
  /** Null where this device may not change the entry. */
  readonly onRestore: ((notes: string) => void) | null;
}) {
  const versions = avalonNotesVersions(props.item, props.names, props.now);
  const [open, setOpen] = useState(false);
  if (versions.length === 0) return null;
  return (
    <ListSection>
      <ListActionRow
        label={open ? "Hide earlier versions" : AVALON_NOTES.earlier(versions.length)}
        onPress={() => setOpen(!open)}
      />
      {open
        ? versions.map((version) => (
            <View key={version.key}>
              <View className="gap-1 px-4 py-3">
                <Text textRole="footnote" className="text-foreground-muted">
                  {version.by ?? AVALON_NOTES.first}
                </Text>
                <Text textRole="body" selectable numberOfLines={6} className="text-foreground">
                  {version.text}
                </Text>
              </View>
              {props.onRestore === null ? null : (
                <ListActionRow
                  icon="arrow.uturn.backward"
                  label={AVALON_NOTES.restore}
                  disabled={props.busy}
                  onPress={() => props.onRestore?.(version.text)}
                />
              )}
            </View>
          ))
        : null}
    </ListSection>
  );
}
