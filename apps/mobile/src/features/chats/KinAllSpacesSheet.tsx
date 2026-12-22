import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { KIN_GUIDE_COPY } from "@t3tools/client-runtime/kin/kinGuides";
import { KIN_NAV_ARCHIVED_LABEL } from "@t3tools/client-runtime/kin/kinNavCopy";
import type { EnvironmentId, KinOrgId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { appAtomRegistry } from "../../state/atom-registry";
import { KinGuideLink } from "./components/KinGuideLink";
import { KinScrollView } from "./components/KinScrollView";
import { kinAllSpacesModel, kinBarChoiceSymbol, kinSpaceIdOfTab } from "./kinBar";
import { kinHomeTabAtom } from "./state/kinHomeTab";
import { EngineArchivedSpaces } from "./engine/govern/EngineArchived";
import { kinEngineShownAtom } from "./engine/useKinEngine";
import { useKinBar } from "./state/useKinBar";
import type { KinWorkTarget } from "./state/useKinWork";

export type KinAllSpacesParams = {
  readonly environmentId: EnvironmentId;
  readonly orgId: KinOrgId;
};

/** Sheet listing every Space this viewer can open, pinned or unpinned, with Customize bar inside. */
export function KinAllSpacesScreen({ route }: StaticScreenProps<KinAllSpacesParams>) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const target: KinWorkTarget = {
    environmentId: route.params.environmentId,
    orgId: route.params.orgId,
  };
  const bar = useKinBar(target);
  const { drafts, spaces: built } = useAtomValue(kinEngineShownAtom(target));
  const pinnedSet = new Set<string>(bar.tabs);

  const pinnedChoices = bar.choices.filter((choice) => pinnedSet.has(choice.id));
  const moreChoices = bar.choices.filter((choice) => !pinnedSet.has(choice.id));
  const archived = kinAllSpacesModel(bar).archived;

  const openChoice = (choice: (typeof bar.choices)[number]) => {
    if (pinnedSet.has(choice.id)) {
      appAtomRegistry.set(kinHomeTabAtom, { tab: choice.id });
      navigation.goBack();
      return;
    }
    const spaceId = kinSpaceIdOfTab(choice.id);
    if (spaceId !== null) {
      navigation.goBack();
      navigation.navigate("KinSpace", {
        environmentId: target.environmentId,
        orgId: target.orgId,
        space: spaceId,
      });
      return;
    }
    if (choice.id === "deals") {
      navigation.goBack();
      navigation.navigate("KinSpace", {
        environmentId: target.environmentId,
        orgId: target.orgId,
        space: "prospects",
      });
    }
  };

  return (
    <View collapsable={false} className="flex-1 bg-screen">
      <AppBar
        title={m(KIN_GUIDE_COPY.allSpaces)}
        actions={[
          {
            icon: "xmark",
            accessibilityLabel: gt`Close`,
            onPress: () => navigation.goBack(),
          },
        ]}
      />
      <ScreenContent surface="screen">
        <KinScrollView
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 18 }}
        >
          <View className="gap-1 px-1">
            <Text textRole="footnote" className="text-foreground-muted">
              {m(KIN_GUIDE_COPY.allSpacesHint)}
            </Text>
            <KinGuideLink
              context="spaces"
              environmentId={target.environmentId}
              orgId={target.orgId}
            />
          </View>

          {pinnedChoices.length > 0 ? (
            <ListSection title={m(KIN_GUIDE_COPY.pinnedInBar)}>
              {pinnedChoices.map((choice) => {
                const space = bar.spaces.find((s) => s.id === kinSpaceIdOfTab(choice.id));
                return (
                  <ListRow
                    key={choice.id}
                    icon={kinBarChoiceSymbol(choice.id, space?.icon)}
                    label={choice.title}
                    onPress={() => openChoice(choice)}
                  />
                );
              })}
            </ListSection>
          ) : null}

          <ListSection title={m(KIN_GUIDE_COPY.moreSpaces)}>
            {moreChoices.length + built.length === 0 ? (
              <View className="px-4 py-3">
                <Text textRole="footnote" className="text-foreground-muted">
                  {m(KIN_GUIDE_COPY.noMoreSpaces)}
                </Text>
              </View>
            ) : (
              moreChoices.map((choice) => {
                const space = bar.spaces.find((s) => s.id === kinSpaceIdOfTab(choice.id));
                return (
                  <ListRow
                    key={choice.id}
                    icon={kinBarChoiceSymbol(choice.id, space?.icon)}
                    label={choice.title}
                    onPress={() => openChoice(choice)}
                  />
                );
              })
            )}
            {built.map((space) => (
              <ListRow
                key={`built:${space.space}`}
                icon="square.grid.2x2"
                label={space.name}
                onPress={() => {
                  navigation.goBack();
                  navigation.navigate("KinEngine", { ...target, space: space.space });
                }}
              />
            ))}
          </ListSection>

          {drafts.length > 0 ? (
            <ListSection title={gt`Being built`} footer={gt`Only owners see these.`}>
              {drafts.map((draft) => (
                <ListRow
                  key={draft.draftId}
                  icon="pencil"
                  label={draft.name}
                  {...(draft.changes ? { description: gt`Changes one people already use` } : {})}
                  onPress={() => {
                    navigation.goBack();
                    navigation.navigate("KinEngine", {
                      ...target,
                      space: draft.draftId,
                      draft: draft.draftId,
                    });
                  }}
                />
              ))}
            </ListSection>
          ) : null}

          <EngineArchivedSpaces target={target}>
            {(archivedEngine) =>
              archived.length + archivedEngine.length > 0 ? (
                <ListSection
                  title={m(KIN_NAV_ARCHIVED_LABEL)}
                  footer={gt`Open an archived space to restore it.`}
                >
                  {archived.map((space) => (
                    <ListRow
                      key={space.id}
                      icon={space.symbol}
                      label={space.name}
                      onPress={() => {
                        navigation.goBack();
                        navigation.navigate("KinSpace", { ...target, space: space.id });
                      }}
                    />
                  ))}
                  {archivedEngine.map((space) => (
                    <ListRow
                      key={`engine:${space.space}`}
                      icon="square.grid.2x2"
                      label={space.name}
                      onPress={() => {
                        navigation.goBack();
                        navigation.navigate("KinEngine", { ...target, space: space.space });
                      }}
                    />
                  ))}
                </ListSection>
              ) : null
            }
          </EngineArchivedSpaces>

          <ListSection>
            <ListActionRow
              tone="accent"
              icon="slider.horizontal.3"
              label={m(KIN_GUIDE_COPY.customizeBar)}
              onPress={() => {
                navigation.goBack();
                navigation.navigate("KinBarPlaces", target);
              }}
            />
          </ListSection>
        </KinScrollView>
      </ScreenContent>
    </View>
  );
}
