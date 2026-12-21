import {
  KIN_SEARCH,
  kinSearchCategoryGroups,
  kinSearchFull,
  kinSearchHit,
  kinSearchMessageRow,
  kinSearchNothing,
  type KinSearchCategoryId,
} from "@t3tools/client-runtime/kin/kinDocs";
import type {
  KinSearchHitView,
  KinSearchMessageRow,
  KinSearchState,
} from "@t3tools/client-runtime/kin/kinDocs";
import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import type { KinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import type { KinShell } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { cn } from "../../../lib/cn";
import { KinResultRow, type KinResultReturn } from "./KinResultReturn";
import { KinLoadFailed } from "./KinLoadFailed";
import { KinWorkLoading, KinWorkPrivateMark } from "./KinWorkPieces";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * What a search found, grouped by category: each hit opens its task, client, project or doc (at
 * the matching section); a message opens its chat at that message.
 */
export function KinSearchHits(props: {
  readonly state: KinSearchState;
  readonly place?: KinResultReturn;
  readonly onRetry: () => void;
  readonly onOpen: (hit: KinSearchHitView) => void;
  readonly onOpenMessage?: (row: KinSearchMessageRow) => void;
  /** Hits are all docs, so none needs to say what it is. */
  readonly docsOnly?: boolean;
  readonly scope?: KinViewerScope;
  /** Finding nothing says nothing: the list above already answers for the search. */
  readonly quietWhenNone?: boolean;
  readonly shell?: KinShell | null | undefined;
}) {
  const m = useMessages();
  const { state } = props;
  const gt = useGT();
  const grows = useKinTextGrows();
  const [selectedCategory, setSelectedCategory] = useState<KinSearchCategoryId | "all">("all");
  if (state.hits === null) {
    return state.failed ? (
      <KinLoadFailed title={KIN_SEARCH.failed} cause={state.failed.cause} onRetry={props.onRetry} />
    ) : (
      <KinWorkLoading label={gt`Searching`} />
    );
  }
  const messages =
    props.onOpenMessage === undefined
      ? []
      : state.messages.map((hit) => kinSearchMessageRow(hit, m));
  if (state.hits.length === 0 && messages.length === 0)
    return props.quietWhenNone ? null : (
      <EmptyState variant="plain" {...kinSearchNothing(state.answered, props.scope)} />
    );
  const hits = state.hits.map((hit) => kinSearchHit(hit, props.shell, state.answered));
  const groups = kinSearchCategoryGroups(hits, messages, props.shell, m);
  const activeCategory =
    selectedCategory === "all" || groups.some((group) => group.id === selectedCategory)
      ? selectedCategory
      : "all";
  const visibleGroups =
    activeCategory === "all" ? groups : groups.filter((group) => group.id === activeCategory);
  const totalCount = hits.length + messages.length;
  const showChips = !props.docsOnly && groups.length > 1;
  const renderHitRow = (hit: KinSearchHitView, isLast: boolean) => (
    <KinResultRow key={hit.id} id={hit.id} place={props.place}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={hit.accessibilityLabel}
        onPress={() => {
          props.place?.remember(hit.id);
          props.onOpen(hit);
        }}
        className="min-h-16 flex-row items-start gap-3 px-4 py-3 active:opacity-60"
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={kinLines(1, grows)}
              className="min-w-0 shrink font-t3-medium text-foreground"
            >
              {hit.section === null ? hit.title : `${hit.title} › ${hit.section.title}`}
            </Text>
            {hit.private ? <KinWorkPrivateMark label="" /> : null}
          </View>
          {hit.snippet === null ? null : (
            <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
              {hit.snippet}
            </Text>
          )}
        </View>
        {[props.docsOnly ? null : hit.kindLabel, hit.identifier, hit.closed].filter(Boolean)
          .length > 0 ? (
          <Text textRole="caption" className="shrink-0 pt-0.5 text-foreground-muted">
            {[props.docsOnly ? null : hit.kindLabel, hit.identifier, hit.closed]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        ) : null}
      </Pressable>
      {isLast ? null : <View className="ml-4 h-px bg-border-subtle" />}
    </KinResultRow>
  );
  return (
    <View className={cn("gap-3", state.loading && "opacity-60")}>
      {state.failed ? (
        <View className="px-4">
          <Notice
            tone="danger"
            message={kinFailureText(state.failed.cause, `${KIN_SEARCH.failed}.`, undefined, m)}
          />
        </View>
      ) : null}
      {showChips ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
        >
          <Chip
            label={`${m(KIN_SEARCH.allCategory)} (${totalCount})`}
            selected={activeCategory === "all"}
            onPress={() => setSelectedCategory("all")}
          />
          {groups.map((group) => (
            <Chip
              key={group.id}
              label={`${group.label} (${group.count})`}
              selected={activeCategory === group.id}
              onPress={() => setSelectedCategory(group.id)}
            />
          ))}
        </ScrollView>
      ) : null}
      {props.docsOnly ? (
        <View className="px-4">
          <ListSection>
            {hits.map((hit, index) => renderHitRow(hit, index === hits.length - 1))}
          </ListSection>
        </View>
      ) : (
        visibleGroups.map((group) => (
          <View key={group.id} className="px-4">
            <ListSection title={group.label}>
              {group.id === "messages"
                ? group.messages.map((row, index) => (
                    <KinResultRow key={row.id} id={row.id} place={props.place}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={row.accessibilityLabel}
                        onPress={() => {
                          props.place?.remember(row.id);
                          props.onOpenMessage?.(row);
                        }}
                        className="min-h-16 gap-0.5 px-4 py-3 active:opacity-60"
                      >
                        <Text
                          textRole="body"
                          numberOfLines={kinLines(2, grows)}
                          className="text-foreground"
                        >
                          {row.excerpt}
                        </Text>
                        <Text
                          textRole="footnote"
                          numberOfLines={kinLines(1, grows)}
                          className="text-foreground-muted"
                        >
                          {row.meta}
                        </Text>
                      </Pressable>
                      {index === group.messages.length - 1 ? null : (
                        <View className="ml-4 h-px bg-border-subtle" />
                      )}
                    </KinResultRow>
                  ))
                : group.hits.map((hit, index) =>
                    renderHitRow(hit, index === group.hits.length - 1),
                  )}
            </ListSection>
          </View>
        ))
      )}
      {kinSearchFull(state) === null ? null : (
        <Text textRole="footnote" className="px-5 py-1 text-foreground-muted">
          {kinSearchFull(state)}
        </Text>
      )}
    </View>
  );
}
