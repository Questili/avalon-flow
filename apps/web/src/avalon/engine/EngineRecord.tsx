import { avalonCellReach } from "@t3tools/client-runtime/avalon/engine/cells";
import {
  avalonCellCommand,
  avalonRowCurrency,
  avalonTextsDraft,
} from "@t3tools/client-runtime/avalon/engine/forms";
import { avalonMoneyDraft } from "@t3tools/client-runtime/avalon/avalonLists";
import {
  avalonDetailsCopy,
  type AvalonRecordLook,
} from "@t3tools/client-runtime/avalon/engine/spaceLook";
import { formatAvalonMoney } from "@t3tools/contracts/avalonCurrency";
import type { AvalonEngineCell, AvalonEngineDoable } from "@t3tools/contracts/avalonEngine";
import type { AvalonSpaceRow, AvalonSpaceValue } from "@t3tools/contracts/avalonSpace";
import { useGT, useLocale, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";

import { RecordProperties } from "../space/RecordProperties";
import { ENGINE_LIST, engineField, type useEngineKit } from "./engineDrawn";
import { EngineFileRow } from "./EngineFileRow";
import { EngineFiles, engineFileStray } from "./EngineFiles";
import type { EngineHost } from "./engineHost";
import type { EngineActs } from "./useEngineActs";
import { toastAvalonDone } from "../avalonUndoToast";
import { useAvalonCountryNeeded } from "../useAvalonCompany";

const mapUrl = (query: string) => `https://www.google.com/maps/search/?api=1&query=${query}`;

type Field = AvalonRecordLook["fields"][number];
/** Typed in place: one plain value. Links, files, times and several people go through the form. */
const inPlace = ({ column }: Field) => {
  const { type } = column;
  return (
    column.editable &&
    !column.worked &&
    (type._tag === "text" ||
      type._tag === "number" ||
      type._tag === "money" ||
      type._tag === "choice" ||
      (type._tag === "date" && !type.time) ||
      (type._tag === "person" && !type.many))
  );
};

const isOnePerson = ({ column: { type } }: Field) => type._tag === "person" && !type.many;

const valueOf = (field: Field, raw: AvalonEngineCell | undefined): AvalonSpaceValue => {
  if (raw === null || raw === undefined || field.text === null) return null;
  if (typeof raw !== "object")
    return typeof raw === "boolean" ? field.text : inPlace(field) ? String(raw) : raw;
  if (raw._tag === "money" && raw.amounts.length === 1 && raw.amounts[0] !== undefined)
    return raw.amounts[0];
  if (raw._tag === "texts") return avalonTextsDraft(raw.texts);
  if (raw._tag === "people" && isOnePerson(field)) return raw.who[0]?.id ?? null;
  if (raw._tag === "links" && raw.to.length === 1) {
    const one = raw.to[0];
    return one === undefined || one.id === null ? field.text : { key: one.id, title: one.title };
  }
  return field.text;
};

/** The record's files, each opened, added and taken off where it stands. */
function EngineRecordFiles(props: {
  readonly look: AvalonRecordLook;
  readonly host: EngineHost;
  readonly acts: EngineActs;
  readonly mayEdit: boolean;
}) {
  const { look, host, acts, mayEdit } = props;
  const m = useMessages();
  const id = useId();
  const changes = ({ column }: Field) => mayEdit && column.editable && !column.worked;
  // Never folded away: a file dropped anywhere on the page needs its field there.
  const files = [...look.fields, ...look.folded].filter(
    (one) => one.column.type._tag === "file" && (one.text !== null || changes(one)),
  );
  if (files.length === 0) return null;
  const open = files.filter(changes);
  return (
    <dl className="grid grid-cols-[min(34%,8rem)_minmax(0,1fr)] items-start gap-x-4 gap-y-1">
      {files.map((field) => {
        const { column, name, parts } = field;
        return (
          <div key={name} className="contents">
            <dt
              id={`${id}-${name}`}
              className="flex min-h-11 items-center text-xs font-medium text-muted-foreground wrap-anywhere"
            >
              {field.label}
            </dt>
            <dd className="flex min-h-11 min-w-0 items-center">
              {changes(field) ? (
                <EngineFiles
                  target={host.target}
                  label={field.label}
                  labelledBy={`${id}-${name}`}
                  held={parts}
                  many={column.type._tag === "file" && column.type.many}
                  disabled={acts.busy !== null}
                  stray={engineFileStray(open.indexOf(field), open.length)}
                  onChange={async (next) => {
                    const made = avalonCellCommand(look.row, column, next, { m });
                    if (!made.ok || made.command === null) return made.ok;
                    return acts.send([made.command], look.row, {
                      uploads: made.uploads,
                      typed: { [column.name]: next },
                    });
                  }}
                />
              ) : (
                <ul className="flex w-full min-w-0 flex-col">
                  {parts.map((part) => (
                    <EngineFileRow
                      key={part.id ?? part.text}
                      target={host.target}
                      part={part}
                      sample={host.made === true}
                    />
                  ))}
                </ul>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/** The record's own fields, read as values and changed where they stand. */
export function EngineRecordFields(props: {
  readonly look: AvalonRecordLook;
  /** How this person changes this record, when they may; which fields, each column says. */
  readonly edit: AvalonEngineDoable | undefined;
  readonly host: EngineHost;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
}) {
  const { look, host, acts } = props;
  const locale = useLocale();
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const every = [...look.fields, ...look.folded];
  const plain = (some: ReadonlyArray<Field>) =>
    some.filter((one) => one.column.type._tag !== "file");
  // Never by what comes and goes, such as the connection or a save: the fields hold what is typed.
  const mayEdit = props.edit !== undefined && host.may;
  const countryNeeded = useAvalonCountryNeeded(host.target);
  // Only what they could fill in, or read, is worth a tap.
  const folded = plain(look.folded).filter(
    (one) => one.text !== null || (mayEdit && one.column.editable),
  );
  const shown = plain(all ? [...look.fields, ...folded] : look.fields);
  const { edit } = props;
  /** The form of one field that isn't typed in place, such as a link. */
  const formFor = (name: string) => {
    const ask = edit?.asks.filter((one) => one.name === name) ?? [];
    return edit === undefined || ask.length === 0
      ? undefined
      : () => void acts.run({ ...edit, asks: ask }, look.row);
  };
  const kit = props.kit(every.map((one) => [one, look.row.cells[one.name]] as const));
  const linksOf = (name: string) => {
    const cell = look.row.cells[name];
    if (cell !== null && typeof cell === "object" && cell._tag === "links")
      return cell.to.map(({ id, title }) => ({
        text: title,
        open: id === null ? undefined : () => host.open({ id, kind: id.split(":")[0]! }),
      }));
    const role = every.find((one) => one.name === name)?.role;
    return role === undefined ? [] : avalonCellReach(role, cell, mapUrl);
  };
  const row: AvalonSpaceRow = {
    key: look.row.id,
    rev: look.row.rev,
    values: Object.fromEntries(
      every.map((one) => [one.name, valueOf(one, look.row.cells[one.name])]),
    ),
    can: { edit: mayEdit, remove: false },
  };
  if (
    shown.length === 0 &&
    folded.length === 0 &&
    !every.some(({ column }) => column.type._tag === "file")
  )
    return null;
  return (
    <section aria-label={gt`Details`} className="flex flex-col gap-2" data-avalon-block={look.id}>
      <RecordProperties
        kit={{
          ...kit,
          edit: async (_list, edited, values) => {
            const [name, next] = Object.entries(values)[0] ?? [];
            const field = every.find((one) => one.name === name);
            if (field === undefined) return false;
            const money =
              next !== null && typeof next === "object" && "minor" in next ? next : undefined;
            const typed = money ? avalonMoneyDraft(money, "") : String(next ?? "");
            const draft =
              field.column.type._tag === "person"
                ? typed === ""
                  ? []
                  : [{ id: typed, text: typed }]
                : typed;
            const at = { ...look.row, rev: edited.rev };
            const made = avalonCellCommand(at, field.column, draft, {
              currency: avalonRowCurrency(look.row) ?? host.currency,
              ...(money || typeof next === "number" ? { decimalMark: "." as const } : { locale }),
              m,
            });
            if (!made.ok) {
              toastAvalonDone("", made.problems[field.name] ?? null);
              return false;
            }
            return (
              made.command === null ||
              acts.send([made.command], at, {
                typed: {
                  [field.name]: money
                    ? formatAvalonMoney(money.minor, money.currency, { locale })
                    : draft,
                },
              })
            );
          },
        }}
        list={ENGINE_LIST}
        row={row}
        linksOf={linksOf}
        onForm={edit === undefined || !mayEdit ? undefined : formFor}
        fields={shown.map((one) => ({
          ...engineField(one.column),
          ...(one.column.type._tag === "link" && !one.column.type.many
            ? { kind: "link" as const }
            : {}),
          // Its form asks for the country, without which an amount is in nothing.
          writes: inPlace(one) && !(countryNeeded && one.column.type._tag === "money"),
        }))}
      />
      <EngineRecordFiles look={look} host={host} acts={acts} mayEdit={mayEdit && host.online} />
      {folded.length > 0 ? (
        <Button
          size="xs"
          variant="ghost-muted"
          className="-ms-2 self-start"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? <ChevronUpIcon /> : <ChevronDownIcon />}
          {all ? gt`Fewer details` : m(avalonDetailsCopy(look, mayEdit))}
        </Button>
      ) : null}
    </section>
  );
}
