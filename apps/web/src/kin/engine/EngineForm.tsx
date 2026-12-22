import type { SpaceOption } from "@t3tools/client-runtime/kin/kinSpaceFields";
import type { KinEngineFormField, KinEngineListBlock } from "@t3tools/contracts";
import { useGT } from "gt-react";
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
import { SpacePicker } from "../space/SpacePicker";
import { PersonValue } from "../space/values";
import type { EngineDraft, EngineFieldProblem } from "./engineFields";

/** Records a link may point at: the ones already on this page. */
export const linkOptions = (
  lists: ReadonlyArray<KinEngineListBlock>,
  kind: string,
): ReadonlyArray<SpaceOption> => {
  const found = new Map<string, string>();
  for (const list of lists)
    for (const row of list.rows) {
      if (row.kind === kind) found.set(row.id, row.title);
      for (const cell of Object.values(row.cells))
        if (cell !== null && typeof cell === "object" && cell._tag === "links")
          for (const one of cell.to)
            if (one.id !== null && one.id.startsWith(`${kind}:`)) found.set(one.id, one.title);
    }
  return [...found].map(([id, name]) => ({ id, name }));
};

const INPUT_TYPE = { phone: "tel", email: "email", web: "url", address: "text" } as const;

/** One thing the form asks, with its name, its control and what is wrong with it. */
export function EngineField(props: {
  readonly field: KinEngineFormField;
  readonly draft: EngineDraft;
  readonly problem: EngineFieldProblem | null;
  readonly busy: boolean;
  readonly first: boolean;
  readonly kit: DrawnKit;
  readonly options: ReadonlyArray<SpaceOption>;
  readonly onChange: (draft: EngineDraft) => void;
}) {
  const { field, draft, kit } = props;
  const { type } = field;
  const gt = useGT();
  const id = useId();
  const why = useId();
  const said =
    props.problem === null
      ? null
      : props.problem === "missing"
        ? gt`${field.label} is needed.`
        : props.problem === "number"
          ? gt`Type a number.`
          : gt`Type an amount in ${kit.currency ?? ""}.`;
  const control = {
    id,
    name: field.name,
    disabled: props.busy,
    autoFocus: props.first,
    "aria-invalid": said !== null || undefined,
    "aria-required": field.need || undefined,
    "aria-describedby": said === null ? undefined : why,
  };
  const text = (next: string) => props.onChange({ ...draft, text: next });
  const picks = type._tag === "link" || type._tag === "file" || (type._tag === "person" && type.many);
  let input: React.ReactNode;
  if (type._tag === "yesno")
    input = (
      <Switch
        {...control}
        checked={draft.text === "yes"}
        onCheckedChange={(on) => text(on ? "yes" : "")}
      />
    );
  else if (picks)
    input = (
      <SpacePicker
        kit={kit}
        field={{
          name: field.name,
          label: field.label,
          kind: "link",
          writes: true,
          ...(type._tag === "file" ? { attachment: true as const } : {}),
        }}
        held={draft.held}
        disabled={props.busy}
        onChange={(held) => props.onChange({ ...draft, held: type.many ? held : held.slice(-1) })}
        many={type.many}
        {...(type._tag === "file" ? {} : { options: props.options })}
      />
    );
  else if (type._tag === "choice" || type._tag === "person") {
    const items =
      type._tag === "choice"
        ? type.of.map((one) => ({ value: one.id, label: one.label }))
        : props.options.map((one) => ({ value: one.id, label: one.name }));
    const value = type._tag === "choice" ? draft.text : (draft.held[0]?.id ?? "");
    const picked = items.find((one) => one.value === value) ?? (draft.held[0] && {
      value: draft.held[0].id,
      label: draft.held[0].name,
    });
    input = (
      <Select
        disabled={props.busy}
        value={value}
        onValueChange={(next) => {
          const item = items.find((one) => one.value === next);
          if (type._tag === "choice") text(item?.value ?? "");
          else
            props.onChange({
              text: "",
              held: item === undefined ? [] : [{ id: item.value, name: item.label }],
            });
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
      <Textarea {...control} value={draft.text} onChange={(event) => text(event.target.value)} />
    );
  else
    input = (
      <Input
        {...control}
        autoComplete="off"
        value={draft.text}
        type={
          type._tag === "date"
            ? type.time
              ? "datetime-local"
              : "date"
            : type._tag === "text" && type.as !== undefined
              ? INPUT_TYPE[type.as]
              : "text"
        }
        placeholder={type._tag === "money" ? kit.currency : undefined}
        inputMode={type._tag === "number" || type._tag === "money" ? "decimal" : undefined}
        // An amount already worked out is replaced by typing, not added to.
        onFocus={(event) => {
          if (type._tag === "money" || type._tag === "number") event.currentTarget.select();
        }}
        onChange={(event) => text(event.target.value)}
      />
    );
  const unit = type._tag === "number" && type.unit !== undefined ? ` (${type.unit})` : "";
  return (
    <div className="flex flex-col items-start gap-1.5" data-engine-field={field.name}>
      <label htmlFor={picks ? undefined : id} className="text-xs font-medium text-muted-foreground">
        {field.label}
        {unit}
      </label>
      {type._tag === "yesno" ? input : <div className="w-full">{input}</div>}
      {said === null ? null : (
        <p id={why} className="text-xs text-destructive-foreground">
          {said}
        </p>
      )}
    </div>
  );
}
