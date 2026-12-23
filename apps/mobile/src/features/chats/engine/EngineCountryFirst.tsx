import {
  KIN_COUNTRY_FIRST,
  kinCountryCodeOf,
  kinCountryOffer,
  kinDeviceRegion,
} from "@t3tools/client-runtime/kin/kinCompanyProfile";
import type { KinCountryFirst } from "@t3tools/client-runtime/kin/react/kinCompanyHooks";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { KinCountryPicker } from "../components/KinCountryPicker";

/** The company's country, asked under the first amount: until then there is no currency for it. */
export function EngineCountryFirst(props: { readonly country: KinCountryFirst }) {
  const m = useMessages();
  const { choose, busy, problem } = props.country;
  if (choose === null)
    return (
      <Text
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="px-4 pb-3 text-warning-foreground"
      >
        {m(KIN_COUNTRY_FIRST.others)}
      </Text>
    );
  const offer = kinCountryOffer("", kinDeviceRegion());
  const offered = offer === null ? null : kinCountryCodeOf(offer.country);
  return (
    <>
      <KinCountryPicker
        label={m(KIN_COUNTRY_FIRST.question)}
        value={null}
        disabled={busy}
        onPick={(code) => void choose(code)}
      />
      {offer === null || offered === null ? null : (
        <View className="flex-row px-4 pb-3">
          <Button
            label={offer.label}
            tone="outline"
            size="compact"
            loading={busy}
            disabled={busy}
            onPress={() => void choose(offered)}
          />
        </View>
      )}
      {problem === null ? null : (
        <Text
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          textRole="footnote"
          className="px-4 pb-3 font-t3-medium text-danger-foreground"
        >
          {problem}
        </Text>
      )}
    </>
  );
}
