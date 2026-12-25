import { useMessages } from "gt-react-native";
import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_COUNTRY_ASK,
  avalonCountryCardRegion,
  avalonCountryCodeOf,
  avalonCountryName,
  avalonCountryOffer,
  avalonDeviceRegion,
  type AvalonCountryCardView,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonCountryReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonAnswerCountryCardInput } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { memo, useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { Sheet } from "../../../components/ui/Sheet";
import { useAtomCommand } from "../../../state/use-atom-command";
import { AvalonCountryPicker } from "../components/AvalonCountryPicker";
import { AvalonReceiptLine } from "../components/AvalonReceiptLine";
import { avalonClient } from "../state/avalonClient";
import { useUnadjustedBottomInset } from "../../../components/ui/useBarInset";
import { useAvalonSheetTyping } from "../components/AvalonSheetTyping";

/** Asks an owner which country the company is in; the first answer closes every copy. */
export const AvalonCountryCard = memo(function AvalonCountryCard(props: {
  readonly country: AvalonCountryCardView;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const bottomInset = useUnadjustedBottomInset();
  const { country, environmentId } = props;
  const canAct = useAtomValue(avalonClient.answerCountryCard.permissionAtom(environmentId));
  const answer = useAtomCommand(avalonClient.answerCountryCard, { reportFailure: false });
  const [code, setCode] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const typing = useAvalonSheetTyping(picking);
  const [pending, setPending] = useState<AvalonAnswerCountryCardInput["answer"]["_tag"] | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const offer = avalonCountryOffer(
    code ?? "",
    avalonCountryCardRegion(country.fits, avalonDeviceRegion()),
  );

  const send = async (reply: AvalonAnswerCountryCardInput["answer"]) => {
    if (pending !== null) return;
    setPending(reply._tag);
    setProblem(null);
    const result = await answer({
      environmentId,
      input: { orgId: country.orgId, widgetId: country.widgetId, answer: reply },
    });
    setPending(null);
    if (AsyncResult.isFailure(result))
      setProblem(
        avalonFailureText(
          squashAtomCommandFailure(result),
          AVALON_COUNTRY_ASK.failed,
          undefined,
          m,
        ),
      );
  };

  const save = (chosen: string | null) => {
    if (chosen !== null) void send({ _tag: "country", country: chosen });
  };

  const receipt = avalonCountryReceipt(country, m);
  if (receipt !== null)
    return <AvalonReceiptLine {...receipt} accessibilityLabel={country.accessibilityLabel} />;
  return (
    <View className="gap-2 rounded-[20px] border border-border bg-card-alt p-4">
      <View accessible accessibilityLabel={country.accessibilityLabel} className="gap-1.5">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {country.question}
        </Text>
        {country.closed === null ? null : (
          <Text textRole="footnote" className="text-foreground-secondary">
            {country.closed}
          </Text>
        )}
      </View>
      {!country.open ? null : !canAct ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {AVALON_DEVICE_COPY.cantAct("phone", "answer")}
        </Text>
      ) : (
        <>
          <View className="overflow-hidden rounded-xl">
            <ListRow
              icon="globe"
              label={code === null ? AVALON_COUNTRY_ASK.choose : AVALON_COUNTRY_ASK.country}
              {...(code === null ? {} : { detail: avalonCountryName(code) })}
              disabled={pending !== null}
              onPress={() => setPicking(true)}
            />
          </View>
          {offer === null ? null : (
            <View className="flex-row">
              <Button
                label={offer.label}
                tone="outline"
                size="compact"
                disabled={pending !== null}
                onPress={() => save(avalonCountryCodeOf(offer.country))}
              />
            </View>
          )}
          {problem === null ? null : (
            <Text
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              textRole="footnote"
              className="font-t3-medium text-danger-foreground"
            >
              {problem}
            </Text>
          )}
          <View className="flex-row flex-wrap gap-2 pt-1">
            <Button
              label={AVALON_COUNTRY_ASK.save}
              size="compact"
              loading={pending === "country"}
              disabled={code === null || pending === "not_now"}
              onPress={() => save(code)}
            />
            <Button
              label={AVALON_COUNTRY_ASK.notNow}
              tone="outline"
              size="compact"
              loading={pending === "not_now"}
              disabled={pending === "country"}
              onPress={() => void send({ _tag: "not_now" })}
            />
          </View>
        </>
      )}
      {picking ? (
        <Sheet title={AVALON_COUNTRY_ASK.country} onClose={() => setPicking(false)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            {...typing}
            contentContainerClassName="px-4 pt-2"
            contentContainerStyle={{ paddingBottom: 40 + bottomInset }}
          >
            <ListSection>
              <AvalonCountryPicker
                label={AVALON_COUNTRY_ASK.country}
                value={code}
                disabled={false}
                startOpen
                onPick={(picked) => {
                  setCode(picked);
                  setPicking(false);
                }}
              />
            </ListSection>
          </ScrollView>
        </Sheet>
      ) : null}
    </View>
  );
});
