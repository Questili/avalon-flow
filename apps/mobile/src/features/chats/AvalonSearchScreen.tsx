import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import { avalonViewerScope } from "@t3tools/client-runtime/avalon/avalonViewerScope";
import type { AvalonAccessMeResult } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { useAppForeground } from "../../lib/appState";
import { NO_LINK, targetOf } from "./components/AvalonFormShell";
import { AvalonResultGate } from "./components/AvalonResultGate";
import { useAvalonResultReturn } from "./components/AvalonResultReturn";
import { AvalonSearchHits } from "./components/AvalonSearchHits";
import { AvalonTaskChatHits, useAvalonTaskChatHits } from "./components/AvalonTaskChatHits";
import { AvalonWorkFrame, AvalonWorkToggleRow } from "./components/AvalonWorkPieces";
import { EngineSearchHits } from "./engine/EngineSearchHits";
import { useAvalonOpenHit, useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonSearch } from "./state/useAvalonDocs";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonSearchParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** Words the box opens with, such as those typed over the chat list. */
  readonly text?: string;
};

/** One search box over what is in the Spaces, docs, messages and, for the owner level, memory. */
export function AvalonSearchScreen({ route }: StaticScreenProps<AvalonSearchParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <AvalonWorkFrame title={AVALON_SEARCH.title} onBack={() => navigation.goBack()}>
        {NO_LINK}
      </AvalonWorkFrame>
    );
  return (
    <AvalonResultGate
      environmentId={target.environmentId}
      orgId={target.orgId}
      title={AVALON_SEARCH.title}
      refused={{
        title: gt`Search isn't available`,
        detail: gt`This account can't search this team's work.`,
      }}
    >
      {(me) => <AvalonSearch {...target} initialText={route.params.text ?? ""} me={me} />}
    </AvalonResultGate>
  );
}

function AvalonSearch(
  props: AvalonWorkTarget & { readonly initialText: string; readonly me: AvalonAccessMeResult },
) {
  const navigation = useNavigation();
  const { state, search } = useAvalonSearch(props, null);
  const gt = useGT();
  const m = useMessages();
  const placeholder = m(AVALON_SEARCH.mobilePlaceholder);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const place = useAvalonResultReturn(state.hits !== null && !state.loading);
  const [initialText] = useState(() => props.initialText.trim());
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
    state.text,
    state.closed,
  );
  const words = state.text.trim();
  const changeText = (text: string) => {
    place.clear();
    search.setText(text);
  };
  const closedToggle = (
    <ListSection>
      <AvalonWorkToggleRow
        label={AVALON_SEARCH.includeClosed}
        value={state.closed}
        onValueChange={(closed) => {
          place.clear();
          search.setClosed(closed);
        }}
      />
    </ListSection>
  );
  const results = (
    <>
      {closedToggle}
      {!words ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {m(AVALON_SEARCH.emptyHint)}
        </Text>
      ) : (
        <View className="-mx-4">
          <View className="px-4 pb-2">
            <AvalonTaskChatHits {...props} hits={taskChats} place={place} />
          </View>
          <EngineSearchHits
            target={props}
            text={state.text}
            includeDone={state.closed}
            onCount={setEngineCount}
          />
          <AvalonSearchHits
            place={place}
            state={state}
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
}
