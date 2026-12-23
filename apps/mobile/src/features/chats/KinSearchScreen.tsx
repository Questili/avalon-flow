import { useIsFocused, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_SEARCH } from "@t3tools/client-runtime/kin/kinDocs";
import { kinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import type { KinAccessMeResult } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Keyboard, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { useAppForeground } from "../../lib/appState";
import { NO_LINK, targetOf } from "./components/KinFormShell";
import { KinResultGate } from "./components/KinResultGate";
import { useKinResultReturn } from "./components/KinResultReturn";
import { KinSearchHits } from "./components/KinSearchHits";
import { KinTaskChatHits, useKinTaskChatHits } from "./components/KinTaskChatHits";
import { KinWorkFrame, KinWorkToggleRow } from "./components/KinWorkPieces";
import { EngineSearchHits } from "./engine/EngineSearchHits";
import { useKinOpenHit, useKinWorkLink } from "./state/kinWorkLink";
import { useKinSearch } from "./state/useKinDocs";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinSearchParams = {
  readonly environmentId: string;
  readonly orgId: string;
  /** Words the box opens with, such as those typed over the chat list. */
  readonly text?: string;
};

/** One search box over what is in the Spaces, docs, messages and, for the owner level, memory. */
export function KinSearchScreen({ route }: StaticScreenProps<KinSearchParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  if (target === null)
    return (
      <KinWorkFrame title={KIN_SEARCH.title} onBack={() => navigation.goBack()}>
        {NO_LINK}
      </KinWorkFrame>
    );
  return (
    <KinResultGate
      environmentId={target.environmentId}
      orgId={target.orgId}
      method="search"
      title={KIN_SEARCH.title}
      refused={{
        title: gt`Search isn't available`,
        detail: gt`This account can't search this team's work.`,
      }}
    >
      {(me) => <KinSearch {...target} initialText={route.params.text ?? ""} me={me} />}
    </KinResultGate>
  );
}

function KinSearch(
  props: KinWorkTarget & { readonly initialText: string; readonly me: KinAccessMeResult },
) {
  const navigation = useNavigation();
  const { state, search } = useKinSearch(props, null);
  const gt = useGT();
  const m = useMessages();
  const placeholder = m(KIN_SEARCH.mobilePlaceholder);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const place = useKinResultReturn(state.hits !== null && !state.loading);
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
  const open = useKinOpenHit(props);
  const openRecord = useKinWorkLink();
  const taskChats = useKinTaskChatHits(props.environmentId, props.orgId, state.text, state.closed);
  const words = state.text.trim();
  const changeText = (text: string) => {
    place.clear();
    search.setText(text);
  };
  const closedToggle = (
    <ListSection>
      <KinWorkToggleRow
        label={KIN_SEARCH.includeClosed}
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
          {m(KIN_SEARCH.emptyHint)}
        </Text>
      ) : (
        <View className="-mx-4">
          <View className="px-4 pb-2">
            <KinTaskChatHits {...props} hits={taskChats} place={place} />
          </View>
          <EngineSearchHits
            target={props}
            text={state.text}
            includeDone={state.closed}
            onCount={setEngineCount}
          />
          <KinSearchHits
            place={place}
            state={state}
            scope={kinViewerScope(props.me)}
            shell={props.me.shell}
            onRetry={search.retry}
            onOpen={open}
            // A message opens its chat at that message, as a notice's tap does.
            onOpenMessage={(row) =>
              openRecord("KinChat", {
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
    <KinWorkFrame
      form
      scrollRef={scrollRef}
      title={KIN_SEARCH.title}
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
    </KinWorkFrame>
  );
}
