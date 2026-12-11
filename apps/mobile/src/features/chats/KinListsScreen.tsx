import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_OFFLINE_PAGE } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_LIST_NEW } from "@t3tools/client-runtime/kin/kinListNew";
import {
  KIN_LISTS,
  KIN_LISTS_PAGE,
  kinListsIndex,
  type KinListIndexRow,
} from "@t3tools/client-runtime/kin/kinLists";
import { kinPlaceLists } from "@t3tools/client-runtime/kin/kinWorkHome";
import { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { KinListBanner } from "./components/KinListBanner";
import { KinLoadFailed } from "./components/KinLoadFailed";
import { KinLoading } from "./components/KinScreenState";
import { KinScrollView, useKinBottomInset } from "./components/KinScrollView";
import { KinWorkRowSkeletons } from "./components/KinSkeletons";
import { kinLines, useKinTextGrows } from "./components/kinTextGrows";
import { kinPlacesAtom } from "./state/kinChatOnly";
import { useKinAskAgent, useKinListNew, useKinLists } from "./state/useKinMoney";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinListsParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(KinOrgId);

/**
 * The way into Lists from Chats, after Scheduled, for whoever may read lists: with Money every
 * list is theirs, without it only those the company shares with the team, so their read decides.
 */
export function KinListsEntry(props: KinWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const places = useAtomValue(kinPlacesAtom(props));
  const money = places.destinations.includes("money");
  const lists = useKinLists(props, { enabled: places.answered && !money });
  if (!places.answered || (!money && lists.state._tag !== "ready")) return null;
  const summary = gt`Everything your agents keep track of`;
  return (
    <>
      <KinListBanner
        title={KIN_LISTS.title}
        summary={summary}
        symbol="list.bullet"
        accessibilityLabel={`${KIN_LISTS.title}. ${summary}`}
        accessibilityHint={summary}
        onPress={() =>
          navigation.dispatch(
            StackActions.push("KinLists", {
              environmentId: String(props.environmentId),
              orgId: String(props.orgId),
            }),
          )
        }
      />
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}

/** Lists as a page of its own, from Chats or a link. */
export function KinListsScreen({ route }: StaticScreenProps<KinListsParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={KIN_LISTS.title} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <EmptyState
            variant="plain"
            title={gt`This link doesn't open anything`}
            detail={gt`Open Lists from Chats.`}
          />
        </ScreenContent>
      </View>
    );
  return <KinListsPage environmentId={environmentId} orgId={orgId} />;
}

/**
 * Every list the company keeps, by name, each opening its own page. The owner level makes a new
 * one here; anyone else asks an agent to start tracking something.
 */
export function KinListsPage(props: KinWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const bottomInset = useKinBottomInset();
  const { environmentId, orgId } = props;
  const lists = useKinLists(props, { enabled: true, archived: true });
  const agent = useKinAskAgent(props, null);
  const canMake = useKinListNew(props).allowed;
  const [text, setText] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const { state } = lists;
  const make = () => navigation.navigate("KinListNew", { environmentId, orgId });
  const ask = agent === null ? null : () => agent.ask(KIN_LISTS.askMessage);
  const openList = (row: KinListIndexRow) =>
    navigation.dispatch(
      StackActions.push("KinList", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        list: row.list,
      }),
    );
  const index = state._tag === "ready" ? kinListsIndex(kinPlaceLists(state.value.lists)) : null;
  const wanted = text.trim().toLowerCase();
  const match = (row: KinListIndexRow) => row.name.toLowerCase().includes(wanted);
  const active = index?.active.filter(match) ?? [];
  const archived = index?.archived.filter(match) ?? [];
  const archivedOpen = showArchived || wanted !== "";

  const body =
    state._tag === "loading" ? (
      <KinLoading
        label={m(KIN_LISTS_PAGE.loading)}
        onRetry={lists.refresh}
        skeleton={<KinWorkRowSkeletons />}
      />
    ) : state._tag === "refused" ? (
      <EmptyState
        variant="plain"
        title={m(KIN_LISTS_PAGE.refused)}
        detail={m(KIN_LISTS_PAGE.refusedDetail)}
      />
    ) : state._tag === "gone" ? (
      <EmptyState
        variant="plain"
        title={m(KIN_OFFLINE_PAGE.title)}
        detail={m(KIN_OFFLINE_PAGE.detail)}
      />
    ) : state._tag === "failed" ? (
      <KinLoadFailed title={KIN_LISTS.loadFailed} cause={state.cause} onRetry={lists.refresh} />
    ) : index !== null && index.active.length === 0 && index.archived.length === 0 ? (
      <EmptyState
        variant="plain"
        title={KIN_LISTS.none.title}
        detail={KIN_LISTS.none.detail}
        action={
          canMake ? (
            <Button tone="primary" label={KIN_LIST_NEW.newList} onPress={make} />
          ) : ask === null ? undefined : (
            <Button tone="secondary" label={KIN_LISTS.ask} onPress={ask} />
          )
        }
      />
    ) : (
      <>
        {active.length === 0 && archived.length === 0 ? (
          <Text textRole="body" className="px-5 py-6 text-foreground-muted">
            {m(KIN_LISTS_PAGE.noMatch)}
          </Text>
        ) : (
          active.map((row) => (
            <KinListsRow key={row.list} row={row} onPress={() => openList(row)} />
          ))
        )}
        {archived.length === 0 ? null : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: archivedOpen }}
              onPress={() => setShowArchived(!showArchived)}
              className="min-h-11 flex-row items-center gap-2 px-5 pt-4 pb-2 active:opacity-60"
            >
              <SymbolView
                name={archivedOpen ? "chevron.down" : "chevron.right"}
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {`${KIN_LISTS.archived} · ${archived.length}`}
              </Text>
            </Pressable>
            {archivedOpen
              ? archived.map((row) => (
                  <KinListsRow key={row.list} row={row} onPress={() => openList(row)} />
                ))
              : null}
          </>
        )}
      </>
    );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={KIN_LISTS.title}
        onBack={() => navigation.goBack()}
        actions={
          canMake
            ? [
                {
                  accessibilityLabel: KIN_LIST_NEW.newList,
                  icon: "plus",
                  primary: true,
                  onPress: make,
                },
              ]
            : ask === null
              ? []
              : [{ accessibilityLabel: KIN_LISTS.ask, icon: "plus", primary: true, onPress: ask }]
        }
        {...(index === null || index.active.length + index.archived.length === 0
          ? {}
          : {
              search: {
                value: text,
                onChangeText: setText,
                placeholder: m(KIN_LISTS_PAGE.search),
                closeAccessibilityLabel: gt`Close search`,
                clearAccessibilityLabel: gt`Clear search`,
              },
            })}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 32 + bottomInset }}
        >
          {body}
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}

function KinListsRow(props: { readonly row: KinListIndexRow; readonly onPress: () => void }) {
  const { row } = props;
  const grows = useKinTextGrows();
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${row.name}. ${row.line}`}
        onPress={props.onPress}
        className="min-h-16 flex-row items-center gap-3 px-5 py-3 active:opacity-60"
      >
        <SymbolView
          name="list.bullet"
          size={18}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="body" numberOfLines={kinLines(1, grows)} className="text-foreground">
            {row.name}
          </Text>
          <Text
            textRole="footnote"
            numberOfLines={kinLines(1, grows)}
            className="text-foreground-muted"
          >
            {row.line}
          </Text>
        </View>
      </Pressable>
      <View className="ml-5 h-px bg-border-subtle" />
    </>
  );
}
