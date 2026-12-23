import { AVALON_SCREEN_COPY } from "@t3tools/client-runtime/avalon/avalonScreenCopy";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  avalonPlaceParts,
  type AvalonSpacePlace,
} from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Menu } from "../../components/ui/Menu";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonLoadFailed } from "./components/AvalonLoadFailed";
import { AvalonPlainSheet } from "./components/AvalonPlainSheet";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { AvalonWorkFrame, AvalonWorkLoading } from "./components/AvalonWorkPieces";
import { NO_LINK, targetOf } from "./components/AvalonFormShell";
import { useAvalonListPull } from "./components/useAvalonListPull";
import {
  AVALON_PHONE_DOCK_MAX_SPACES,
  avalonPhoneDockActiveReplace,
  avalonPhoneSpaceTab,
} from "./avalonPhoneDock";
import { readAvalonIsHome } from "./state/avalonHome";
import { avalonHomeTabAtom } from "./state/avalonHomeTab";
import { engineIcon } from "./engine/engineIcon";
import { EngineArchivedSpaces } from "./engine/govern/EngineArchived";
import { useAvalonEngineOwner } from "./engine/govern/useAvalonEngineGovern";
import { useEngineAskChief } from "./engine/useEngineBuild";
import { useAvalonPhoneDock } from "./state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonAllSpacesParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

/**
 * Native sheet listing every Space this viewer can open, with one-tap pinning and reordering
 * for the phone's dock and drafts for owners.
 */
export function AvalonAllSpacesScreen({ route }: StaticScreenProps<AvalonAllSpacesParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const target = targetOf(route.params);
  return target === null ? (
    <AvalonWorkFrame title={gt`Spaces`} onClose={() => navigation.goBack()}>
      {NO_LINK}
    </AvalonWorkFrame>
  ) : (
    <AvalonAllSpaces target={target} />
  );
}

function AvalonAllSpaces({ target }: { readonly target: AvalonWorkTarget }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const dock = useAvalonPhoneDock(target);
  const pull = useAvalonListPull(false, dock.refresh);
  const [replaceTarget, setReplaceTarget] = useState<AvalonSpacePlace | null>(null);

  const byId = new Map(dock.places.map((card) => [card.space, card]));
  const pinnedCards = dock.pinnedSpaces.flatMap((id) => {
    const card = byId.get(id);
    return card === undefined ? [] : [card];
  });
  const activeReplace = avalonPhoneDockActiveReplace({
    target: replaceTarget,
    pinnedSpaces: dock.pinnedSpaces,
    spaces: dock.places,
  });

  const openSpace = (card: AvalonSpacePlace) => {
    navigation.goBack();
    navigation.navigate("AvalonEngine", { ...target, space: card.opens });
  };

  /** Its tab on Avalon's home, with every page above it closed; its page where there is no bar. */
  const openPinned = (card: AvalonSpacePlace) => {
    if (!readAvalonIsHome()) return openSpace(card);
    appAtomRegistry.set(avalonHomeTabAtom, { tab: avalonPhoneSpaceTab(card.space) });
    navigation.dispatch(StackActions.popToTop());
  };

  const chief = useEngineAskChief(target);
  const mayStart = useAvalonEngineOwner(target.environmentId) || chief !== null;
  const openNew = () => {
    navigation.goBack();
    navigation.navigate("AvalonEngineNew", { ...target });
  };

  /** Under its name: that it is paused, or the Spaces to be found in it. */
  const describe = (card: AvalonSpacePlace) => {
    if (card.paused) return { description: gt`Paused` };
    const parts = avalonPlaceParts(card, locale, m);
    return parts === null ? {} : { description: parts };
  };

  const togglePin = (card: AvalonSpacePlace) => {
    const outcome = dock.apply({ kind: "toggle", space: card.space });
    if (outcome.kind === "full") setReplaceTarget(card);
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(AVALON_GUIDE_COPY.allSpaces)}
        actions={[
          {
            icon: "xmark",
            accessibilityLabel: gt`Close`,
            onPress: () => navigation.goBack(),
          },
        ]}
      />
      <ScreenContent surface="screen">
        <AvalonScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 18 }}
          {...pull}
        >
          {dock.loading ? (
            <AvalonWorkLoading label={gt`Loading spaces`} />
          ) : dock.state._tag === "failed" ? (
            <AvalonLoadFailed
              title={m(AVALON_SPACE_COPY.loadFailed)}
              cause={dock.state.cause}
              onRetry={dock.refresh}
            />
          ) : dock.places.length === 0 && dock.drafts.length === 0 ? (
            <EmptyState
              variant="plain"
              title={m(AVALON_SCREEN_COPY.noSpacesYetLower)}
              detail={
                mayStart
                  ? gt`A Space keeps track of whatever your team works on.`
                  : gt`An owner can make one for whatever your team works on.`
              }
              {...(mayStart ? { actionLabel: gt`New Space`, onAction: openNew } : {})}
            />
          ) : (
            <>
              <Text textRole="footnote" className="px-1 text-foreground-muted">
                {gt`Pin up to ${{ count: AVALON_PHONE_DOCK_MAX_SPACES }} Spaces to your bottom bar. Everything else stays one tap away here.`}
              </Text>

              {pinnedCards.length > 0 ? (
                <ListSection title={m(AVALON_GUIDE_COPY.pinnedInBar)}>
                  {pinnedCards.map((card, index) => (
                    <View key={card.space} className="flex-row items-center bg-grouped-card">
                      <RowPressable
                        accessibilityRole="button"
                        accessibilityLabel={card.paused ? `${card.name}, ${gt`Paused`}` : card.name}
                        accessibilityHint={gt`Switches to this tab`}
                        onPress={() => openPinned(card)}
                        android_ripple={{ color: rippleStyle.backgroundColor }}
                        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
                        className="min-w-0 flex-1 bg-grouped-card"
                      >
                        <ListRowLayout
                          icon={engineIcon(card.icon)}
                          label={card.name}
                          {...describe(card)}
                        />
                      </RowPressable>
                      <View className="pr-1">
                        {pinnedCards.length > 1 ? (
                          <Menu
                            accessible
                            accessibilityRole="button"
                            accessibilityLabel={gt`Bar options for ${{ space: card.name }}`}
                            title={card.name}
                            actions={[
                              ...(index > 0
                                ? [{ id: "left", title: gt`Move first on bar` }]
                                : [{ id: "right", title: gt`Move second on bar` }]),
                              { id: "unpin", title: gt`Remove from bar` },
                            ]}
                            onPressAction={({ nativeEvent: { event } }) => {
                              if (event === "left") {
                                dock.apply({ kind: "move", space: card.space, delta: -1 });
                              } else if (event === "right") {
                                dock.apply({ kind: "move", space: card.space, delta: 1 });
                              } else if (event === "unpin") {
                                togglePin(card);
                              }
                            }}
                          >
                            <View className="size-[44px] items-center justify-center android:size-[48px]">
                              <SymbolView
                                name="ellipsis"
                                size={18}
                                tintColorClassName="accent-icon-muted"
                                type="monochrome"
                              />
                            </View>
                          </Menu>
                        ) : (
                          <IconButton
                            icon="pin.slash"
                            tintColorClassName="accent-icon-muted"
                            accessibilityLabel={gt`Remove ${{ space: card.name }} from bar`}
                            onPress={() => togglePin(card)}
                          />
                        )}
                      </View>
                    </View>
                  ))}
                </ListSection>
              ) : null}

              {dock.unpinnedSpaces.length > 0 ? (
                <ListSection title={m(AVALON_GUIDE_COPY.moreSpaces)}>
                  {dock.unpinnedSpaces.map((card) => (
                    <View key={card.space} className="flex-row items-center bg-grouped-card">
                      <RowPressable
                        accessibilityRole="button"
                        accessibilityLabel={card.paused ? `${card.name}, ${gt`Paused`}` : card.name}
                        accessibilityHint={gt`Opens this space`}
                        onPress={() => openSpace(card)}
                        android_ripple={{ color: rippleStyle.backgroundColor }}
                        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
                        className="min-w-0 flex-1 bg-grouped-card"
                      >
                        <ListRowLayout
                          icon={engineIcon(card.icon)}
                          label={card.name}
                          {...describe(card)}
                        />
                      </RowPressable>
                      <View className="pr-1">
                        <IconButton
                          icon="pin"
                          tintColorClassName="accent-icon-muted"
                          accessibilityLabel={gt`Pin ${{ space: card.name }} to bar`}
                          onPress={() => togglePin(card)}
                        />
                      </View>
                    </View>
                  ))}
                </ListSection>
              ) : null}

              {dock.drafts.length > 0 ? (
                <ListSection title={gt`Being built`} footer={gt`Only owners see these.`}>
                  {dock.drafts.map((draft) => (
                    <ListRow
                      key={draft.draftId}
                      icon={engineIcon(draft.icon)}
                      label={draft.name}
                      {...(draft.changes
                        ? { description: gt`Changes one people already use` }
                        : {})}
                      onPress={() => {
                        navigation.goBack();
                        navigation.navigate("AvalonEngineDraft", {
                          ...target,
                          draft: draft.draftId,
                        });
                      }}
                    />
                  ))}
                </ListSection>
              ) : null}

              <ListSection>
                <ListActionRow tone="accent" icon="plus" label={gt`New Space`} onPress={openNew} />
              </ListSection>

              {dock.customized ? (
                <ListSection>
                  <ListActionRow
                    tone="accent"
                    icon="arrow.uturn.backward"
                    label={gt`Use default bar`}
                    onPress={() => dock.apply({ kind: "reset" })}
                  />
                </ListSection>
              ) : null}
            </>
          )}
          <EngineArchivedSpaces target={target}>
            {(archived) =>
              archived.length > 0 ? (
                <ListSection
                  title={m(AVALON_NAV_ARCHIVED_LABEL)}
                  footer={gt`Open an archived space to restore it.`}
                >
                  {archived.map((space) => (
                    <ListRow
                      key={space.space}
                      icon={engineIcon(space.icon)}
                      label={space.name}
                      onPress={() => {
                        navigation.goBack();
                        navigation.navigate("AvalonEngine", { ...target, space: space.space });
                      }}
                    />
                  ))}
                </ListSection>
              ) : null
            }
          </EngineArchivedSpaces>
        </AvalonScrollView>
      </ScreenContent>

      {activeReplace === null ? null : (
        <AvalonPlainSheet
          title={gt`Replace a space on your bar`}
          onClose={() => setReplaceTarget(null)}
        >
          <View
            className="gap-4 px-4 pt-5"
            style={{ paddingBottom: Math.max(insets.bottom, 16) + 12 }}
          >
            <View className="gap-1 px-1">
              <Text textRole="headline" className="font-t3-semibold text-foreground">
                {gt`Choose which space to replace`}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`Your bar holds up to ${{ count: AVALON_PHONE_DOCK_MAX_SPACES }} spaces. Pick one to swap for ${{ space: activeReplace.name }}.`}
              </Text>
            </View>
            <ListSection>
              {pinnedCards.map((card) => (
                <ListRow
                  key={card.space}
                  icon={engineIcon(card.icon)}
                  label={card.name}
                  onPress={() => {
                    dock.apply({
                      kind: "replace",
                      replace: card.space,
                      add: activeReplace.space,
                    });
                    setReplaceTarget(null);
                  }}
                />
              ))}
            </ListSection>
          </View>
        </AvalonPlainSheet>
      )}
    </View>
  );
}
