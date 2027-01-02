import { useNavigation } from "@react-navigation/native";
import { AVALON_DOCS } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_LINKED,
  avalonLinked,
  type AvalonLinkedGroupName,
  type AvalonLinkedOpen,
} from "@t3tools/client-runtime/avalon/avalonLinked";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { useAvalonWorkLink } from "../state/avalonWorkLink";
import type { AvalonWorkTarget } from "../state/useAvalonWork";
import { cn } from "../../../lib/cn";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/** Opens a linked row: a chat at its message, a doc as a doc, a record in its Space. */
export function useAvalonOpenLinked({ environmentId, orgId }: AvalonWorkTarget) {
  const navigation = useNavigation();
  const openRecord = useAvalonWorkLink();
  const at = { environmentId, orgId };
  return (to: AvalonLinkedOpen) =>
    to._tag === "chat"
      ? navigation.navigate("AvalonChat", { ...at, chatId: to.chatId, message: to.messageId })
      : to._tag === "doc"
        ? openRecord("AvalonDoc", { ...at, doc: to.key })
        : openRecord("AvalonRecordLanding", { ...at, key: to.key });
}

/** What links to a doc and what it links to, by kind. */
export function AvalonLinkedSection(props: {
  readonly doc: Parameters<typeof avalonLinked>[0];
  readonly onOpen: (to: AvalonLinkedOpen) => void;
}) {
  const m = useMessages();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const [expanded, setExpanded] = useState<ReadonlySet<AvalonLinkedGroupName>>(new Set());
  const linked = avalonLinked(props.doc, undefined, expanded);
  if (linked.groups.length === 0 && linked.unlisted === 0) return null;
  return (
    <ListSection
      title={AVALON_LINKED.title}
      {...(linked.unlisted === 0 ? {} : { footer: AVALON_LINKED.unlisted(linked.unlisted) })}
    >
      {linked.groups.map((group) => (
        <View key={group.group}>
          <Text textRole="footnote" className="px-4 pt-3 text-foreground-muted">
            {AVALON_LINKED.group[group.group]}
          </Text>
          {group.items.map((item) => {
            const title = item.title ?? m(AVALON_LINKED.message);
            const { open } = item;
            const row = (
              <View className={cn("min-w-0 px-4 py-3", stacks ? "gap-1" : "flex-row gap-2")}>
                <Text
                  textRole="body"
                  numberOfLines={avalonLines(1, grows)}
                  className={cn("text-foreground", !stacks && "min-w-0 flex-1")}
                >
                  {title}
                </Text>
                {item.deleted === true ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {AVALON_DOCS.archived}
                  </Text>
                ) : null}
              </View>
            );
            return open === null ? (
              <View key={item.key} accessibilityLabel={title} className="bg-grouped-card">
                {row}
              </View>
            ) : (
              <RowPressable
                key={item.key}
                accessibilityRole="button"
                accessibilityLabel={
                  item.deleted === true ? `${title}, ${AVALON_DOCS.archived}` : title
                }
                onPress={() => props.onOpen(open)}
                className="bg-grouped-card"
              >
                {row}
              </RowPressable>
            );
          })}
          {group.more === 0 ? null : (
            <ListActionRow
              label={AVALON_LINKED.more(group.more)}
              onPress={() => setExpanded(new Set([...expanded, group.group]))}
            />
          )}
        </View>
      ))}
    </ListSection>
  );
}
