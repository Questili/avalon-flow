import { AVALON_RETRY } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { avalonSearchText } from "@t3tools/client-runtime/avalon/avalonSearchText";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import type { SpaceOption } from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import {
  avalonPickAddLabel,
  type AvalonPickAdd,
  type AvalonPickNear,
} from "@t3tools/client-runtime/avalon/engine/picks";
import { AVALON_PICKER_COPY } from "@t3tools/client-runtime/avalon/avalonWorkList";
import { avalonPlacesLike } from "@t3tools/contracts/avalonPlaces";
import { useGT, useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";
import { use, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxStatus,
} from "../../components/ui/combobox";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { PersonValue } from "../space/values";
import { DraftPickerContext, type DraftPickerScope } from "./build/draftPickerContext";
import { useAvalonEngineDraftTryOptions } from "./build/avalonEngineBuildHooks";
import { useAvalonEngineOptions } from "./avalonEngineHooks";

/** Shown with its code where it has one, as a place does. */
type Option = SpaceOption & { readonly code?: string; readonly beside?: string };

interface Picks {
  readonly held: ReadonlyArray<SpaceOption>;
  readonly many: boolean;
  readonly onChange: (next: ReadonlyArray<SpaceOption>) => void;
  readonly control: React.ComponentProps<typeof ComboboxInput>;
}

interface RecordPicks extends Picks {
  readonly target: AvalonWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly near: AvalonPickNear;
  /** How often something was saved from here, so one just added is there to choose. */
  readonly saves: number;
  /** Opens the kind's own form, with what was typed as its name. */
  readonly onAdd: ((add: AvalonPickAdd, typed: string) => void) | undefined;
}

/** The row that adds one, among the records to choose. No record's id is blank. */
const ADD = "";

/** Records a link may point at, found on the host by name (or in the draft sandbox). */
export function RecordPicker(props: RecordPicks) {
  const scope = use(DraftPickerContext);
  if (scope !== null) return <DraftRecordPicker {...props} scope={scope} />;
  return <LiveRecordPicker {...props} />;
}

function LiveRecordPicker(props: RecordPicks) {
  const { target, space, kind, saves, near, ...picks } = props;
  return <Picker {...picks} {...useAvalonEngineOptions(target, space, kind, saves, near)} />;
}

function DraftRecordPicker(props: RecordPicks & { readonly scope: DraftPickerScope }) {
  const { target, space, kind, saves: _saves, near: _near, scope, ...picks } = props;
  const found = useAvalonEngineDraftTryOptions(target, {
    draftId: scope.draftId,
    space,
    kind,
    role: scope.role,
    version: scope.version,
  });
  return <Picker {...picks} {...found} />;
}

export function PeoplePicker(props: Picks & { readonly people: ReadonlyArray<SpaceOption> }) {
  const { people, ...picks } = props;
  const [text, setText] = useState("");
  const words = avalonSearchText(text);
  return (
    <Picker
      {...picks}
      text={text}
      setText={setText}
      options={people.filter((one) => avalonSearchText(one.name).includes(words))}
      more={false}
      faces
    />
  );
}

/** A state or a country, found by its name or code. */
export function PlacePicker(
  props: Pick<Picks, "control"> & {
    readonly country: string | null | undefined;
    readonly value: string;
    readonly onChange: (name: string) => void;
  },
) {
  const { country, value, control, onChange } = props;
  const [text, setText] = useState("");
  return (
    <Picker
      control={control}
      many={false}
      held={value === "" ? [] : [{ id: value, name: value }]}
      text={text}
      setText={setText}
      options={avalonPlacesLike(country, text).map(({ name, code }) => ({ id: name, name, code }))}
      more={false}
      onChange={([one]) => onChange(one?.name ?? "")}
    />
  );
}

/** One field that shows its choice, as today's client and project fields do. */
function Picker(
  props: Picks & {
    readonly text: string;
    readonly setText: (text: string) => void;
    /** Undefined while they are read, null when that failed. */
    readonly options: ReadonlyArray<Option> | null | undefined;
    readonly more: boolean;
    readonly retry?: () => void;
    readonly faces?: boolean;
    readonly add?: AvalonPickAdd | null;
    /** What the host says when there is nothing to choose. */
    readonly none?: string | null;
    readonly onAdd?: RecordPicks["onAdd"];
  },
) {
  const { many, onChange, setText, options, control, onAdd } = props;
  const gt = useGT();
  const m = useMessages();
  // A record added a moment ago may be named only once the host has listed it.
  const held = props.held.map((one) => options?.find((other) => other.id === one.id) ?? one);
  const add = onAdd === undefined ? null : (props.add ?? null);
  const adds = avalonPickAddLabel({ options: options ?? [], add }, props.text, m);
  const items: ReadonlyArray<Option> = [
    ...(options ?? []).filter((one) => !many || !held.some((other) => other.id === one.id)),
    ...(adds === null ? [] : [{ id: ADD, name: adds }]),
  ];
  const value = many ? null : (held[0] ?? null);
  const face = (one: SpaceOption) =>
    props.faces === true ? (
      <PersonValue id={one.id} name={one.name} />
    ) : (
      <span className="min-w-0 flex-1 truncate">{one.name}</span>
    );
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Combobox
        items={items}
        filteredItems={items}
        filter={null}
        value={value}
        autoHighlight
        itemToStringLabel={(one: SpaceOption) => (one.id === ADD ? props.text : one.name)}
        isItemEqualToValue={(a: SpaceOption, b: SpaceOption) => a.id === b.id}
        {...(many ? { inputValue: props.text } : {})}
        onInputValueChange={(text, details) => {
          if (details.reason === "input-change" || details.reason === "input-clear") setText(text);
        }}
        onOpenChange={(open) => {
          if (!open) setText("");
        }}
        onValueChange={(one: SpaceOption | null) => {
          setText("");
          if (one?.id === ADD) return add !== null && onAdd?.(add, props.text);
          if (many) return one !== null && onChange([...held, one]);
          onChange(one === null ? [] : [one]);
        }}
      >
        <ComboboxInput {...control} placeholder={gt`Choose`} showClear={value !== null} />
        <ComboboxPopup>
          <ComboboxEmpty>
            {options === null
              ? null
              : options === undefined
                ? AVALON_PICKER_COPY.searching
                : (props.none ?? m(AVALON_SPACE_COPY.noMatches))}
          </ComboboxEmpty>
          <ComboboxList>
            {(one: Option) => (
              <ComboboxItem
                key={one.id}
                value={one}
                title={[one.name, one.beside].filter(Boolean).join(", ")}
              >
                {one.id === ADD ? (
                  <span className="flex min-w-0 items-center gap-2">
                    <PlusIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{one.name}</span>
                  </span>
                ) : (
                  face(one)
                )}
                {one.code === undefined ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">{one.code}</span>
                )}
                {one.beside === undefined ? null : (
                  <span className="max-w-1/2 min-w-0 truncate text-xs text-muted-foreground">
                    {one.beside}
                  </span>
                )}
              </ComboboxItem>
            )}
          </ComboboxList>
          {options === null && props.retry !== undefined ? (
            <div className="px-3 py-2">
              <Button size="xs" variant="outline" onClick={props.retry}>
                {m(AVALON_RETRY)}
              </Button>
            </div>
          ) : (
            <ComboboxStatus>{props.more ? AVALON_PICKER_COPY.narrow : null}</ComboboxStatus>
          )}
        </ComboboxPopup>
      </Combobox>
      {!many || held.length === 0 ? null : (
        <ul className="flex flex-col">
          {held.map((one) => (
            <li key={one.id} className="flex min-w-0 items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{face(one)}</span>
              <Button
                type="button"
                variant="ghost-muted"
                size="icon-sm"
                disabled={control.disabled}
                aria-label={`${m(AVALON_SPACE_COPY.remove)}: ${one.name}`}
                onClick={() => onChange(held.filter((other) => other.id !== one.id))}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
