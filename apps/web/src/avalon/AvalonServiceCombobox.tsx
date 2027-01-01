import {
  AVALON_CONNECTIONS_COPY as COPY,
  avalonServiceLine,
  avalonServiceOwnerLine,
  avalonServicesFound,
  type AvalonConnectionSecrets,
} from "@t3tools/client-runtime/avalon/avalonConnections";
import type { AvalonConnectionService } from "@t3tools/contracts/avalonConnections";
import { useMessages } from "gt-react";
import { useState } from "react";

import {
  Combobox,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "../components/ui/combobox";
import { AvalonServiceMark } from "./AvalonConnectionIcon";

/** The service to connect, found by typing its name or what it is for. */
export function AvalonServiceCombobox(props: {
  readonly id: string;
  readonly services: ReadonlyArray<AvalonConnectionService>;
  readonly value: AvalonConnectionService | null;
  readonly disabled: boolean;
  /** What this person may give a service; the ones they can't add say who can. */
  readonly may: AvalonConnectionSecrets;
  readonly onPick: (service: AvalonConnectionService) => void;
}) {
  const m = useMessages();
  const addable = (one: AvalonConnectionService) =>
    one.available && avalonServiceOwnerLine(one, props.may) === null;
  // Null while the field shows the picked service rather than a search.
  const [query, setQuery] = useState<string | null>(null);
  return (
    <Combobox
      items={props.services}
      filteredItems={avalonServicesFound(props.services, query ?? "")}
      filter={null}
      value={props.value}
      inputValue={query ?? props.value?.label ?? ""}
      autoHighlight
      itemToStringLabel={(one: AvalonConnectionService) => one.label}
      isItemEqualToValue={(a: AvalonConnectionService, b: AvalonConnectionService) =>
        a.service === b.service
      }
      disabled={props.disabled}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change") setQuery(text);
      }}
      onOpenChange={(open) => {
        if (!open) setQuery(null);
      }}
      onValueChange={(one: AvalonConnectionService | null) => {
        if (one === null || !addable(one)) return;
        setQuery(null);
        props.onPick(one);
      }}
    >
      <ComboboxInput id={props.id} placeholder={m(COPY.searchServices)} />
      <ComboboxPopup>
        <ComboboxList>
          {(one: AvalonConnectionService) => {
            const line = avalonServiceLine(one, props.may);
            return (
              <ComboboxItem
                key={one.service}
                value={one}
                disabled={!addable(one)}
                aria-label={one.label}
                aria-description={line === undefined ? undefined : m(line)}
              >
                <AvalonServiceMark service={one.service} label={one.label} />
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
