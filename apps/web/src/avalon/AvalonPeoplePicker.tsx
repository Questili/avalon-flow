import {
  AVALON_PEOPLE_PICKER,
  avalonPeoplePicker,
  type AvalonPeoplePickerRow,
} from "@t3tools/client-runtime/avalon/avalonWorkList";
import { useGT } from "gt-react";
import { CheckIcon } from "lucide-react";
import { type ReactElement, type RefObject, useId, useRef, useState } from "react";

import {
  Combobox,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../components/ui/combobox";
import { announce } from "../lib/announce";
import { AvalonAvatar } from "./AvalonAvatar";

type PickerInput = Omit<Parameters<typeof avalonPeoplePicker>[0], "query">;

/** A row's face, name and the one quiet line under it. */
function PickerRowText(props: { readonly row: AvalonPeoplePickerRow }) {
  const { row } = props;
  return (
    <>
      <AvalonAvatar avatar={row.avatar} size="sm" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{row.name}</span>
        {row.line === null ? null : (
          <span className="truncate text-xs text-muted-foreground">{row.line}</span>
        )}
      </span>
    </>
  );
}

const usable = (element: HTMLElement | null) =>
  element?.isConnected === true && !element.matches(":disabled") ? element : null;

/**
 * The one picker for a person or an agent, under the button that opens it: search (focused),
 * Suggested, Agents with what each does, then everyone else A to Z. One pick closes it. A
 * combobox, not a menu, so typing searches and the arrows move through who matches.
 */
export function AvalonPeoplePickerButton(
  props: PickerInput & {
    readonly onPick: (row: AvalonPeoplePickerRow) => void;
    /** The search box's words where the picker lists only people. */
    readonly searchLabel?: string;
    /** The button that opens it, with its face inside. */
    readonly trigger?: ReactElement;
    /** Opened from a menu item instead: it sits under, and hands focus back to, this. */
    readonly from?: {
      readonly open: boolean;
      readonly onOpenChange: (open: boolean) => void;
      readonly anchor: RefObject<HTMLElement | null>;
    };
  },
) {
  const gt = useGT();
  const id = useId();
  const search = props.searchLabel ?? AVALON_PEOPLE_PICKER.search;
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(false);
  const view = avalonPeoplePicker({ ...props, query });
  const rows = view.groups.flatMap((group) => group.rows);
  const keys = rows.map((row) => row.key);
  // A pick can disable or replace the button (it saves, then shows the new holder) before the
  // popup closes; focus then goes to what held the button rather than the page.
  const opener = useRef<HTMLButtonElement>(null);
  const home = useRef<HTMLElement | null>(null);
  const back = () => usable(opener.current) ?? usable(home.current) ?? true;
  return (
    <Combobox
      items={keys}
      filteredItems={keys}
      filter={null}
      autoHighlight
      value={null}
      open={props.from?.open ?? shown}
      onOpenChange={(open) => {
        if (open) home.current = opener.current?.parentElement?.closest("[tabindex]") ?? null;
        if (!open) setQuery("");
        setShown(open);
        props.from?.onOpenChange(open);
      }}
      onValueChange={(key) => {
        const row = rows.find((one) => one.key === key);
        if (row === undefined) return;
        announce(gt`${{ name: row.name }} chosen`);
        props.onPick(row);
      }}
    >
      {props.trigger === undefined ? null : <ComboboxTrigger ref={opener} render={props.trigger} />}
      <ComboboxPopup
        align="start"
        aria-label={search}
        className="w-72"
        {...(props.from && { anchor: props.from.anchor })}
        finalFocus={props.from?.anchor ?? back}
      >
        <ComboboxSearchInput
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={search}
          aria-label={search}
        />
        <ComboboxList scrollAreaClassName="max-h-80">
          {view.groups.map((group, at) => (
            <div key={group.title} role="group" aria-labelledby={`${id}-${at}`}>
              <div
                id={`${id}-${at}`}
                className="px-2 py-1.5 text-xs font-medium text-muted-foreground"
              >
                {group.title}
              </div>
              {group.rows.map((row) => (
                <ComboboxItem
                  key={row.key}
                  hideIndicator
                  index={keys.indexOf(row.key)}
                  value={row.key}
                  disabled={row.current || row.invited === true}
                >
                  <PickerRowText row={row} />
                  {row.current ? <CheckIcon aria-hidden /> : null}
                </ComboboxItem>
              ))}
            </div>
          ))}
          {view.empty === null ? null : (
            <p className="px-2 py-1.5 text-sm text-muted-foreground">{view.empty}</p>
          )}
        </ComboboxList>
        {view.note === null ? null : (
          <p className="px-2 pt-1 pb-1.5 text-xs text-muted-foreground">{view.note}</p>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}
