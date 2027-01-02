import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import { avalonZoneBeside } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_ENGINE_COPY } from "@t3tools/client-runtime/avalon/engine/copy";
import {
  avalonCurrencyFirst,
  avalonIsSwitch,
  avalonPlaceHint,
  avalonSwitched,
  type AvalonDraftValue,
} from "@t3tools/client-runtime/avalon/engine/forms";
import { AVALON_ENGINE_MAIL_COPY } from "@t3tools/client-runtime/avalon/engine/mailCopy";
import type { AvalonPickAdd, AvalonPickNear } from "@t3tools/client-runtime/avalon/engine/picks";
import {
  avalonAmountTyped,
  type SpaceOption,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import type { AvalonEngineFormField } from "@t3tools/contracts/avalonEngine";
import { avalonPlaces } from "@t3tools/contracts/avalonPlaces";
import { useGT, useLocale, useMessages } from "gt-react";
import { useId } from "react";

import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { PersonValue } from "../space/values";
import { AvalonCurrencyCombobox } from "../AvalonCurrencyCombobox";
import type { AvalonWorkTarget } from "../useAvalonWork";
import { EngineDayField } from "./EngineDayField";
import { EngineFiles, type EngineFileStray } from "./EngineFiles";
import { PeoplePicker, PlacePicker, RecordPicker } from "./EnginePicker";

const INPUT_TYPE = { phone: "tel", email: "email", web: "url", address: "text" } as const;
const inputType = (as: string | undefined) =>
  as !== undefined && Object.hasOwn(INPUT_TYPE, as)
    ? INPUT_TYPE[as as keyof typeof INPUT_TYPE]
    : "text";

/** One thing the form asks, with its name, its control and what is wrong with it. */
export function EngineField(props: {
  readonly field: AvalonEngineFormField;
  readonly draft: AvalonDraftValue | undefined;
  readonly problem: string | null;
  /** Worth knowing about what is picked, and no reason not to. */
  readonly note?: string | null;
  /** Something to settle before what was typed here can be saved. */
  readonly ask?: React.ReactNode;
  /** That it must be filled in, or may be left. */
  readonly mark?: string | null;
  /** What a bare amount is read in, shown beside its name. */
  readonly currency: string | undefined;
  /** The company's own, which says what places there are to pick. */
  readonly country: string | null | undefined;
  readonly closed: AvalonClosedDays | undefined;
  /** The company's day, "2026-12-22". */
  readonly today: string;
  /** The company's time zone, named by a time for someone on another clock. */
  readonly zone: string | undefined;
  readonly busy: boolean;
  readonly first: boolean;
  /** Where a file pasted or dropped beside the fields goes. */
  readonly stray: EngineFileStray;
  /** A file is on its way to this field, so the form waits. */
  readonly onUploading: (name: string, uploading: boolean) => void;
  readonly people: ReadonlyArray<SpaceOption>;
  readonly target: AvalonWorkTarget;
  /** The Space the form belongs to. */
  readonly space: string;
  readonly saves: number;
  /** What the form's other fields point at: what goes with it is offered first. */
  readonly near: AvalonPickNear;
  /** Adds a record to point at, for a field that links to a kind this person may add. */
  readonly onAdd: ((add: AvalonPickAdd, typed: string) => void) | undefined;
  readonly onChange: (draft: AvalonDraftValue) => void;
}) {
  const { field, country, problem: said, onChange } = props;
  const { type } = field;
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const id = useId();
  const why = useId();
  const several = type._tag === "text" && type.many === true;
  const currencies = avalonCurrencyFirst(field);
  const text = typeof props.draft === "string" ? props.draft : "";
  const held =
    typeof props.draft === "object"
      ? props.draft.flatMap((one) => (one.id === null ? [] : [{ id: one.id, name: one.text }]))
      : [];
  const hold = (next: ReadonlyArray<SpaceOption>) =>
    onChange(next.map((one) => ({ id: one.id, text: one.name })));
  const amount = type._tag === "money" ? avalonAmountTyped(text, props.currency, locale) : null;
  const zone =
    type._tag === "date" && type.time
      ? avalonZoneBeside(text || props.today, { now: Date.parse(props.today), zone: props.zone })
      : undefined;
  const hint = several
    ? m(AVALON_ENGINE_COPY.several)
    : (zone ?? amount ?? m(avalonPlaceHint(field, country)));
  const control = {
    id,
    name: field.name,
    disabled: props.busy,
    autoFocus: props.first,
    "aria-invalid": said !== null || undefined,
    "aria-required": field.need || undefined,
    "aria-describedby": said === null && hint === null ? undefined : why,
  };
  const isSwitch = avalonIsSwitch(field);
  let input: React.ReactNode;
  if (isSwitch)
    input = (
      <Switch
        {...control}
        checked={props.draft === avalonSwitched(field, true)}
        onCheckedChange={(on) => onChange(avalonSwitched(field, on))}
      />
    );
  else if (type._tag === "file")
    input = (
      <EngineFiles
        target={props.target}
        label={field.label}
        labelledBy={`${id}-label`}
        describedBy={said === null ? undefined : why}
        held={typeof props.draft === "object" ? props.draft : []}
        many={type.many}
        disabled={props.busy}
        stray={props.stray}
        onUploading={(uploading) => props.onUploading(field.name, uploading)}
        onChange={onChange}
      />
    );
  else if (type._tag === "link")
    input = (
      <RecordPicker
        target={props.target}
        space={props.space}
        kind={type.kind}
        held={held}
        many={type.many}
        control={control}
        saves={props.saves}
        near={props.near}
        onAdd={props.onAdd}
        onChange={hold}
      />
    );
  else if (type._tag === "person" && type.many)
    input = (
      <PeoplePicker people={props.people} held={held} many control={control} onChange={hold} />
    );
  else if (currencies !== null)
    input = (
      <AvalonCurrencyCombobox
        id={id}
        control={control}
        value={text}
        first={currencies}
        placeholder={gt`Choose`}
        none={m(AVALON_ENGINE_MAIL_COPY.noCurrencyFound)}
        disabled={props.busy}
        onPick={onChange}
      />
    );
  else if (type._tag === "choice" || type._tag === "person") {
    const items =
      type._tag === "choice"
        ? type.of.map((one) => ({ value: one.id, label: one.label }))
        : props.people.map((one) => ({ value: one.id, label: one.name }));
    const value = type._tag === "choice" ? text : (held[0]?.id ?? "");
    const picked =
      items.find((one) => one.value === value) ??
      (held[0] && { value: held[0].id, label: held[0].name });
    input = (
      <Select
        disabled={props.busy}
        value={value}
        onValueChange={(next) => {
          const item = items.find((one) => one.value === next);
          if (type._tag === "choice") onChange(item?.value ?? "");
          else hold(item === undefined ? [] : [{ id: item.value, name: item.label }]);
        }}
      >
        <SelectTrigger {...control}>
          <SelectValue>
            {picked === undefined ? (
              <span className="text-muted-foreground">{gt`Choose`}</span>
            ) : type._tag === "person" ? (
              <PersonValue id={picked.value} name={picked.label} />
            ) : (
              picked.label
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup alignItemWithTrigger={false}>
          {field.need ? null : <SelectItem value="">{gt`None`}</SelectItem>}
          {items.map((one) => (
            <SelectItem key={one.value} value={one.value}>
              {one.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    );
  } else if (type._tag === "date" && type.time) {
    const [day = "", time = ""] = text.split("T");
    const set = (nextDay: string, nextTime: string) =>
      onChange(
        nextDay === "" && day !== "" ? "" : nextTime === "" ? nextDay : `${nextDay}T${nextTime}`,
      );
    input = (
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,--spacing(28)),1fr))] gap-2">
        <EngineDayField
          control={control}
          today={props.today}
          closed={props.closed}
          value={day}
          onChange={(next) => set(next, time)}
        />
        <Input
          type="time"
          aria-label={gt`${field.label}, time if it matters`}
          disabled={props.busy}
          value={time}
          onChange={(event) => set(day, event.target.value)}
        />
      </div>
    );
  } else if (type._tag === "date")
    input = (
      <div className="grid">
        <EngineDayField
          control={control}
          today={props.today}
          closed={props.closed}
          value={text}
          onChange={onChange}
        />
      </div>
    );
  else if (
    type._tag === "text" &&
    type.as === "place" &&
    !several &&
    avalonPlaces(country).length > 0
  )
    input = <PlacePicker country={country} value={text} control={control} onChange={onChange} />;
  else if (type._tag === "text" && type.long === true)
    input = (
      <Textarea {...control} value={text} onChange={(event) => onChange(event.target.value)} />
    );
  else
    input = (
      <Input
        {...control}
        autoComplete="off"
        value={text}
        type={type._tag === "text" && !several ? inputType(type.as) : "text"}
        inputMode={type._tag === "number" || type._tag === "money" ? "decimal" : undefined}
        // An amount already worked out is replaced by typing, not added to.
        onFocus={(event) => {
          if (type._tag === "money" || type._tag === "number") event.currentTarget.select();
        }}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  const measure =
    type._tag === "number" ? type.unit : type._tag === "money" ? props.currency : undefined;
  const unit = measure === undefined ? "" : ` (${measure})`;
  return (
    <div className="flex flex-col items-start gap-1.5" data-engine-field={field.name}>
      <div className="flex w-full items-center justify-between gap-2 text-xs text-muted-foreground">
        <label
          id={`${id}-label`}
          htmlFor={type._tag === "file" ? undefined : id}
          className="font-medium"
        >
          {field.label}
          {unit}
        </label>
        {props.mark == null ? null : <span className="shrink-0">{props.mark}</span>}
        {isSwitch ? input : null}
      </div>
      {isSwitch ? null : <div className="w-full">{input}</div>}
      {said !== null ? (
        <p id={why} className="text-xs text-destructive-foreground">
          {said}
        </p>
      ) : hint !== null ? (
        <p id={why} className="text-xs text-muted-foreground tabular-nums">
          {hint}
        </p>
      ) : null}
      {props.ask}
      {props.note == null ? null : (
        <p role="status" className="text-pretty text-xs text-warning-foreground">
          {props.note}
        </p>
      )}
    </div>
  );
}
