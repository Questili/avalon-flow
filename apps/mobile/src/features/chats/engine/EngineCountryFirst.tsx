import {
  AVALON_COUNTRY_FIRST,
  avalonCountryCodeOf,
  avalonCountryOffer,
  avalonDeviceRegion,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import type { AvalonCountryFirst } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";
import { useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { AvalonCountryPicker } from "../components/AvalonCountryPicker";

/** The company's country, asked under the first amount: until then there is no currency for it. */
export function EngineCountryFirst(props: { readonly country: AvalonCountryFirst }) {
  const m = useMessages();
  const { choose, busy, problem } = props.country;
  if (choose === null)
    return (
      <Text
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className="px-4 pb-3 text-warning-foreground"
      >
        {m(AVALON_COUNTRY_FIRST.others)}
      </Text>
    );
  const offer = avalonCountryOffer("", avalonDeviceRegion());
  const offered = offer === null ? null : avalonCountryCodeOf(offer.country);
  return (
    <>
      <AvalonCountryPicker
        label={m(AVALON_COUNTRY_FIRST.question)}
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
