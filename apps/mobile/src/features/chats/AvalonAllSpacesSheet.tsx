import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { AVALON_GUIDE_COPY } from "@t3tools/client-runtime/avalon/avalonGuides";
import { AVALON_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/avalon/avalonNavCopy";
import type { EnvironmentId, AvalonOrgId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../state/atom-registry";
import { AvalonGuideLink } from "./components/AvalonGuideLink";
import { AvalonScrollView } from "./components/AvalonScrollView";
import { avalonAllSpacesModel, avalonBarChoiceSymbol, avalonSpaceIdOfTab } from "./avalonBar";
import { avalonHomeTabAtom } from "./state/avalonHomeTab";
import { useAvalonBar } from "./state/useAvalonBar";
import type { AvalonWorkTarget } from "./state/useAvalonWork";

export type AvalonAllSpacesParams = {
  readonly environmentId: EnvironmentId;
  readonly orgId: AvalonOrgId;
};

/** Sheet listing every Space this viewer can open, pinned or unpinned, with Customize bar inside. */
export function AvalonAllSpacesScreen({ route }: StaticScreenProps<AvalonAllSpacesParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const target: AvalonWorkTarget = {
    environmentId: route.params.environmentId,
    orgId: route.params.orgId,
  };
  const bar = useAvalonBar(target);
  const pinnedSet = new Set<string>(bar.tabs);

  const pinnedChoices = bar.choices.filter((choice) => pinnedSet.has(choice.id));
  const moreChoices = bar.choices.filter((choice) => !pinnedSet.has(choice.id));
  const archived = avalonAllSpacesModel(bar).archived;

  const openChoice = (choice: (typeof bar.choices)[number]) => {
    if (pinnedSet.has(choice.id)) {
      appAtomRegistry.set(avalonHomeTabAtom, { tab: choice.id });
      navigation.goBack();
      return;
    }
    const spaceId = avalonSpaceIdOfTab(choice.id);
    if (spaceId !== null) {
      navigation.goBack();
      navigation.navigate("AvalonSpace", {
        environmentId: target.environmentId,
        orgId: target.orgId,
        space: spaceId,
      });
      return;
    }
    if (choice.id === "deals") {
      navigation.goBack();
      navigation.navigate("AvalonSpace", {
        environmentId: target.environmentId,
        orgId: target.orgId,
        space: "prospects",
      });
    }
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
        >
          <View className="gap-1 px-1">
            <Text textRole="footnote" className="text-foreground-muted">
              {m(AVALON_GUIDE_COPY.allSpacesHint)}
            </Text>
            <AvalonGuideLink
              context="spaces"
              environmentId={target.environmentId}
              orgId={target.orgId}
            />
          </View>

          {pinnedChoices.length > 0 ? (
            <ListSection title={m(AVALON_GUIDE_COPY.pinnedInBar)}>
              {pinnedChoices.map((choice) => {
                const space = bar.spaces.find((s) => s.id === avalonSpaceIdOfTab(choice.id));
                return (
                  <ListRow
                    key={choice.id}
                    icon={avalonBarChoiceSymbol(choice.id, space?.icon)}
                    label={choice.title}
                    onPress={() => openChoice(choice)}
                  />
                );
              })}
            </ListSection>
          ) : null}

          <ListSection title={m(AVALON_GUIDE_COPY.moreSpaces)}>
            {moreChoices.length === 0 ? (
              <View className="px-4 py-3">
                <Text textRole="footnote" className="text-foreground-muted">
                  {m(AVALON_GUIDE_COPY.noMoreSpaces)}
                </Text>
              </View>
            ) : (
              moreChoices.map((choice) => {
                const space = bar.spaces.find((s) => s.id === avalonSpaceIdOfTab(choice.id));
                return (
                  <ListRow
                    key={choice.id}
                    icon={avalonBarChoiceSymbol(choice.id, space?.icon)}
                    label={choice.title}
                    onPress={() => openChoice(choice)}
                  />
                );
              })
            )}
          </ListSection>

          {archived.length > 0 ? (
            <ListSection
              title={m(AVALON_NAV_ARCHIVED_LABEL)}
              footer={gt`Open an archived space to restore it.`}
            >
              {archived.map((space) => (
                <ListRow
                  key={space.id}
                  icon={space.symbol}
                  label={space.name}
                  onPress={() => {
                    navigation.goBack();
                    navigation.navigate("AvalonSpace", { ...target, space: space.id });
                  }}
                />
              ))}
            </ListSection>
          ) : null}

          <ListSection>
            <ListActionRow
              tone="accent"
              icon="slider.horizontal.3"
              label={m(AVALON_GUIDE_COPY.customizeBar)}
              onPress={() => {
                navigation.goBack();
                navigation.navigate("AvalonBarPlaces", target);
              }}
            />
          </ListSection>
        </AvalonScrollView>
      </ScreenContent>
    </View>
  );
}
