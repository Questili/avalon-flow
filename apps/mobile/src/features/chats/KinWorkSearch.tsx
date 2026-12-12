import { useIsFocused, useNavigation } from "@react-navigation/native";
import {
  type KinChatListRow,
  kinChatListRowLabel,
} from "@t3tools/client-runtime/kin/kinChatListRows";
import { KIN_SEARCH } from "@t3tools/client-runtime/kin/kinDocs";
import { kinViewerScope } from "@t3tools/client-runtime/kin/kinViewerScope";
import type { KinAccessMeResult, KinChatId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Keyboard, ScrollView, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useAppForeground } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { KinChatRow } from "./components/KinChatRow";
import { KinResultGate } from "./components/KinResultGate";
import { KinResultRow, useKinResultReturn } from "./components/KinResultReturn";
import { KinSearchHits } from "./components/KinSearchHits";
import { KinTaskChatHits, useKinTaskChatHits } from "./components/KinTaskDiscuss";
import { KinWorkFrame, KinWorkToggleRow } from "./components/KinWorkPieces";
import { useKinPreventRemove } from "./kinFormNavigation";
import { useKinOpenHit } from "./state/kinWorkLink";
import { useKinSearch } from "./state/useKinDocs";
import type { KinWorkTarget } from "./state/useKinWork";

type SearchProps = KinWorkTarget & {
  readonly chats?: {
    readonly rows: ReadonlyArray<KinChatListRow>;
    readonly onOpen: (chatId: KinChatId) => void;
    readonly onClose: () => void;
    readonly onFiltering: (filtering: boolean) => void;
    readonly filtering: boolean;
    readonly persistent: boolean;
    readonly bottomClearance: number;
  };
};

function useSearchBack(cancel: (() => void) | undefined) {
  const navigation = useNavigation();
  useHardwareBack(!!cancel, () => {
    cancel?.();
    return true;
  });
  useKinPreventRemove(!!cancel, ({ data }) => {
    if (data.action.type === "GO_BACK" || data.action.type === "POP") cancel?.();
    else navigation.dispatch(data.action);
  });
}

/** The same authorized search as the standalone Work route, or an inline field above Chats. */
export function KinWorkSearch(props: SearchProps) {
  const gt = useGT();
  const overlap = useBarOverlap();
  const { chats } = props;
  useSearchBack(chats?.persistent ? undefined : chats?.onClose);
  const search = (
    <KinResultGate
      environmentId={props.environmentId}
      orgId={props.orgId}
      method="search"
      title={KIN_SEARCH.title}
      inline={chats !== undefined}
      refused={{
        title: gt`Search isn't available`,
        detail: gt`This account can't search this team's work.`,
      }}
    >
      {(me) => <KinSearch {...props} me={me} />}
    </KinResultGate>
  );
  if (!chats) return search;
  return (
    <View
      style={{ marginTop: overlap }}
      className={chats.filtering ? "flex-1 bg-screen" : "bg-screen"}
    >
      {search}
    </View>
  );
}

function KinSearch(props: SearchProps & { readonly me: KinAccessMeResult }) {
  const navigation = useNavigation();
  const { state, search } = useKinSearch(props, null);
  const gt = useGT();
  const placeholder = gt`Name or ID`;
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const place = useKinResultReturn(state.hits !== null && !state.loading);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host must authorize fresh hits whenever the search becomes visible again
  useEffect(() => {
    if (focused && foreground) search.retry();
    else search.suspend();
  }, [focused, foreground, search]);
  const { scrollRef } = place;
  const input = useRef<TextInputInstance>(null);
  const open = useKinOpenHit(props);
  const taskChats = useKinTaskChatHits(props.environmentId, props.orgId, state.text, state.closed);
  const { chats } = props;
  const words = state.text.trim().toLocaleLowerCase();
  const cancel = () => {
    search.setText("");
    chats?.onClose();
  };
  useSearchBack(chats?.persistent && words ? cancel : undefined);
  const filtering = words.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the access gate can replace the query without an input event; restore the inbox before paint
  useLayoutEffect(() => {
    if (chats && chats.filtering !== filtering) chats.onFiltering(filtering);
  }, [chats, filtering]);
  const conversations =
    !chats || !words
      ? []
      : chats.rows
          .filter(
            (row) =>
              row.chat.orgId === props.orgId &&
              row.chat.task === undefined &&
              row.view.title?.toLocaleLowerCase().includes(words),
          )
          .slice(0, 5);

  const resetPlace = () => {
    place.clear();
    if (chats) scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const field = (
    <View className="flex-row items-center gap-2">
      <SearchField
        inputRef={input}
        autoFocus={!chats}
        accessibilityLabel={chats ? KIN_SEARCH.title : placeholder}
        clearAccessibilityLabel={gt`Clear search`}
        placeholder={placeholder}
        value={state.text}
        onSubmit={Keyboard.dismiss}
        onChangeText={(text) => {
          resetPlace();
          search.setText(text);
        }}
      />
      {chats && words ? (
        <View>
          <Button tone="text" size="compact" label={gt`Cancel`} onPress={cancel} />
        </View>
      ) : null}
    </View>
  );
  const closedToggle = (
    <ListSection>
      <KinWorkToggleRow
        label={KIN_SEARCH.includeClosed}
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
      {chats && conversations.length > 0 ? (
        <View className="-mx-4">
          {conversations.map((row) => {
            const id = `chat:${row.chat.chatId}`;
            return (
              <KinResultRow key={id} id={id} place={place}>
                <KinChatRow
                  row={row}
                  time={null}
                  accessibilityLabel={kinChatListRowLabel(row, () => "")}
                  onPress={() => {
                    place.remember(id);
                    chats.onOpen(row.chat.chatId);
                  }}
                />
              </KinResultRow>
            );
          })}
        </View>
      ) : null}
      {chats ? null : closedToggle}
      {!words ? (
        <Text textRole="footnote" className="px-1 text-foreground-muted">
          {gt`Try a name or ID, like W-12. Chat messages aren’t included.`}
        </Text>
      ) : (
        <View className="-mx-4">
          <View className="px-4 pb-2">
            <KinTaskChatHits {...props} hits={taskChats} place={place} />
          </View>
          <KinSearchHits
            place={place}
            state={chats && (state.loading || state.failed) ? { ...state, hits: null } : state}
            scope={kinViewerScope(props.me)}
            shell={props.me.shell}
            onRetry={search.retry}
            onOpen={open}
            quietWhenNone={conversations.length + taskChats.length > 0}
          />
        </View>
      )}
    </>
  );
  if (!chats)
    return (
      <KinWorkFrame
        form
        scrollRef={scrollRef}
        title={KIN_SEARCH.title}
        onBack={() => navigation.goBack()}
      >
        {field}
        {results}
      </KinWorkFrame>
    );
  return (
    <>
      <View className="px-4 py-2" onAccessibilityEscape={cancel}>
        {field}
      </View>
      {!words ? null : (
        <ScrollView
          ref={scrollRef}
          style={{ flexShrink: 1 }}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="interactive"
          automaticallyAdjustKeyboardInsets
          contentInsetAdjustmentBehavior="never"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingBottom: 16 + chats.bottomClearance,
            gap: 8,
          }}
        >
          {results}
          {closedToggle}
        </ScrollView>
      )}
    </>
  );
}
