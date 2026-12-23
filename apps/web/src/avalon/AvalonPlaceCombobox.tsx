import { useMessages } from "gt-react";
import {
  AVALON_WORK_NEW_COPY,
  type AvalonWorkRef,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import {
  AVALON_PICKER_COPY,
  avalonPickerSearchView,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import { useId } from "react";

import { Button } from "../components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxStatus,
} from "../components/ui/combobox";
import { Label } from "../components/ui/label";
import { useAvalonPickerSearch, type AvalonWorkTarget } from "./useAvalonWork";
import { useAvalonShell } from "./useAvalonShell";
import { avalonPickerNamed, avalonSectionNoun } from "@t3tools/client-runtime/avalon/avalonShell";

// Not a record key: those are a prefix, a dash and a number.
const NOTHING_KEY = "avalon:nothing";

/**
 * A client or a project, or neither, found by typing part of its name: the first page shows at
 * once, and typing asks the host about every one the person may see.
 */
export function AvalonPlaceCombobox(given: {
  readonly target: AvalonWorkTarget;
  readonly noun: "client" | "project";
  readonly label: string;
  /** A toolbar's picker names itself to assistive tech only. */
  readonly labelHidden?: boolean;
  /** What an empty field says: what picking nothing means here, offered as a row of its own. */
  readonly placeholder?: string;
  readonly value: AvalonWorkRef | null;
  readonly choices: ReadonlyArray<AvalonWorkRef>;
  /** The only keys this viewer may pick; null or absent for any. */
  readonly only?: ReadonlySet<string> | null;
  readonly forTask?: boolean;
  /** One more choice that is not a client or project, such as "No client", offered untyped. */
  readonly extra?: AvalonWorkRef;
  readonly onChange: (value: AvalonWorkRef | null) => void;
}) {
  const m = useMessages();
  // A client picker says the company's own word for Clients in its label and its own rows.
  const clientShell = useAvalonShell(given.target.environmentId);
  const props = avalonPickerNamed(clientShell, given);
  const id = useId();
  const clientNoun = avalonSectionNoun(clientShell, "clients");
  const search = useAvalonPickerSearch(
    props.target,
    props.noun === "client" ? "clients" : "projects",
    false,
    props.forTask,
  );
  const { extra } = props;
  const held = extra !== undefined && props.value?.key === extra.key ? null : props.value;
  const view = avalonPickerSearchView({
    noun: props.noun,
    search: search.state,
    loaded: { open: props.choices, done: [] },
    held,
    only: props.only ?? null,
    called: props.noun === "client" ? clientNoun : "project",
  });
  const typed = search.state.text.trim() !== "";
  const nothing =
    props.placeholder === undefined ? undefined : { key: NOTHING_KEY, title: props.placeholder };
  const items = typed
    ? view.open
    : [
        ...(nothing === undefined ? [] : [nothing]),
        ...view.open,
        ...(extra === undefined ? [] : [extra]),
      ];
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {props.labelHidden ? null : <Label htmlFor={id}>{props.label}</Label>}
      <Combobox
        items={items}
        filteredItems={items}
        filter={null}
        value={props.value}
        autoHighlight
        itemToStringLabel={(choice: AvalonWorkRef) => choice.title}
        isItemEqualToValue={(a: AvalonWorkRef, b: AvalonWorkRef) => a.key === b.key}
        onInputValueChange={(text, details) => {
          if (details.reason === "input-change" || details.reason === "input-clear")
            search.type(text);
        }}
        onOpenChange={(open) => {
          if (!open) search.type("");
        }}
        onValueChange={(choice: AvalonWorkRef | null) => {
          search.type("");
          props.onChange(choice?.key === NOTHING_KEY ? null : choice);
        }}
      >
        <ComboboxInput
          id={id}
          aria-label={props.label}
          placeholder={props.placeholder ?? AVALON_WORK_NEW_COPY.none}
          showClear={props.value !== null}
        />
        <ComboboxPopup>
          <ComboboxEmpty>
            {view.failure !== null
              ? null
              : view.loading
                ? AVALON_PICKER_COPY.searching
                : (view.note ?? AVALON_WORK_NEW_COPY.noMatch)}
          </ComboboxEmpty>
          <ComboboxList>
            {(choice: AvalonWorkRef) => (
              <ComboboxItem key={choice.key} value={choice} title={choice.title}>
                <span className="min-w-0 flex-1 truncate">{choice.title}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
          {view.failure !== null ? (
            <div className="flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground">
              {view.failure.text}
              {!view.failure.retry ? null : (
                <Button size="xs" variant="outline" onClick={() => void search.retry()}>
                  {m(AVALON_RETRY)}
                </Button>
              )}
            </div>
          ) : (
            <ComboboxStatus>
              {view.open.length === 0
                ? null
                : view.loading
                  ? AVALON_PICKER_COPY.searching
                  : view.note}
            </ComboboxStatus>
          )}
        </ComboboxPopup>
      </Combobox>
    </div>
  );
}
