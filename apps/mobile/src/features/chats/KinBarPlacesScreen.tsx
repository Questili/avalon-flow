import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { SettingsRow } from "../settings/components/SettingsRow";
import { SettingsSection } from "../settings/components/SettingsSection";
import { KinWorkFrame } from "./components/KinWorkPieces";
import { NO_LINK, targetOf } from "./KinWorkFormScreens";
import { KIN_PLACE_SYMBOL } from "./KinWorkScreen";
import type { KinWorkTarget } from "./state/useKinWork";
import { useKinSpaces } from "./state/useKinSpaces";
import { useKinBar } from "./state/useKinBar";
import { kinHomeTabBody } from "./kinHomeTabs";

type Params = { environmentId: string; orgId: string };

export function KinBarPlacesScreen({ route }: StaticScreenProps<Params>) {
  const navigation = useNavigation();
  const gt = useGT();
  const target = targetOf(route.params);
  return (
    <KinWorkFrame title={gt`All spaces`} onBack={() => navigation.goBack()}>
      {target === null ? NO_LINK : <Places {...target} />}
    </KinWorkFrame>
  );
}

function Places(target: KinWorkTarget) {
  const navigation = useNavigation();
  const gt = useGT();
  const { choices, tabs } = useKinBar(target);
  const archived = useKinSpaces(target).filter((space) => space.archived);
  const more = choices.filter(
    (choice) => choice.layout || choice.id.startsWith("space:") || !tabs.includes(choice.id),
  );
  return (
    <>
      <SettingsSection>
        <SettingsRow
          label={gt`Bottom bar`}
          icon="slider.horizontal.3"
          onPress={() => navigation.navigate("KinBar", target)}
        />
      </SettingsSection>
      {archived.length > 0 && (
        <SettingsSection title={gt`Archived`}>
          {archived.map((space) => (
            <SettingsRow
              key={space.id}
              icon="square.grid.2x2"
              label={space.name}
              onPress={() =>
                navigation.dispatch(
                  StackActions.push("KinSpace", { ...target, space: space.id, settings: true }),
                )
              }
            />
          ))}
        </SettingsSection>
      )}
      {more.length > 0 ? (
        <SettingsSection>
          {more.map(({ id, title, layout }) => {
            const body = kinHomeTabBody({
              tab: id,
              customized: layout === "customized",
              accessEnded: false,
              work: true,
            });
            if (body._tag === "list")
              return (
                <SettingsRow
                  key={id}
                  icon="list.bullet"
                  label={title}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.push("KinList", { ...target, list: body.list }),
                    )
                  }
                />
              );
            if (body._tag === "space")
              return (
                <SettingsRow
                  key={id}
                  icon="square.grid.2x2"
                  label={title}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.push("KinSpace", {
                        ...target,
                        space: body.space,
                        settings: true,
                      }),
                    )
                  }
                />
              );
            if (body._tag !== "place") return null;
            return (
              <SettingsRow
                key={id}
                icon={KIN_PLACE_SYMBOL[body.place]}
                label={title}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.push("KinWork", {
                      ...target,
                      show: body.place,
                      ...(body.searchDeals ? { view: "deals" } : {}),
                    }),
                  )
                }
              />
            );
          })}
        </SettingsSection>
      ) : null}
    </>
  );
}
