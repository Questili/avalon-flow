import { useIsFocused, useNavigation } from "@react-navigation/native";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonViewerScope } from "@t3tools/client-runtime/avalon/avalonViewerScope";
import { AVALON_MONEY_SEARCH_KINDS, type AvalonAccessMeResult } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, ScrollView, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { AppBar } from "./components/AvalonAppBar";
import type { AppBarProps } from "../../components/ui/AppBar.types";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAppForeground } from "../../lib/appState";
import { AvalonResultGate } from "./components/AvalonResultGate";
import { useAvalonResultReturn } from "./components/AvalonResultReturn";
import { EngineSearchHits } from "./engine/EngineSearchHits";
import { AvalonSearchHits } from "./components/AvalonSearchHits";
import { AvalonTaskChatHits, useAvalonTaskChatHits } from "./components/AvalonTaskDiscuss";
import { AvalonWorkFrame, AvalonWorkToggleRow } from "./components/AvalonWorkPieces";
import { useAvalonOpenHit, useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonSearch } from "./state/useAvalonDocs";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

type SearchProps = AvalonWorkTarget & {
  readonly children?: ReactNode;
  /** Words the box opens with; the host still decides what they find. */
  readonly initialText?: string;
  readonly inline?: {
    readonly header: AppBarProps;
    readonly bottomClearance: number;
    readonly onRefresh: () => void;
    readonly refreshing: boolean;
  };
};

/** A search gate can replace the query and hits together without blocking the underlying page. */
export function AvalonWorkSearch(props: SearchProps) {
  const gt = useGT();
  const { inline } = props;
  return (
    <AvalonResultGate
      environmentId={props.environmentId}
      orgId={props.orgId}
      method="search"
      title={AVALON_SEARCH.title}
      {...(inline
        ? {
            renderFallback: (failure: ReactNode) => (
              <>
                <AppBar {...inline.header} />
                <ScreenContent surface="screen">
                  {failure}
                  {props.children}
                </ScreenContent>
              </>
            ),
          }
        : {})}
      refused={{
        title: gt`Search isn't available`,
        detail: gt`This account can't search this team's work.`,
      }}
    >
      {(me) => <AvalonSearch {...props} me={me} />}
    </AvalonResultGate>
  );
}

function AvalonSearch(props: SearchProps & { readonly me: AvalonAccessMeResult }) {
  const navigation = useNavigation();
  const { inline } = props;
  const { state, search } = useAvalonSearch(props, inline ? AVALON_MONEY_SEARCH_KINDS : null);
  const gt = useGT();
  const m = useMessages();
  const overlap = useBarOverlap();
  const placeholder = inline
    ? m(AVALON_SEARCH.moneyPlaceholder)
    : m(AVALON_SEARCH.mobilePlaceholder);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const place = useAvalonResultReturn(state.hits !== null && !state.loading);
  const [initialText] = useState(() => props.initialText?.trim() ?? "");
  const [engineCount, setEngineCount] = useState(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host once for the words the screen was opened with
  useEffect(() => {
    if (initialText !== "") search.setText(initialText);
  }, [search, initialText]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host must authorize fresh hits whenever the search becomes visible again
  useEffect(() => {
    if (focused && foreground) search.retry();
    else search.suspend();
  }, [focused, foreground, search]);
  const { scrollRef } = place;
  const input = useRef<TextInputInstance>(null);
  const open = useAvalonOpenHit(props);
  const openRecord = useAvalonWorkLink();
  const taskChats = useAvalonTaskChatHits(
    props.environmentId,
    props.orgId,
    inline ? "" : state.text,
    state.closed,
  );
  const words = state.text.trim();
  const refresh = useAvalonListPull(state.loading || inline?.refreshing === true, () => {
    inline?.onRefresh();
    search.retry();
  });
  const resetPlace = () => {
    place.clear();
    if (inline) scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const changeText = (text: string) => {
    resetPlace();
    search.setText(text);
  };
  const closedToggle = (
    <ListSection>
      <AvalonWorkToggleRow
        label={AVALON_SEARCH.includeClosed}
        value={state.closed}
        onValueChange={(closed) => {
          resetPlace();
          search.setClosed(closed);
        }}
      />
    </ListSection>
  );
  const results = (
    <>
      {inline ? null : closedToggle}
      {!words ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {m(AVALON_SEARCH.emptyHint)}
        </Text>
      ) : (
        <View className="-mx-4">
          <View className="px-4 pb-2">
            <AvalonTaskChatHits {...props} hits={taskChats} place={place} />
          </View>
          {inline ? null : (
            <EngineSearchHits
              target={props}
              text={state.text}
              includeDone={state.closed}
              onCount={setEngineCount}
            />
          )}
          <AvalonSearchHits
            place={place}
            state={inline && (state.loading || state.failed) ? { ...state, hits: null } : state}
            scope={avalonViewerScope(props.me)}
            shell={props.me.shell}
            onRetry={search.retry}
            onOpen={open}
            // A message opens its chat at that message, as a notice's tap does.
            onOpenMessage={(row) =>
              openRecord("AvalonChat", {
                environmentId: String(props.environmentId),
                orgId: String(props.orgId),
                chatId: String(row.chatId),
                message: row.messageId,
              })
            }
            quietWhenNone={taskChats.length > 0 || engineCount > 0}
          />
        </View>
      )}
    </>
  );
  if (!inline)
    return (
      <AvalonWorkFrame
        form
        scrollRef={scrollRef}
        title={AVALON_SEARCH.title}
        onBack={() => navigation.goBack()}
      >
        <View className="flex-row">
          <SearchField
            inputRef={input}
            accessibilityLabel={placeholder}
            clearAccessibilityLabel={gt`Clear search`}
            placeholder={placeholder}
            value={state.text}
            onSubmit={Keyboard.dismiss}
            onChangeText={changeText}
          />
        </View>
        {results}
      </AvalonWorkFrame>
    );
  return (
    <>
      <AppBar
        {...inline.header}
        search={{
          placement: "top",
          compactToolbar: false,
          value: state.text,
          placeholder,
          accessibilityLabel: AVALON_SEARCH.title,
          onChangeText: changeText,
        }}
      />
      <ScreenContent surface="screen">
        <View className={words ? "hidden" : "flex-1"}>{props.children}</View>
        {!words ? null : (
          <ScrollView
            ref={scrollRef}
            className="flex-1"
            style={{ marginTop: overlap }}
            refreshControl={<RefreshControl {...refresh} />}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            automaticallyAdjustKeyboardInsets
            contentInsetAdjustmentBehavior="never"
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingBottom: 16 + inline.bottomClearance,
              gap: 8,
            }}
          >
            {results}
            {closedToggle}
          </ScrollView>
        )}
      </ScreenContent>
    </>
  );
}
