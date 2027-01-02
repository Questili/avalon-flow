import { useAtomValue } from "@effect/atom-react";
import {
  StackActions,
  useIsFocused,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { AVALON_SEARCH } from "@t3tools/client-runtime/avalon/avalonDocs";
import {
  AVALON_FILES,
  AVALON_FILES_RECENT_LIMIT,
} from "@t3tools/client-runtime/avalon/avalonFiles";
import { avalonViewerScope } from "@t3tools/client-runtime/avalon/avalonViewerScope";
import type { AvalonAccessMeResult } from "@t3tools/contracts/avalonPeople";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef } from "react";
import { Keyboard, type TextInputInstance, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { SearchField } from "../../components/ui/SearchField";
import { useAppForeground } from "../../lib/appState";
import { NO_LINK, targetOf } from "./components/AvalonFormShell";
import { AvalonResultGate } from "./components/AvalonResultGate";
import { AvalonResultRow, useAvalonResultReturn } from "./components/AvalonResultReturn";
import { AvalonSearchHits } from "./components/AvalonSearchHits";
import { AvalonTaskChatHits, useAvalonTaskChatHits } from "./components/AvalonTaskChatHits";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { EngineSearchHits, useEngineSearchHits } from "./engine/EngineSearchHits";
import { useAvalonOpenHit, useAvalonWorkLink } from "./state/avalonWorkLink";
import { useAvalonSearch } from "./state/useAvalonDocs";
import { avalonFiles } from "./state/useAvalonFiles";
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

const noRecentFiles = Atom.make(null);

function AvalonSearch(
  props: AvalonWorkTarget & { readonly initialText: string; readonly me: AvalonAccessMeResult },
) {
  const navigation = useNavigation();
  const { state, search } = useAvalonSearch(props);
  const gt = useGT();
  const m = useMessages();
  const placeholder = m(AVALON_SEARCH.mobilePlaceholder);
  const focused = useIsFocused();
  const foreground = useAppForeground();
  const active = focused && foreground;
  const { environmentId, orgId } = props;
  const words = state.text.trim();
  const engine = useEngineSearchHits(props, state.text, active);
  const recent = useAtomValue(
    active && !words
      ? avalonFiles.list({ environmentId, input: { orgId, view: "recent" } })
      : noRecentFiles,
  );
  const files =
    recent && AsyncResult.isSuccess(recent)
      ? recent.value.items.slice(0, AVALON_FILES_RECENT_LIMIT)
      : [];
  const ready = words
    ? !state.loading && (state.hits !== null || state.failed !== null)
    : recent !== null && !AsyncResult.isInitial(recent);
  const place = useAvalonResultReturn(ready && engine.ready);
  const initialText = useRef(props.initialText.trim());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the host once for the words the screen was opened with
  useEffect(() => {
    if (initialText.current !== "") search.setText(initialText.current);
    initialText.current = "";
  }, [search]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the host must authorize fresh hits whenever the search becomes visible again
  useEffect(() => {
    if (active) search.retry();
    else search.suspend();
  }, [active, search]);
  const { scrollRef } = place;
  const input = useRef<TextInputInstance>(null);
  const open = useAvalonOpenHit(props);
  const openRecord = useAvalonWorkLink();
  const taskChats = useAvalonTaskChatHits(props.environmentId, props.orgId, state.text);
  const changeText = (text: string) => {
    place.clear();
    search.setText(text);
  };
  const retryAll = () => {
    search.retry();
    if (engine.stands._tag === "failed") engine.searchAgain();
  };
  const results = (
    <View className="-mx-4">
      {words ? (
        <View className="px-4 pb-2">
          <AvalonTaskChatHits {...props} hits={taskChats} place={place} />
        </View>
      ) : (
        <View className="gap-3 px-4 pb-3">
          <Text textRole="footnote" className="px-1 text-foreground-muted">
            {m(AVALON_SEARCH.emptyHint)}
          </Text>
          {files.length > 0 ? (
            <ListSection title={m(AVALON_FILES.recent)}>
              {files.map((file) => {
                const id = `file:${file.id}`;
                return (
                  <AvalonResultRow key={id} id={id} place={place}>
                    <ListRow
                      icon={file.doc ? "doc.text" : "doc"}
                      label={file.name}
                      onPress={() => {
                        place.remember(id);
                        navigation.dispatch(
                          file.doc
                            ? StackActions.push("AvalonDoc", {
                                environmentId,
                                orgId,
                                doc: file.doc.key,
                              })
                            : StackActions.push("AvalonFile", {
                                environmentId,
                                orgId,
                                file: file.id,
                                name: file.name,
                              }),
                        );
                      }}
                    />
                  </AvalonResultRow>
                );
              })}
            </ListSection>
          ) : null}
        </View>
      )}
      {active ? (
        <EngineSearchHits
          target={props}
          results={engine}
          place={place}
          saidElsewhere={
            state.failed !== null && !state.hits?.length && state.messages.length === 0
          }
        />
      ) : null}
      {words ? (
        <>
          <AvalonSearchHits
            place={place}
            state={state}
            scope={avalonViewerScope(props.me)}
            onRetry={retryAll}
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
            stillLooking={engine.stands._tag === "looking"}
            spacesFailed={engine.stands._tag === "failed"}
            quietWhenNone={
              taskChats.length > 0 ||
              engine.adds.status === "loading" ||
              engine.stands._tag === "failed" ||
              engine.hits.length > 0 ||
              engine.adds.rows.length > 0
            }
          />
          {state.messageCursor === undefined ? null : (
            <Button
              tone="text"
              label={m(AVALON_SCREEN_COPY.showOlderMessages)}
              disabled={state.loading}
              onPress={() => void search.moreMessages()}
            />
          )}
        </>
      ) : null}
    </View>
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
