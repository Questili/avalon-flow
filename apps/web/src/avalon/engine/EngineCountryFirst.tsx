import {
  AVALON_COUNTRY_ASK,
  AVALON_COUNTRY_FIRST,
  avalonCountryCodeOf,
  avalonCountryOffer,
  avalonDeviceRegion,
} from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import type { AvalonCountryFirst } from "@t3tools/client-runtime/avalon/react/avalonCompanyHooks";
import { useMessages } from "gt-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { AvalonCountryCombobox } from "../AvalonCountryCombobox";

/** The company's country, asked under the first amount: until then there is no currency for it. */
export function EngineCountryFirst(props: { readonly country: AvalonCountryFirst }) {
  const m = useMessages();
  const id = useId();
  const [typed, setTyped] = useState("");
  const { choose, busy, problem } = props.country;
  if (choose === null)
    return (
      <p role="status" className="text-xs text-warning-foreground">
        {m(AVALON_COUNTRY_FIRST.others)}
      </p>
    );
  const code = avalonCountryCodeOf(typed);
  const offer = avalonCountryOffer(typed, avalonDeviceRegion());
  const offered = offer === null ? null : avalonCountryCodeOf(offer.country);
  return (
    <div
      role="group"
      aria-labelledby={`${id}-ask`}
      className="flex w-full flex-col gap-1.5"
      data-engine-country
    >
      <label id={`${id}-ask`} htmlFor={id} className="text-xs font-medium text-foreground">
        {m(AVALON_COUNTRY_FIRST.question)}
      </label>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <AvalonCountryCombobox
            id={id}
            value={typed}
            placeholder={AVALON_COUNTRY_ASK.choose}
            disabled={busy}
            invalid={problem !== null}
            onChange={setTyped}
          />
        </div>
        {offer !== null && offered !== null ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            aria-busy={busy}
            onClick={() => void choose(offered)}
          >
            {offer.label}
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy || code === null}
            aria-busy={busy}
            onClick={() => {
              if (code !== null) void choose(code);
            }}
          >
            {AVALON_COUNTRY_ASK.save}
          </Button>
        )}
      </div>
      {problem === null ? null : (
        <p role="alert" className="text-xs text-destructive-foreground">
          {problem}
        </p>
      )}
    </div>
  );
}
