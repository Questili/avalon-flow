import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_OFFLINE_PAGE } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_LIST_NEW } from "@t3tools/client-runtime/avalon/avalonListNew";
import {
  AVALON_LISTS,
  AVALON_LISTS_PAGE,
  avalonListsIndex,
  type AvalonListIndexRow,
} from "@t3tools/client-runtime/avalon/avalonLists";
import { avalonPlaceLists } from "@t3tools/client-runtime/avalon/avalonWorkHome";
import { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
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
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonLoading } from "./components/AvalonScreenState";
import { AvalonScrollView, useAvalonBottomInset } from "./components/AvalonScrollView";
import { useAvalonListPull } from "./components/useAvalonListPull";
import { AvalonWorkRowSkeletons } from "./components/AvalonSkeletons";
import { avalonLines, useAvalonTextGrows } from "./components/avalonTextGrows";
import { useAvalonAskAgent, useAvalonListNew, useAvalonLists } from "./state/useAvalonMoney";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonListsParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

const decodeEnvironmentId = Schema.decodeUnknownOption(EnvironmentId);
const decodeOrgId = Schema.decodeUnknownOption(AvalonOrgId);

/** Lists as a page of its own, from the menu or a link. */
export function AvalonListsScreen({ route }: StaticScreenProps<AvalonListsParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = Option.getOrNull(decodeEnvironmentId(route.params.environmentId));
  const orgId = Option.getOrNull(decodeOrgId(route.params.orgId));
  if (environmentId === null || orgId === null)
    return (
      <View collapsable={false} className="flex-1 bg-screen">
        <AppBar title={AVALON_LISTS.title} onBack={() => navigation.goBack()} />
        <ScreenContent surface="screen">
          <EmptyState
            variant="plain"
            title={gt`This link doesn't open anything`}
            detail={gt`Open Lists from the More actions menu in Tasks or Settings.`}
          />
        </ScreenContent>
      </View>
    );
  return <AvalonListsPage environmentId={environmentId} orgId={orgId} />;
}

/**
 * Every list the company keeps, by name, each opening its own page. The owner level makes a new
 * one here; anyone else asks an agent to start tracking something.
 */
export function AvalonListsPage(props: AvalonWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const bottomInset = useAvalonBottomInset();
  const { environmentId, orgId } = props;
  const lists = useAvalonLists(props, { enabled: true, archived: true });
  const agent = useAvalonAskAgent(props, null);
  const canMake = useAvalonListNew(props).allowed;
  const [text, setText] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const { state } = lists;
  const pull = useAvalonListPull(lists.waiting, lists.refresh);
  const make = () => navigation.navigate("AvalonListNew", { environmentId, orgId });
  const ask = agent === null ? null : () => agent.ask(AVALON_LISTS.askMessage);
  const openList = (row: AvalonListIndexRow) =>
    navigation.dispatch(
      StackActions.push("AvalonList", {
        environmentId: String(environmentId),
        orgId: String(orgId),
        list: row.list,
      }),
    );
  const index =
    state._tag === "ready" ? avalonListsIndex(avalonPlaceLists(state.value.lists)) : null;
  const wanted = text.trim().toLowerCase();
  const match = (row: AvalonListIndexRow) => row.name.toLowerCase().includes(wanted);
  const active = index?.active.filter(match) ?? [];
  const archived = index?.archived.filter(match) ?? [];
  const archivedOpen = showArchived || wanted !== "";

  const body =
    state._tag === "loading" ? (
      <AvalonLoading
        label={m(AVALON_LISTS_PAGE.loading)}
        onRetry={lists.refresh}
        skeleton={<AvalonWorkRowSkeletons />}
      />
    ) : state._tag === "refused" ? (
      <EmptyState
        variant="plain"
        title={m(AVALON_LISTS_PAGE.refused)}
        detail={m(AVALON_LISTS_PAGE.refusedDetail)}
      />
    ) : state._tag === "gone" ? (
      <EmptyState
        variant="plain"
        title={m(AVALON_OFFLINE_PAGE.title)}
        detail={m(AVALON_OFFLINE_PAGE.detail)}
      />
    ) : state._tag === "failed" ? (
      <AvalonLoadFailed
        title={AVALON_LISTS.loadFailed}
        cause={state.cause}
        onRetry={lists.refresh}
      />
    ) : index !== null && index.active.length === 0 && index.archived.length === 0 ? (
      <EmptyState
        variant="plain"
        title={AVALON_LISTS.none.title}
        detail={AVALON_LISTS.none.detail}
        action={
          canMake ? (
            <Button tone="primary" label={AVALON_LIST_NEW.newList} onPress={make} />
          ) : ask === null ? undefined : (
            <Button tone="secondary" label={AVALON_LISTS.ask} onPress={ask} />
          )
        }
      />
    ) : (
      <>
        {active.length === 0 && archived.length === 0 ? (
          <Text textRole="body" className="px-5 py-6 text-foreground-muted">
            {m(AVALON_LISTS_PAGE.noMatch)}
          </Text>
        ) : (
          active.map((row) => (
            <AvalonListsRow key={row.list} row={row} onPress={() => openList(row)} />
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
                {`${AVALON_LISTS.archived} · ${archived.length}`}
              </Text>
            </Pressable>
            {archivedOpen
              ? archived.map((row) => (
                  <AvalonListsRow key={row.list} row={row} onPress={() => openList(row)} />
                ))
              : null}
          </>
        )}
      </>
    );

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={AVALON_LISTS.title}
        onBack={() => navigation.goBack()}
        actions={
          canMake
            ? [
                {
                  accessibilityLabel: AVALON_LIST_NEW.newList,
                  icon: "plus",
                  primary: true,
                  onPress: make,
                },
              ]
            : ask === null
              ? []
              : [
                  {
                    accessibilityLabel: AVALON_LISTS.ask,
                    icon: "plus",
                    primary: true,
                    onPress: ask,
                  },
                ]
        }
        {...(index === null || (index.active.length + index.archived.length === 0 && !wanted)
          ? {}
          : {
              search: {
                placement: "top",
                compactToolbar: false,
                value: text,
                onChangeText: setText,
                placeholder: m(AVALON_LISTS_PAGE.search),
                closeAccessibilityLabel: gt`Close search`,
                clearAccessibilityLabel: gt`Clear search`,
              },
            })}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          refreshControl={
            state._tag === "ready" || state._tag === "failed" ? (
              <RefreshControl {...pull} />
            ) : undefined
          }
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 32 + bottomInset }}
        >
          {body}
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}

function AvalonListsRow(props: { readonly row: AvalonListIndexRow; readonly onPress: () => void }) {
  const { row } = props;
  const grows = useAvalonTextGrows();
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
          <Text textRole="body" numberOfLines={avalonLines(1, grows)} className="text-foreground">
            {row.name}
          </Text>
          <Text
            textRole="footnote"
            numberOfLines={avalonLines(1, grows)}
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
