import {
  KIN_CONNECTIONS_COPY as COPY,
  kinServiceLine,
  kinServicesFound,
} from "@t3tools/client-runtime/kin/kinConnections";
import type { KinConnectionService } from "@t3tools/contracts";
import { useMessages } from "gt-react";
import { useState } from "react";

import {
  Combobox,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "../components/ui/combobox";
import { KinServiceMark } from "./KinConnectionIcon";

/** The service to connect, found by typing its name or what it is for. */
export function KinServiceCombobox(props: {
  readonly id: string;
  readonly services: ReadonlyArray<KinConnectionService>;
  readonly value: KinConnectionService | null;
  readonly disabled: boolean;
  readonly onPick: (service: KinConnectionService) => void;
}) {
  const m = useMessages();
  // Null while the field shows the picked service rather than a search.
  const [query, setQuery] = useState<string | null>(null);
  return (
    <Combobox
      items={props.services}
      filteredItems={kinServicesFound(props.services, query ?? "")}
      filter={null}
      value={props.value}
      inputValue={query ?? props.value?.label ?? ""}
      autoHighlight
      itemToStringLabel={(one: KinConnectionService) => one.label}
      isItemEqualToValue={(a: KinConnectionService, b: KinConnectionService) =>
        a.service === b.service
      }
      disabled={props.disabled}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change") setQuery(text);
      }}
      onOpenChange={(open) => {
        if (!open) setQuery(null);
      }}
      onValueChange={(one: KinConnectionService | null) => {
        if (one === null || !one.available) return;
        setQuery(null);
        props.onPick(one);
      }}
    >
      <ComboboxInput id={props.id} placeholder={m(COPY.searchServices)} />
      <ComboboxPopup>
        <ComboboxList>
          {(one: KinConnectionService) => {
            const line = kinServiceLine(one);
            return (
              <ComboboxItem
                key={one.service}
                value={one}
                disabled={!one.available}
                aria-label={one.label}
                aria-description={line === undefined ? undefined : m(line)}
              >
                <KinServiceMark service={one.service} label={one.label} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-foreground">{one.label}</span>
                  {line === undefined ? null : (
                    <span className="truncate text-xs text-muted-foreground">{m(line)}</span>
                  )}
                </span>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
