import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import type { AvalonSpacePlace } from "@t3tools/client-runtime/avalon/engine/places";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { IconButton } from "../../components/ui/IconButton";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListSection } from "../../components/ui/ListSection";
import { Notice } from "../../components/ui/Notice";
import { RowPressable } from "../../components/ui/RowPressable";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonDragRows } from "./components/AvalonDragRows";
import { avalonDockNativeTab, avalonDockNativeTitles } from "./components/avalonDockTitles";
import { AvalonPlainSheet } from "./components/AvalonPlainSheet";
import { AvalonScrollView } from "./components/AvalonScrollView";
import {
  AvalonSpaceDrafts,
  AvalonSpacesArchived,
  AvalonSpacesStatus,
  useAvalonPlaceDescription,
  useAvalonSpacesPull,
} from "./components/AvalonSpaceSections";
import { AvalonWorkFrame } from "./components/AvalonWorkPieces";
import { NO_LINK, targetOf } from "./components/AvalonFormShell";
import { avalonPhoneDockSymbol } from "./avalonBar";
import {
  avalonPhoneDockActiveReplace,
  avalonPhoneSpaceId,
  avalonPhoneSpaceTab,
  isAvalonPhonePin,
  type AvalonPhoneDockTab,
  type AvalonPhonePin,
} from "./avalonPhoneDock";
import { avalonAllSpacesTabAction } from "./avalonAllSpacesAction";
import { readAvalonHomeScope, readAvalonIsHome } from "./state/avalonHome";
import { setAvalonHomeTab } from "./state/avalonHomeTab";
import { engineIcon } from "./engine/engineIcon";
import { useEngineMayStart } from "./engine/useEngineBuild";
import { useAvalonPhoneDock } from "./state/useAvalonPhoneDock";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonAllSpacesParams = {
  readonly environmentId: string;
  readonly orgId: string;
};

/**
 * Native sheet listing every Space this viewer can open, the phone's bar to put in
 * order, and drafts for owners.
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

/** What the bar can hold besides single Spaces. */
const OWN_PLACES = ["chats", "files", "spaces"] as const;

function AvalonAllSpaces({ target }: { readonly target: AvalonWorkTarget }) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const rippleStyle = useResolveClassNames("bg-subtle-strong");
  const dock = useAvalonPhoneDock(target);
  const { archived, pull } = useAvalonSpacesPull(dock);
  const any = dock.places.length + dock.drafts.length > 0;
  const [replaceTarget, setReplaceTarget] = useState<AvalonPhonePin | null>(null);

  const byId = new Map(dock.places.map((card) => [card.space, card]));
  const cardOf = (tab: AvalonPhoneDockTab) => byId.get(avalonPhoneSpaceId(tab) ?? "");
  const activeReplace = avalonPhoneDockActiveReplace({
    target: replaceTarget,
    tabs: dock.tabs,
    spaces: dock.places,
  });

  const openSpace = (card: AvalonSpacePlace) => {
    navigation.goBack();
    navigation.navigate("AvalonEngine", { ...target, space: card.opens });
  };

  const mayStart = useEngineMayStart(target);
  const openNew = () => {
    navigation.goBack();
    navigation.navigate("AvalonEngineNew", { ...target });
  };

  const leaveTo = (go: () => void) => {
    navigation.goBack();
    go();
  };

  const barTitles = avalonDockNativeTitles(dock.titles, m);
  const titleOf = (tab: AvalonPhoneDockTab) =>
    barTitles[avalonDockNativeTab(tab)] ?? cardOf(tab)?.name ?? tab;
  /** A tab on Avalon's home when this sheet matches Home's company; otherwise a targeted page for B. */
  const openTab = (tab: AvalonPhoneDockTab, card: AvalonSpacePlace | undefined) => {
    const action = avalonAllSpacesTabAction({
      target,
      tab,
      card,
      avalonIsHome: readAvalonIsHome(),
      homeScope: readAvalonHomeScope(),
    });
    switch (action.kind) {
      case "homeTab":
        setAvalonHomeTab(appAtomRegistry, action.scope, action.tab);
        navigation.dispatch(StackActions.popToTop());
        return;
      case "engine":
        leaveTo(() =>
          navigation.navigate("AvalonEngine", { ...action.target, space: action.space }),
        );
        return;
      case "files":
        leaveTo(() => navigation.navigate("AvalonFiles", { ...action.target }));
        return;
      case "chats":
        leaveTo(() => navigation.navigate("AvalonCompanyChats", { ...action.target }));
        return;
      case "stay":
        return;
    }
  };

  const describe = useAvalonPlaceDescription();

  const togglePin = (tab: AvalonPhoneDockTab) => {
    if (dock.apply({ kind: "toggle", tab }).kind === "full" && isAvalonPhonePin(tab))
      setReplaceTarget(tab);
  };

  const offBar = OWN_PLACES.filter((tab) => !dock.tabs.includes(tab));
  const openOffBar = (tab: (typeof OWN_PLACES)[number]) => {
    if (tab === "spaces") togglePin(tab);
    else if (tab === "chats") leaveTo(() => navigation.navigate("AvalonCompanyChats", target));
    else leaveTo(() => navigation.navigate("AvalonFiles", target));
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
          <AvalonSpacesStatus target={target} dock={dock} onNew={mayStart ? openNew : null} />
          {dock.unsaved ? (
            <Notice tone="danger" message={gt`Couldn't save your bottom bar. Change it again.`} />
          ) : null}
          {dock.editable ? (
            <>
              <ListSection
                title={m(AVALON_GUIDE_COPY.bottomBar)}
                footer={m(AVALON_GUIDE_COPY.bottomBarOpens)}
              >
                <AvalonDragRows
                  items={dock.tabs}
                  keyOf={(tab) => tab}
                  titleOf={titleOf}
                  disabled={false}
                  onMove={(from, to) => dock.apply({ kind: "move", from, to })}
                  renderRow={(tab, _index, handle) => {
                    const card = cardOf(tab);
                    const action = avalonAllSpacesTabAction({
                      target,
                      tab,
                      card,
                      avalonIsHome: readAvalonIsHome(),
                      homeScope: readAvalonHomeScope(),
                    });
                    const rowBody = (
                      <ListRowLayout
                        icon={avalonPhoneDockSymbol(tab, dock.icons)}
                        label={titleOf(tab)}
                        {...(card === undefined ? {} : describe(card))}
                      />
                    );
                    return (
                      <>
                        {action.kind === "stay" ? (
                          <View className="min-w-0 flex-1 bg-grouped-card">{rowBody}</View>
                        ) : (
                          <RowPressable
                            accessibilityRole="button"
                            accessibilityLabel={titleOf(tab)}
                            {...(action.kind === "homeTab"
                              ? { accessibilityHint: gt`Switches to this tab` }
                              : card !== undefined
                                ? { accessibilityHint: gt`Opens this space` }
                                : {})}
                            onPress={() => openTab(tab, card)}
                            android_ripple={{ color: rippleStyle.backgroundColor }}
                            unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
                            className="min-w-0 flex-1 bg-grouped-card"
                          >
                            {rowBody}
                          </RowPressable>
                        )}
                        {dock.tabs.length === 1 ? null : (
                          <IconButton
                            icon="pin.slash"
                            tintColorClassName="accent-icon-muted"
                            accessibilityLabel={gt`Remove ${{ space: titleOf(tab) }} from bar`}
                            onPress={() => togglePin(tab)}
                          />
                        )}
                        {handle}
                      </>
                    );
                  }}
                />
              </ListSection>

              {offBar.length === 0 ? null : (
                <ListSection>
                  {offBar.map((tab) => (
                    <View key={tab} className="flex-row items-center bg-grouped-card">
                      <RowPressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          tab === "spaces"
                            ? gt`Pin ${{ space: titleOf(tab) }} to bar`
                            : titleOf(tab)
                        }
                        onPress={() => openOffBar(tab)}
                        android_ripple={{ color: rippleStyle.backgroundColor }}
                        unstable_pressDelay={Platform.OS === "android" ? 50 : undefined}
                        className="min-w-0 flex-1 bg-grouped-card"
                      >
                        <ListRowLayout
                          icon={avalonPhoneDockSymbol(tab)}
                          label={titleOf(tab)}
                          {...(tab === "spaces" ? { description: gt`All of them in one tab` } : {})}
                        />
                      </RowPressable>
                      <View className="pr-1">
                        <IconButton
                          icon="pin"
                          tintColorClassName="accent-icon-muted"
                          accessibilityLabel={gt`Pin ${{ space: titleOf(tab) }} to bar`}
                          onPress={() => togglePin(tab)}
                        />
                      </View>
                    </View>
                  ))}
                </ListSection>
              )}
            </>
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
                      onPress={() => togglePin(avalonPhoneSpaceTab(card.space))}
                    />
                  </View>
                </View>
              ))}
            </ListSection>
          ) : null}

          <AvalonSpaceDrafts
            dock={dock}
            onOpen={(draft) =>
              leaveTo(() => navigation.navigate("AvalonEngineDraft", { ...target, draft }))
            }
          />

          {mayStart && any ? (
            <ListSection>
              <ListActionRow tone="accent" icon="plus" label={gt`New Space`} onPress={openNew} />
            </ListSection>
          ) : null}

          {dock.editable && dock.customized ? (
            <ListSection>
              <ListActionRow
                tone="accent"
                icon="arrow.uturn.backward"
                label={gt`Use default bar`}
                onPress={() => dock.apply({ kind: "reset" })}
              />
            </ListSection>
          ) : null}
          <AvalonSpacesArchived
            ref={archived}
            target={target}
            saysFailed={dock.state._tag === "ready"}
            onOpen={(space) =>
              leaveTo(() => navigation.navigate("AvalonEngine", { ...target, space }))
            }
          />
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
            <Text textRole="headline" className="px-1 font-t3-semibold text-foreground">
              {gt`Choose which space to replace`}
            </Text>
            <ListSection>
              {dock.tabs.filter(isAvalonPhonePin).map((pin) => (
                <ListRow
                  key={pin}
                  icon={avalonPhoneDockSymbol(pin, dock.icons)}
                  label={titleOf(pin)}
                  onPress={() => {
                    dock.apply({ kind: "replace", replace: pin, add: activeReplace });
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
