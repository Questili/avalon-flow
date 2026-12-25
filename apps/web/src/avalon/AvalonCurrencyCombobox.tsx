import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
  type AvalonCurrencyChoice,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import { useState } from "react";

import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
} from "../components/ui/combobox";

/** Any currency there is, the likeliest first, found by typing its name or code. */
export function AvalonCurrencyCombobox(props: {
  readonly id: string;
  readonly first: ReadonlyArray<string>;
  readonly placeholder: string;
  readonly none: string;
  readonly disabled: boolean;
  readonly onPick: (code: string) => void;
}) {
  const [query, setQuery] = useState("");
  const choices = avalonCurrencyChoices(props.first);
  return (
    <Combobox
      items={choices}
      filteredItems={avalonCurrenciesFound(choices, query)}
      filter={null}
      value={null}
      inputValue={query}
      autoHighlight
      itemToStringLabel={(choice: AvalonCurrencyChoice) => choice.name}
      isItemEqualToValue={(a: AvalonCurrencyChoice, b: AvalonCurrencyChoice) => a.code === b.code}
      disabled={props.disabled}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change" || details.reason === "clear-press") setQuery(text);
      }}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      onValueChange={(choice: AvalonCurrencyChoice | null) => {
        setQuery("");
        if (choice !== null) props.onPick(choice.code);
      }}
    >
      <ComboboxInput id={props.id} placeholder={props.placeholder} />
      <ComboboxPopup>
        <ComboboxEmpty>{props.none}</ComboboxEmpty>
        <ComboboxList>
          {(choice: AvalonCurrencyChoice) => (
            <ComboboxItem key={choice.code} value={choice} title={choice.name}>
              <span className="min-w-0 flex-1 truncate">{choice.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{choice.code}</span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}
