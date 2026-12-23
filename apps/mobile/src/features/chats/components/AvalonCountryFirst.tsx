import { useNavigation } from "@react-navigation/native";
import { AVALON_MONEY } from "@t3tools/client-runtime/avalon/avalonMoney";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { useAvalonIsOwnerLevel } from "../state/avalonChatOnly";
import { useAvalonCountryNeeded } from "../state/useAvalonMoney";
import type { AvalonWorkTarget } from "../state/useAvalonWork";

/** Opens Company details; Back returns here with the form as it was. */
export function AvalonChooseCountry(props: {
  readonly target: AvalonWorkTarget;
  readonly inForm?: boolean;
}) {
  const navigation = useNavigation();
  return (
    <Button
      tone={props.inForm === true ? "outline" : "primary"}
      {...(props.inForm === true ? { size: "compact" as const } : {})}
      label={AVALON_MONEY.chooseCountry}
      onPress={() =>
        navigation.navigate("AvalonCompany", {
          environmentId: String(props.target.environmentId),
          orgId: String(props.target.orgId),
        })
      }
    />
  );
}

/** An amount's field in a form, or Money's step in its place while the country isn't chosen. */
export function AvalonCountryFirstField(props: {
  readonly target: AvalonWorkTarget;
  readonly label: string;
  /** False while the field takes no amount, such as a count goal's target. */
  readonly money?: boolean;
  readonly children: React.ReactNode;
}) {
  const needed = useAvalonCountryNeeded(props.target);
  const ownerLevel = useAvalonIsOwnerLevel(props.target.environmentId);
  if (!needed || props.money === false) return props.children;
  return (
    <View className="items-start gap-2 px-4 py-3">
      <Text className="text-sm text-foreground-muted">{props.label}</Text>
      <Text className="text-sm text-foreground">
        {ownerLevel ? AVALON_MONEY.countryFirst.detail : AVALON_MONEY.countryFirstMember.detail}
      </Text>
      {ownerLevel ? <AvalonChooseCountry target={props.target} inForm /> : null}
    </View>
  );
}
