import { useMessages } from "gt-react";
import { useAtomValue } from "@effect/atom-react";
import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_COUNTRY_ASK,
  avalonCountryCardRegion,
  avalonCountryCodeOf,
  avalonCountryOffer,
  avalonDeviceRegion,
  type AvalonCountryCardView,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { avalonCountryReceipt } from "@t3tools/client-runtime/avalon/avalonCardPresentation";
import { AVALON_DEVICE_COPY } from "@t3tools/client-runtime/avalon/avalonDevice";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, AvalonAnswerCountryCardInput } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useId, useState } from "react";

import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { useAtomCommand } from "../state/use-atom-command";
import { AvalonCountryCombobox } from "./AvalonCountryCombobox";
import { CardFrame } from "./AvalonCards";
import { AvalonReceiptLine } from "./AvalonReceiptLine";
import { avalonClient } from "./avalonClient";

/** Asks an owner which country the company is in; the first answer closes every copy. */
export function AvalonCountryCard(props: {
  readonly country: AvalonCountryCardView;
  readonly environmentId: EnvironmentId;
}) {
  const m = useMessages();
  const { country, environmentId } = props;
  const canAct = useAtomValue(avalonClient.answerCountryCard.permissionAtom(environmentId));
  const answer = useAtomCommand(avalonClient.answerCountryCard, { reportFailure: false });
  const id = useId();
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState<AvalonAnswerCountryCardInput["answer"]["_tag"] | null>(
    null,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const code = avalonCountryCodeOf(typed);
  const offer = avalonCountryOffer(
    typed,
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
    <CardFrame label={country.accessibilityLabel}>
      <p className="font-medium text-foreground">{country.question}</p>
      {country.closed === null ? null : (
        <p className="text-xs font-medium text-muted-foreground">{country.closed}</p>
      )}
      {!country.open ? null : !canAct ? (
        <p className="text-xs text-muted-foreground">
          {AVALON_DEVICE_COPY.cantAct("browser", "answer")}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={id}>{AVALON_COUNTRY_ASK.country}</Label>
            <AvalonCountryCombobox
              id={id}
              value={typed}
              placeholder={AVALON_COUNTRY_ASK.choose}
              disabled={pending !== null}
              invalid={false}
              onChange={setTyped}
            />
            {offer === null ? null : (
              <div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={pending !== null}
                  onClick={() => save(avalonCountryCodeOf(offer.country))}
                >
                  {offer.label}
                </Button>
              </div>
            )}
          </div>
          {problem === null ? null : (
            <p role="alert" className="text-xs font-medium text-destructive-foreground">
              {problem}
            </p>
          )}
          <div className="flex flex-wrap gap-1.5 pt-1">
            <Button
              size="sm"
              aria-busy={pending === "country"}
              disabled={code === null || pending !== null}
              onClick={() => save(code)}
            >
              {AVALON_COUNTRY_ASK.save}
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-busy={pending === "not_now"}
              disabled={pending !== null}
              onClick={() => void send({ _tag: "not_now" })}
            >
              {AVALON_COUNTRY_ASK.notNow}
            </Button>
          </div>
        </>
      )}
    </CardFrame>
  );
}
