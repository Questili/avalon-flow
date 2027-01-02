import {
  AVALON_SEARCH,
  avalonSearchCategoryGroups,
  avalonSearchFull,
  avalonSearchHit,
  avalonSearchMessageRow,
  avalonSearchNothing,
  type AvalonSearchCategoryId,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type {
  AvalonSearchHitView,
  AvalonSearchMessageRow,
  AvalonSearchState,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonSearchStands } from "@t3tools/client-runtime/avalon/avalonSearchStands";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import type { AvalonViewerScope } from "@t3tools/client-runtime/avalon/avalonViewerScope";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { cn } from "../../../lib/cn";
import { AvalonResultRow, type AvalonResultReturn } from "./AvalonResultReturn";
import { AvalonLoadFailed } from "./AvalonLoadFailed";
import { AvalonWorkLoading, AvalonWorkPrivateMark } from "./AvalonWorkPieces";
import { avalonLines, useAvalonTextGrows, useAvalonTextStacks } from "./avalonTextGrows";

/**
 * What a search found, grouped by category: each hit opens its task, client, project or doc (at
 * the matching section); a message opens its chat at that message.
 */
export function AvalonSearchHits(props: {
  readonly state: AvalonSearchState;
  readonly place?: AvalonResultReturn;
  readonly onRetry: () => void;
  readonly onOpen: (hit: AvalonSearchHitView) => void;
  readonly onOpenMessage?: (row: AvalonSearchMessageRow) => void;
  /** Hits are all docs, so none needs to say what it is. */
  readonly docsOnly?: boolean;
  readonly scope?: AvalonViewerScope;
  /** Finding nothing says nothing: the list above already answers for the search. */
  readonly quietWhenNone?: boolean;
  /** Another part of the same search hasn't answered, so finding nothing here isn't the answer. */
  readonly stillLooking?: boolean;
  /** The search of Spaces failed too, and a failure with nothing found is said here for both. */
  readonly spacesFailed?: boolean;
}) {
  const m = useMessages();
  const { state } = props;
  const gt = useGT();
  const grows = useAvalonTextGrows();
  const stacks = useAvalonTextStacks();
  const [selectedCategory, setSelectedCategory] = useState<AvalonSearchCategoryId | "all">("all");
  const messages =
    props.onOpenMessage === undefined
      ? []
      : state.messages.map((hit) => avalonSearchMessageRow(hit, m));
  const none = (state.hits ?? []).length === 0 && messages.length === 0;
  // That earlier words matched nothing says nothing of the ones typed since.
  if (state.hits === null || (none && avalonSearchStands(state, state.text)._tag !== "answered")) {
    return state.failed ? (
      <AvalonLoadFailed
        title={m(props.spacesFailed ? AVALON_SEARCH.failed : AVALON_SEARCH.filesFailed)}
        cause={state.failed.cause}
        onRetry={props.onRetry}
      />
    ) : (
      <AvalonWorkLoading label={gt`Searching`} />
    );
  }
  const missed =
    state.memoryMissed === true ? (
      <Text textRole="footnote" className="px-5 text-foreground-muted">
        {m(AVALON_SEARCH.memoryMissed)}
      </Text>
    ) : null;
  if (none)
    return (
      <>
        {missed}
        {props.quietWhenNone ? null : props.stillLooking ? (
          <AvalonWorkLoading label={gt`Searching`} />
        ) : (
          <EmptyState variant="plain" {...avalonSearchNothing(state.answered, props.scope)} />
        )}
      </>
    );
  const hits = state.hits.map((hit) => avalonSearchHit(hit, state.answered));
  const groups = avalonSearchCategoryGroups(hits, messages, m);
  const activeCategory =
    selectedCategory === "all" || groups.some((group) => group.id === selectedCategory)
      ? selectedCategory
      : "all";
  const visibleGroups =
    activeCategory === "all" ? groups : groups.filter((group) => group.id === activeCategory);
  const totalCount = hits.length + messages.length;
  const showChips = !props.docsOnly && groups.length > 1;
  const renderHitRow = (hit: AvalonSearchHitView, isLast: boolean) => (
    <AvalonResultRow key={hit.id} id={hit.id} place={props.place}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={hit.accessibilityLabel}
        onPress={() => {
          props.place?.remember(hit.id);
          props.onOpen(hit);
        }}
        className={cn(
          "min-h-16 px-4 py-3 active:opacity-60",
          stacks ? "gap-1" : "flex-row items-start gap-3",
        )}
      >
        <View className={cn("gap-0.5", !stacks && "min-w-0 flex-1")}>
          <View className="flex-row items-center gap-2">
            <Text
              textRole="body"
              numberOfLines={avalonLines(1, grows)}
              className="min-w-0 shrink font-t3-medium text-foreground"
            >
              {hit.section === null ? hit.title : `${hit.title} › ${hit.section.title}`}
            </Text>
            {hit.private ? <AvalonWorkPrivateMark label="" /> : null}
          </View>
          {hit.snippet === null ? null : (
            <Text
              textRole="footnote"
              numberOfLines={avalonLines(2, grows)}
              className="text-foreground-muted"
            >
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
    </AvalonResultRow>
  );
  return (
    <View className={cn("gap-3", state.loading && "opacity-60")}>
      {state.failed ? (
        <View className="px-4">
          <Notice
            tone="danger"
            message={avalonFailureText(
              state.failed.cause,
              `${m(AVALON_SEARCH.filesFailed)}.`,
              undefined,
              m,
            )}
          />
        </View>
      ) : null}
      {missed}
      {showChips ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
        >
          <Chip
            whole={grows}
            label={`${m(AVALON_SEARCH.allCategory)} (${totalCount})`}
            selected={activeCategory === "all"}
            onPress={() => setSelectedCategory("all")}
          />
          {groups.map((group) => (
            <Chip
              key={group.id}
              whole={grows}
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
                    <AvalonResultRow key={row.id} id={row.id} place={props.place}>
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
                          numberOfLines={avalonLines(2, grows)}
                          className="text-foreground"
                        >
                          {row.excerpt}
                        </Text>
                        <Text
                          textRole="footnote"
                          numberOfLines={avalonLines(1, grows)}
                          className="text-foreground-muted"
                        >
                          {row.meta}
                        </Text>
                      </Pressable>
                      {index === group.messages.length - 1 ? null : (
                        <View className="ml-4 h-px bg-border-subtle" />
                      )}
                    </AvalonResultRow>
                  ))
                : group.hits.map((hit, index) =>
                    renderHitRow(hit, index === group.hits.length - 1),
                  )}
            </ListSection>
          </View>
        ))
      )}
      {avalonSearchFull(state) === null ? null : (
        <Text textRole="footnote" className="px-5 py-1 text-foreground-muted">
          {avalonSearchFull(state)}
        </Text>
      )}
    </View>
  );
}
