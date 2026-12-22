import { KIN_ENGINE_COPY } from "@t3tools/client-runtime/kin/engine/copy";
import type { KinDraftValue } from "@t3tools/client-runtime/kin/engine/forms";
import type { SpaceOption } from "@t3tools/client-runtime/kin/kinSpaceFields";
import type { KinEngineFormField, KinSpaceField } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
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
import type { DrawnKit } from "../space/listParts";
import { OptionList, SpacePicker } from "../space/SpacePicker";
import { PersonValue } from "../space/values";
import type { KinWorkTarget } from "../useKinWork";
import { useKinEngineOptions } from "./kinEngineHooks";

/** Records a link may point at, found on the host by name. */
function LinkOptions(props: {
  readonly target: KinWorkTarget;
  readonly space: string;
  readonly kind: string;
  readonly many: boolean;
  readonly field: KinSpaceField;
  readonly kit: DrawnKit;
  readonly held: ReadonlyArray<SpaceOption>;
  readonly onChange: (next: ReadonlyArray<SpaceOption>) => void;
}) {
  const { held, onChange } = props;
  return (
    <OptionList
      kit={props.kit}
      field={props.field}
      held={held}
      result={useKinEngineOptions(props.target, props.space, props.kind)}
      onChange={(next) => onChange(props.many ? [...held, ...next] : next)}
    />
  );
}

const INPUT_TYPE = { phone: "tel", email: "email", web: "url", address: "text" } as const;

/** One thing the form asks, with its name, its control and what is wrong with it. */
export function EngineField(props: {
  readonly field: KinEngineFormField;
  readonly draft: KinDraftValue | undefined;
  readonly problem: string | null;
  /** What a bare amount is read in, shown beside its name. */
  readonly currency: string | undefined;
  readonly busy: boolean;
  readonly first: boolean;
  readonly kit: DrawnKit;
  readonly people: ReadonlyArray<SpaceOption>;
  readonly target: KinWorkTarget;
  /** The Space the form belongs to. */
  readonly space: string;
  readonly onChange: (draft: KinDraftValue) => void;
}) {
  const { field, kit, problem: said, onChange } = props;
  const { type } = field;
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const why = useId();
  const several = type._tag === "text" && type.many === true;
  const text = typeof props.draft === "string" ? props.draft : "";
  const held =
    typeof props.draft === "object"
      ? props.draft.flatMap((one) => (one.id === null ? [] : [{ id: one.id, name: one.text }]))
      : [];
  const hold = (next: ReadonlyArray<SpaceOption>) =>
    onChange(next.map((one) => ({ id: one.id, text: one.name })));
  const control = {
    id,
    name: field.name,
    disabled: props.busy,
    autoFocus: props.first,
    "aria-invalid": said !== null || undefined,
    "aria-required": field.need || undefined,
    "aria-describedby": said === null && !several ? undefined : why,
  };
  const picks =
    type._tag === "link" || type._tag === "file" || (type._tag === "person" && type.many);
  let input: React.ReactNode;
  if (type._tag === "yesno")
    input = (
      <Switch {...control} checked={props.draft === true} onCheckedChange={(on) => onChange(on)} />
    );
  else if (picks) {
    const asked: KinSpaceField = {
      name: field.name,
      label: field.label,
      kind: "link",
      writes: true,
      ...(type._tag === "file" ? { attachment: true as const } : {}),
    };
    input = (
      <SpacePicker
        kit={kit}
        field={asked}
        held={held}
        disabled={props.busy}
        onChange={(next) => hold(type.many ? next : next.slice(-1))}
        many={type.many}
        {...(type._tag === "person" ? { options: props.people } : {})}
        {...(type._tag === "link"
          ? {
              renderFind: (one) => (
                <LinkOptions
                  {...one}
                  kit={kit}
                  field={asked}
                  target={props.target}
                  space={props.space}
                  kind={type.kind}
                  many={type.many}
                />
              ),
            }
          : {})}
      />
    );
  } else if (type._tag === "choice" || type._tag === "person") {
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
  } else if (type._tag === "text" && type.long === true)
    input = (
      <Textarea {...control} value={text} onChange={(event) => onChange(event.target.value)} />
    );
  else
    input = (
      <Input
        {...control}
        autoComplete="off"
        value={text}
        type={
          type._tag === "date"
            ? type.time
              ? "datetime-local"
              : "date"
            : type._tag === "text" && type.as !== undefined && !several
              ? INPUT_TYPE[type.as]
              : "text"
        }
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
      <label htmlFor={picks ? undefined : id} className="text-xs font-medium text-muted-foreground">
        {field.label}
        {unit}
      </label>
      {type._tag === "yesno" ? input : <div className="w-full">{input}</div>}
      {said !== null ? (
        <p id={why} className="text-xs text-destructive-foreground">
          {said}
        </p>
      ) : several ? (
        <p id={why} className="text-xs text-muted-foreground">
          {m(KIN_ENGINE_COPY.several)}
        </p>
      ) : null}
    </div>
  );
}
