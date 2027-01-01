import { avalonEngineToday } from "@t3tools/client-runtime/avalon/engine/cells";
import { AVALON_LISTS } from "@t3tools/client-runtime/avalon/avalonLists";
import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceClearable,
  avalonSpaceDraft,
  avalonSpaceEdit,
} from "@t3tools/client-runtime/avalon/avalonSpaceFields";
import {
  avalonSpaceCanChoose,
  type AvalonSpaceField,
  type AvalonSpaceList,
  type AvalonSpaceRow,
} from "@t3tools/contracts/avalonSpace";
import { useGT, useLocale } from "gt-react";
import { ArrowUpRightIcon } from "lucide-react";
import { useState, type KeyboardEvent } from "react";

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
import { useAvalonFormDiscard } from "../AvalonFormDiscard";
import { EngineDayField } from "../engine/EngineDayField";
import { toastAvalonDone } from "../avalonUndoToast";
import type { FieldKit } from "./kit";
import { ChoiceValue, FieldValue, NoValue, PersonValue } from "./values";

/**
 * A field that reads as its value until it is pointed at or focused, then shows it can be changed:
 * the record's properties are read far more often than they are edited.
 */
const QUIET_FIELD =
  "-ms-2 flex w-[calc(100%+0.5rem)] min-w-0 items-center rounded-md border border-transparent text-foreground transition-colors duration-150 motion-reduce:transition-none hover:bg-foreground/[0.04] has-focus-visible:border-ring has-focus-visible:bg-background has-focus-visible:ring-2 has-focus-visible:ring-ring/20 has-focus-visible:ring-inset [&_input]:px-2 [&_textarea]:px-2";

/** What a field names that can be opened: another record, or a number, address or website. */
export interface RecordLink {
  readonly text: string;
  readonly open?: (() => void) | undefined;
  readonly url?: string;
}
const LINK =
  "inline-flex min-h-9 cursor-pointer items-center rounded-sm text-start text-primary wrap-anywhere underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset dark:text-info-foreground";

function RecordLinks({ links }: { readonly links: ReadonlyArray<RecordLink> }) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3">
      {links.map(({ open, text, url }) =>
        url !== undefined ? (
          <a key={text} href={url} target="_blank" rel="noreferrer" className={LINK}>
            {text}
          </a>
        ) : open !== undefined ? (
          <button key={text} type="button" className={LINK} onClick={open}>
            {text}
          </button>
        ) : (
          <span key={text} className="wrap-anywhere">
            {text}
          </span>
        ),
      )}
    </span>
  );
}

function ReadValue(props: {
  readonly kit: FieldKit;
  readonly row: AvalonSpaceRow;
  readonly field: AvalonSpaceField;
  readonly links: ReadonlyArray<RecordLink>;
  /** Fills it in where it isn't typed in place. */
  readonly onForm: (() => void) | undefined;
}) {
  const gt = useGT();
  if (props.links.some((one) => one.open !== undefined || one.url !== undefined))
    return <RecordLinks links={props.links} />;
  const shown = (
    <FieldValue kit={props.kit} field={props.field} row={props.row} name={props.field.name} />
  );
  return props.kit.text(props.field, props.row.values[props.field.name]) === null ? (
    props.onForm === undefined ? (
      <NoValue label={props.kit.m(AVALON_SPACE_COPY.none)} />
    ) : (
      <Button
        size="xs"
        variant="ghost-muted"
        className="-ms-2"
        disabled={props.kit.mayChange === false}
        aria-label={gt`Add ${{ field: props.field.label }}`}
        onClick={props.onForm}
      >
        {gt`Add`}
      </Button>
    )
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
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  // Only a pick is held back while nothing can be saved: turning a text field off would drop its words.
  const paused = busy || kit.mayChange === false;
  const current = row.values[field.name];
  const value = avalonSpaceDraft(field, current, kit.view.zone, locale);
  const save = async (next: string, rev?: number) => {
    const values = avalonSpaceEdit(
      field,
      next,
      current && typeof current === "object" && "currency" in current
        ? current.currency
        : kit.currency,
      locale,
    );
    if (!values) {
      toastAvalonDone("", AVALON_LISTS.entry.amountPlaceholder);
      return false;
    }
    setBusy(true);
    return kit
      .edit(props.list, { ...row, rev: rev ?? row.rev }, values)
      .finally(() => setBusy(false));
  };
  if (field.kind === "choice" || field.kind === "person") {
    const items =
      field.kind === "choice"
        ? (field.options ?? []).map((option) => ({ value: option.id, label: option.name }))
        : kit.view.people.map((one) => ({ value: one.id, label: one.name }));
    const picked = items.find((item) => item.value === value);
    return (
      <div className="-ms-2 w-[calc(100%+0.5rem)] min-w-0">
        <Select
          disabled={paused}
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
  if (field.kind === "date")
    return (
      <div className="-ms-2 min-w-0">
        <EngineDayField
          control={{ id: props.id, variant: "ghost", size: "sm", disabled: paused }}
          today={avalonEngineToday({ ...kit.view, now: kit.now })}
          value={value}
          onChange={(next) => void save(next)}
        />
      </div>
    );
  return (
    <span
      className={cn(
        QUIET_FIELD,
        field.multiline === true &&
          "min-h-20 items-start border-border/70 bg-foreground/[0.025] py-1 dark:border-foreground/[0.08] dark:bg-black/25",
      )}
    >
      <TextEditor
        key={props.id}
        id={props.id}
        label={field.label}
        rev={row.rev}
        disabled={busy}
        placeholder={
          field.kind === "money"
            ? (kit.currency ?? AVALON_LISTS.entry.amountPlaceholder)
            : kit.m(AVALON_SPACE_COPY.empty)
        }
        value={value}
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
  readonly rev: number;
  readonly value: string;
  readonly disabled?: boolean;
  readonly multiline?: boolean;
  readonly placeholder?: string;
  readonly onSave: (next: string, rev: number) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState<{ readonly text: string; readonly rev: number } | null>(null);
  const typed = draft !== null && draft.text !== props.value;
  const discard = useAvalonFormDiscard(typed && props.disabled !== true, () => setDraft(null));
  const onEscape = (event: KeyboardEvent<HTMLElement>) => {
    // A dialog that just opened over the page takes this Escape, before it has the focus.
    if (event.currentTarget.closest("[data-base-ui-inert]") !== null) return;
    if (!typed) return setDraft(null);
    event.preventDefault();
    event.stopPropagation();
    discard.close();
  };
  const shared = {
    id: props.id,
    "aria-label": props.label,
    placeholder: props.placeholder,
    disabled: props.disabled,
    value: draft?.text ?? props.value,
    onBlur: () => {
      // The question takes the focus: what it asks about is not saved meanwhile.
      if (discard.asking) return;
      if (draft === null || draft.text === props.value) {
        setDraft(null);
        return;
      }
      void props.onSave(draft.text, draft.rev).then((ok) => {
        if (ok) setDraft(null);
      });
    },
  };
  const onChange = (text: string) => setDraft((held) => ({ text, rev: held?.rev ?? props.rev }));
  const field =
    props.multiline === true ? (
      <Textarea
        dir="auto"
        unstyled
        className="w-full"
        {...shared}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onEscape(event);
        }}
      />
    ) : (
      <Input
        type="text"
        dir="auto"
        unstyled
        className="w-full"
        {...shared}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") onEscape(event);
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    );
  return (
    <>
      {field}
      {discard.asking ? discard.ask : null}
    </>
  );
}

const NONE: ReadonlyArray<RecordLink> = [];
/** A record's fields, as quiet editors where this reader may change them. */
export function RecordProperties(props: {
  readonly kit: FieldKit;
  readonly list: AvalonSpaceList;
  readonly row: AvalonSpaceRow;
  readonly fields: readonly AvalonSpaceField[];
  readonly linksOf?: ((name: string) => ReadonlyArray<RecordLink>) | undefined;
  readonly onForm?: ((name: string) => (() => void) | undefined) | undefined;
}) {
  const { kit, list, row, fields } = props;
  return (
    <dl className="grid grid-cols-[min(34%,8rem)_minmax(0,1fr)] items-start gap-x-4 gap-y-1">
      {fields.map((field) => {
        const name = field.name;
        const links = props.linksOf?.(name) ?? NONE;
        const reach = links.length === 1 ? links[0]?.url : undefined;
        const id = `${row.key}-${name}`;
        // A status with no move left out of it reads as its value, not as a picker of one.
        const editable =
          field.writes && row.can.edit && !(name === "state" && row.can.states?.length === 0);
        return (
          <div key={name} className="contents">
            <dt className="flex min-h-9 items-center text-xs font-medium text-muted-foreground wrap-anywhere">
              <label id={`${id}-label`} htmlFor={editable ? id : undefined}>
                {field.label}
              </label>
            </dt>
            <dd className="flex min-h-9 min-w-0 items-center text-sm text-foreground">
              {editable ? (
                <>
                  <FieldEditor kit={kit} list={list} row={row} field={field} id={id} />
                  {reach === undefined ? null : (
                    <a
                      href={reach}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={links[0]!.text}
                      className="flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                    >
                      <ArrowUpRightIcon aria-hidden className="size-4" />
                    </a>
                  )}
                </>
              ) : (
                <ReadValue
                  kit={kit}
                  row={row}
                  field={field}
                  links={links}
                  onForm={props.onForm?.(name)}
                />
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
