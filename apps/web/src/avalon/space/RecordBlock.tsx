import {
  avalonSpaceClearable,
  avalonSpaceDraft,
  avalonSpaceEdit,
  avalonSpaceRollups,
  spaceFileEdit,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { SpaceLink, SpacePicker } from "./SpacePicker";
import {
  avalonSpaceRecordExtras,
  avalonSpaceRecordPanel,
  avalonSpaceRecordProperties,
} from "@t3tools/client-runtime/avalon/avalonSpaceRecordActions";
import {
  AVALON_WORK_TITLE_TOO_LONG,
  avalonWorkTitleTooLong,
} from "@t3tools/client-runtime/avalon/avalonWork";
import { avalonSpaceRecordText } from "@t3tools/client-runtime/avalon/avalonSpaceDisplay";
import { AVALON_SPACE_COPY, avalonSpaceListView } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceCanChoose,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceRecordBlock,
  type AvalonSpaceRow,
} from "@t3tools/contracts";
import { Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { toastAvalonDone, toastAvalonUndo } from "../avalonUndoToast";
import { UNDO_FOR, type FieldKit, type Kit } from "./kit";
import { RecordExtras } from "./RecordExtras";
import { SpaceNote } from "./surfaces";
import { ChoiceValue, FieldValue, NoValue, PersonValue } from "./values";

/**
 * A field that reads as its value until it is pointed at or focused, then shows it can be changed:
 * the record's properties are read far more often than they are edited.
 */
const QUIET_FIELD =
  "-ms-2 flex w-[calc(100%+0.5rem)] min-w-0 items-center rounded-md border border-transparent text-foreground transition-colors duration-150 motion-reduce:transition-none hover:bg-foreground/[0.04] has-focus-visible:border-ring has-focus-visible:bg-background has-focus-visible:ring-2 has-focus-visible:ring-ring/20 has-focus-visible:ring-inset [&_input]:px-2 [&_textarea]:px-2";

export function useRecordRemove(kit: Kit, list: AvalonSpaceList, row: AvalonSpaceRow | undefined) {
  const [removing, setRemoving] = useState(false);
  if (!row?.can.remove) return null;
  const { m } = kit;
  const remove = async (label?: string) => {
    const title = label ?? (typeof row.values.title === "string" ? row.values.title : row.key);
    setRemoving(true);
    const out = await kit.send
      .change({ _tag: "remove", list, key: row.key, rev: row.rev })
      .finally(() => setRemoving(false));
    if (!out.ok) {
      toastAvalonDone("", out.problem);
      return;
    }
    kit.close?.();
    toastAvalonUndo({
      title: `${m(AVALON_SPACE_COPY.removed)}: ${title}`,
      timeout: UNDO_FOR,
      undone: m(AVALON_SPACE_COPY.restored),
      undo: async () => {
        const back = await kit.send.change({
          _tag: "restore",
          list,
          key: row.key,
          rev: out.value.rev,
        });
        return back.ok ? null : back.problem;
      },
    });
  };
  return { removing, remove };
}

/** The page's record: its name, then its fields as quiet editors where this reader may change them. */
export function RecordBlock(props: { readonly block: AvalonSpaceRecordBlock; readonly kit: Kit }) {
  const { block, kit } = props;
  const { m, view } = kit;
  const { fields, rows } = avalonSpaceListView(view, block.list);
  const selected = view.opened?.find((one) => one.list === block.list && one.row.key === kit.param);
  const row = selected?.row ?? rows.find((one) => one.key === kit.param);
  const removal = useRecordRemove(kit, block.list, row);
  // Removed, stale or hidden: still a way back, since a phone shows nothing else.
  if (row === undefined)
    return (
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <SpaceNote>{m(AVALON_SPACE_COPY.notOpen)}</SpaceNote>
        </div>
        {kit.close === undefined ? null : <CloseRecord kit={kit} />}
      </div>
    );
  const panel = avalonSpaceRecordPanel(kit, block);
  if (panel && panel !== "entryActions") return null;
  const properties = avalonSpaceRecordProperties(fields, block.fields, !!panel);
  const extras = avalonSpaceRecordExtras(kit, block);
  const related =
    extras.commands || extras.tables.length || extras.record ? (
      <RecordExtras kit={kit} {...extras} />
    ) : null;
  if (panel) {
    return (
      <>
        {properties.length || row.rollups ? (
          <RecordProperties kit={kit} list={block.list} row={row} fields={properties} />
        ) : null}
        {related}
      </>
    );
  }
  // A custom record's steps are ticked in its own checklist, not read as text.
  const recordText = selected
    ? avalonSpaceRecordText(selected, kit.amount, { steps: !extras.record?.checklist })
    : "";
  const titleField =
    properties.find((field) => field.name === "title") ??
    properties.find((field) => field.name === "name");
  const first = titleField?.name;
  const title = kit.text(titleField, row.values[first ?? ""]) ?? row.key;
  return (
    <section
      className="flex flex-col gap-5"
      data-avalon-block={block.id}
      data-avalon-record={row.key}
    >
      <div className="flex flex-col gap-2">
        {row.sensitive === true ? (
          <div>
            <Badge variant="outline">{m(AVALON_SPACE_COPY.privateMark)}</Badge>
          </div>
        ) : null}
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {titleField?.writes === true && row.can.edit && kit.mayChange !== false ? (
              <span
                className={cn(QUIET_FIELD, "text-xl font-semibold tracking-tight [&_input]:h-10")}
              >
                <TextEditor
                  id={`${row.key}-${titleField.name}`}
                  label={titleField.label}
                  taskTitle={block.list === "work" && titleField.name === "title"}
                  value={title}
                  onSave={(next) =>
                    next.trim() === ""
                      ? Promise.resolve(false)
                      : kit.edit(block.list, row, { [titleField.name]: next.trim() })
                  }
                />
              </span>
            ) : (
              <h2 className="text-xl font-semibold tracking-tight text-foreground wrap-anywhere">
                {title}
              </h2>
            )}
          </div>
          {removal ? (
            <Button
              size="icon-xs"
              variant="ghost"
              className="mt-2"
              aria-label={`${m(AVALON_SPACE_COPY.remove)}: ${title}`}
              disabled={removal.removing}
              onClick={() => void removal.remove(title)}
            >
              <Trash2Icon />
            </Button>
          ) : null}
          {kit.close === undefined ? null : <CloseRecord kit={kit} />}
        </div>
      </div>
      {recordText && (
        <p className="whitespace-pre-wrap text-sm leading-relaxed wrap-anywhere">{recordText}</p>
      )}
      <RecordProperties
        kit={kit}
        list={block.list}
        row={row}
        fields={properties.filter((field) => field !== titleField)}
      />
      {related}
    </section>
  );
}

function CloseRecord(props: { readonly kit: Kit }) {
  return (
    <Button
      size="icon-sm"
      variant="ghost-muted"
      className="mt-1.5"
      aria-label={props.kit.m(AVALON_SPACE_COPY.close)}
      onClick={props.kit.close}
    >
      <XIcon />
    </Button>
  );
}

function ReadValue(props: {
  readonly kit: FieldKit;
  readonly row: AvalonSpaceRow;
  readonly field: AvalonSpaceField;
}) {
  if (props.field.kind === "link" && props.row.values[props.field.name])
    return (
      <SpaceLink kit={props.kit} field={props.field} value={props.row.values[props.field.name]} />
    );
  if (props.field.attachment && props.row.files?.[props.field.name]?.length)
    return <span className="wrap-anywhere">{props.row.files[props.field.name]?.join(", ")}</span>;
  const shown = (
    <FieldValue kit={props.kit} field={props.field} row={props.row} name={props.field.name} />
  );
  return props.kit.text(props.field, props.row.values[props.field.name]) === null ? (
    <NoValue label={props.kit.m(AVALON_SPACE_COPY.none)} />
  ) : (
    shown
  );
}

function FieldEditor(props: {
  readonly kit: FieldKit;
  readonly list: AvalonSpaceList;
  readonly row: AvalonSpaceRow;
  readonly field: AvalonSpaceField;
  readonly id: string;
}) {
  const { kit, row, field } = props;
  const [busy, setBusy] = useState(false);
  const current = row.values[field.name];
  const value = avalonSpaceDraft(field, current, kit.view.zone);
  const save = async (next: string) => {
    const values = avalonSpaceEdit(
      field,
      next,
      current && typeof current === "object" && "currency" in current
        ? current.currency
        : kit.currency,
    );
    if (!values) {
      toastAvalonDone("", AVALON_LISTS.entry.amountPlaceholder);
      return false;
    }
    setBusy(true);
    return kit.edit(props.list, row, values).finally(() => setBusy(false));
  };
  if (field.kind === "link" || field.attachment) {
    const held = field.attachment
      ? (row.files?.[field.name] ?? []).map((id) => ({ id, name: id }))
      : value
        ? [{ id: value, name: kit.text(field, current) ?? value }]
        : [];
    return (
      <SpacePicker
        kit={kit}
        field={field}
        disabled={busy}
        held={held}
        linked={current}
        onChange={(next) => {
          if (!field.attachment) return void save(next[0]?.id ?? "");
          setBusy(true);
          void kit.send
            .change({
              _tag: "edit",
              list: props.list,
              key: row.key,
              rev: row.rev,
              ...spaceFileEdit(
                field.name,
                next.map((one) => one.id),
              ),
            })
            .then((out) => {
              if (!out.ok) toastAvalonDone("", out.problem);
            })
            .finally(() => setBusy(false));
        }}
      />
    );
  }
  if (field.kind === "choice" || field.kind === "person") {
    const items =
      field.kind === "choice"
        ? (field.options ?? []).map((option) => ({ value: option.id, label: option.name }))
        : kit.view.people.map((one) => ({ value: one.id, label: one.name }));
    const picked = items.find((item) => item.value === value);
    return (
      <div className="-ms-2 w-[calc(100%+0.5rem)] min-w-0">
        <Select
          disabled={busy}
          value={value}
          onValueChange={(next) => void save(String(next ?? ""))}
        >
          <SelectTrigger id={props.id} variant="ghost" size="sm" className="w-auto max-w-full">
            <SelectValue>
              {picked === undefined ? (
                <span className="text-muted-foreground">{kit.m(AVALON_SPACE_COPY.none)}</span>
              ) : field.kind === "person" ? (
                <PersonValue id={picked.value} name={picked.label} className="text-foreground" />
              ) : (
                <ChoiceValue field={field} id={picked.value} name={picked.label} />
              )}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            {avalonSpaceClearable(props.list, field.name) ? (
              <SelectItem value="">{kit.m(AVALON_SPACE_COPY.none)}</SelectItem>
            ) : null}
            {items
              .filter(
                (item) =>
                  // Under a move rule the current status stays listed, so the picker shows it.
                  (row.can.states !== undefined && item.value === value) ||
                  avalonSpaceCanChoose(props.list, field.name, item.value, row),
              )
              .map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  {item.label}
                </SelectItem>
              ))}
          </SelectPopup>
        </Select>
      </div>
    );
  }
  return (
    <span
      className={cn(
        QUIET_FIELD,
        field.multiline === true &&
          "min-h-20 items-start border-border/70 bg-foreground/[0.025] py-1 dark:border-foreground/[0.08] dark:bg-black/25",
      )}
    >
      <TextEditor
        id={props.id}
        label={field.label}
        taskTitle={props.list === "work" && field.name === "title"}
        disabled={busy}
        placeholder={
          field.kind === "money"
            ? (kit.currency ?? AVALON_LISTS.entry.amountPlaceholder)
            : kit.m(AVALON_SPACE_COPY.empty)
        }
        value={value}
        date={field.kind === "date"}
        multiline={field.multiline === true}
        onSave={save}
      />
    </span>
  );
}

/** Saved when it loses focus, if it changed; Escape puts it back. */
function TextEditor(props: {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly date?: boolean;
  readonly disabled?: boolean;
  readonly multiline?: boolean;
  readonly placeholder?: string;
  readonly taskTitle?: boolean;
  readonly onSave: (next: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shared = {
    id: props.id,
    "aria-label": props.label,
    placeholder: props.placeholder,
    disabled: props.disabled,
    value: draft ?? props.value,
    onBlur: () => {
      if (draft === null || draft === props.value) {
        setDraft(null);
        return;
      }
      if (props.taskTitle && avalonWorkTitleTooLong(draft)) {
        toastAvalonDone("", AVALON_WORK_TITLE_TOO_LONG);
        return;
      }
      void props.onSave(draft).then((ok) => {
        if (ok) setDraft(null);
      });
    },
  };
  return props.multiline === true ? (
    <Textarea
      dir="auto"
      unstyled
      className="w-full"
      {...shared}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDraft(null);
      }}
    />
  ) : (
    <Input
      type={props.date ? "date" : "text"}
      dir="auto"
      unstyled
      className="w-full"
      {...shared}
      onChange={(event) => setDraft(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") setDraft(null);
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

export function RecordProperties(props: {
  readonly kit: FieldKit;
  readonly list: AvalonSpaceList;
  readonly row: AvalonSpaceRow;
  readonly fields: readonly AvalonSpaceField[];
}) {
  const { kit, list, row, fields } = props;
  return (
    <dl className="grid grid-cols-[min(34%,8rem)_minmax(0,1fr)] items-start gap-x-4 gap-y-1">
      {fields.map((field) => {
        const name = field.name;
        const id = `${row.key}-${name}`;
        // A status with no move left out of it reads as its value, not as a picker of one.
        const editable =
          kit.mayChange !== false &&
          field.writes &&
          row.can.edit &&
          !(name === "state" && row.can.states?.length === 0);
        return (
          <div
            key={name}
            className={cn(
              "contents",
              editable && field.kind === "link" && "max-sm:col-span-2 max-sm:block",
            )}
          >
            <dt className="flex min-h-9 items-center text-xs font-medium text-muted-foreground wrap-anywhere">
              <label htmlFor={editable ? id : undefined}>{field.label}</label>
            </dt>
            <dd className="flex min-h-9 min-w-0 items-center text-sm text-foreground">
              {editable ? (
                <FieldEditor kit={kit} list={list} row={row} field={field} id={id} />
              ) : (
                <ReadValue kit={kit} row={row} field={field} />
              )}
            </dd>
          </div>
        );
      })}
      {avalonSpaceRollups(row, kit.amount).map((one) => (
        <div className="contents" key={"rollup:" + one.key}>
          <dt className="py-2 text-xs font-medium text-muted-foreground wrap-anywhere">
            {one.label}
          </dt>
          <dd className="flex min-w-0 flex-wrap gap-x-3 py-2 text-sm tabular-nums">
            <span>
              {kit.m(AVALON_SPACE_COPY.count)}: {one.count}
            </span>
            {one.totals.map((total) => (
              <span className="font-medium wrap-anywhere" key={total}>
                {total}
              </span>
            ))}
          </dd>
        </div>
      ))}
    </dl>
  );
}
