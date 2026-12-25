import {
  avalonCurrenciesFound,
  avalonCurrencyChoices,
  avalonCurrencyName,
  type AvalonCurrencyChoice,
} from "@t3tools/client-runtime/avalon/avalonCurrency";
import { useState, type ComponentProps } from "react";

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
  /** The one picked now, shown until the list is open. Without it each pick is a new answer. */
  readonly value?: string;
  readonly control?: Omit<ComponentProps<typeof ComboboxInput>, "id" | "placeholder" | "value">;
  readonly first: ReadonlyArray<string>;
  readonly placeholder: string;
  readonly none: string;
  readonly disabled: boolean;
  readonly onPick: (code: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const choices = avalonCurrencyChoices(props.first);
  const picked = choices.find((one) => one.code === props.value) ?? null;
  const shown = picked === null ? "" : avalonCurrencyName(picked.code);
  return (
    <Combobox
      items={choices}
      filteredItems={avalonCurrenciesFound(choices, query)}
      filter={null}
      value={picked}
      inputValue={open || query !== "" ? query : shown}
      autoHighlight
      itemToStringLabel={(choice: AvalonCurrencyChoice) => choice.name}
      isItemEqualToValue={(a: AvalonCurrencyChoice, b: AvalonCurrencyChoice) => a.code === b.code}
      disabled={props.disabled}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change" || details.reason === "clear-press") setQuery(text);
      }}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      onValueChange={(choice: AvalonCurrencyChoice | null) => {
        setQuery("");
        if (choice !== null) props.onPick(choice.code);
      }}
    >
      <ComboboxInput {...props.control} id={props.id} placeholder={shown || props.placeholder} />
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
