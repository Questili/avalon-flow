import {
  KIN_SEARCH,
  KIN_SEARCH_MESSAGES,
  kinSearchFull,
  kinSearchHit,
  kinSearchMessageRow,
  kinSearchNothing,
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
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { EmptyState } from "../../../components/ui/EmptyState";
import { ListSection } from "../../../components/ui/ListSection";
import { Notice } from "../../../components/ui/Notice";
import { cn } from "../../../lib/cn";
import { KinResultRow, type KinResultReturn } from "./KinResultReturn";
import { KinLoadFailed } from "./KinLoadFailed";
import { KinWorkLoading, KinWorkPrivateMark } from "./KinWorkPieces";
import { kinLines, useKinTextGrows } from "./kinTextGrows";

/**
 * What a search found: each hit opens the task, client, project or doc, a doc at the section; a
 * message opens its chat at that message.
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
  return (
    <View className={cn(state.loading && "opacity-60")}>
      {state.failed ? (
        <View className="px-4 pb-2">
          <Notice
            tone="danger"
            message={kinFailureText(state.failed.cause, `${KIN_SEARCH.failed}.`, undefined, m)}
          />
        </View>
      ) : null}
      {hits.map((hit) => (
        <KinResultRow key={hit.id} id={hit.id} place={props.place}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={hit.accessibilityLabel}
            onPress={() => {
              props.place?.remember(hit.id);
              props.onOpen(hit);
            }}
            className="min-h-16 flex-row items-start gap-3 px-5 py-3 active:opacity-60"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-2">
                <Text
                  textRole="body"
                  numberOfLines={kinLines(1, grows)}
                  className="min-w-0 shrink text-foreground"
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
            <Text textRole="footnote" className="text-foreground-muted">
              {[props.docsOnly ? null : hit.kindLabel, hit.identifier, hit.closed]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </Pressable>
          <View className="ml-5 h-px bg-border-subtle" />
        </KinResultRow>
      ))}
      {kinSearchFull(state) === null ? null : (
        <Text textRole="footnote" className="px-5 py-3 text-foreground-muted">
          {kinSearchFull(state)}
        </Text>
      )}
      {messages.length === 0 ? null : (
        <View className="px-4 pt-3">
          <ListSection title={m(KIN_SEARCH_MESSAGES)}>
            {messages.map((row, index) => (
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
                {index === messages.length - 1 ? null : (
                  <View className="ml-4 h-px bg-border-subtle" />
                )}
              </KinResultRow>
            ))}
          </ListSection>
        </View>
      )}
    </View>
  );
}
