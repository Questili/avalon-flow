import { useNavigation } from "@react-navigation/native";
import { KIN_DOCS } from "@t3tools/client-runtime/kin/kinDocs";
import {
  KIN_LINKED,
  kinLinked,
  type KinLinkedGroupName,
  type KinLinkedOpen,
} from "@t3tools/client-runtime/kin/kinLinked";
import { useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RowPressable } from "../../../components/ui/RowPressable";
import { useKinWorkLink } from "../state/kinWorkLink";
import type { KinWorkTarget } from "../state/useKinWork";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/** Opens a linked row: a chat at its message, a doc as a doc, a record in its Space. */
export function useKinOpenLinked({ environmentId, orgId }: KinWorkTarget) {
  const navigation = useNavigation();
  const openRecord = useKinWorkLink();
  const at = { environmentId, orgId };
  return (to: KinLinkedOpen) =>
    to._tag === "chat"
      ? navigation.navigate("KinChat", { ...at, chatId: to.chatId, message: to.messageId })
      : to._tag === "doc"
        ? openRecord("KinDoc", { ...at, doc: to.key })
        : openRecord("KinRecordLanding", { ...at, key: to.key });
}

/** What links to a doc and what it links to, by kind. */
export function KinLinkedSection(props: {
  readonly doc: Parameters<typeof kinLinked>[0];
  readonly onOpen: (to: KinLinkedOpen) => void;
}) {
  const m = useMessages();
  const grows = useKinTextGrows();
  const [expanded, setExpanded] = useState<ReadonlySet<KinLinkedGroupName>>(new Set());
  const linked = kinLinked(props.doc, undefined, expanded);
  if (linked.groups.length === 0 && linked.unlisted === 0) return null;
  return (
    <ListSection
      title={KIN_LINKED.title}
      {...(linked.unlisted === 0 ? {} : { footer: KIN_LINKED.unlisted(linked.unlisted) })}
    >
      {linked.groups.map((group) => (
        <View key={group.group}>
          <Text textRole="footnote" className="px-4 pt-3 text-foreground-muted">
            {KIN_LINKED.group[group.group]}
          </Text>
          {group.items.map((item) => {
            const title = item.title ?? m(KIN_LINKED.message);
            const { open } = item;
            const row = (
              <View className="min-w-0 flex-row gap-2 px-4 py-3">
                <Text
                  textRole="body"
                  numberOfLines={kinLines(1, grows)}
                  className="min-w-0 flex-1 text-foreground"
                >
                  {title}
                </Text>
                {item.deleted === true ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {KIN_DOCS.archived}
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
                  item.deleted === true ? `${title}, ${KIN_DOCS.archived}` : title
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
              label={KIN_LINKED.more(group.more)}
              onPress={() => setExpanded(new Set([...expanded, group.group]))}
            />
          )}
        </View>
      ))}
    </ListSection>
  );
}
