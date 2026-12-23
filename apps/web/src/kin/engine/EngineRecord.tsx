import { kinCellReach } from "@t3tools/client-runtime/kin/engine/cells";
import {
  kinCellCommand,
  kinRowCurrency,
  kinTextsDraft,
} from "@t3tools/client-runtime/kin/engine/forms";
import { kinMoneyDraft } from "@t3tools/client-runtime/kin/kinLists";
import type { KinRecordLook } from "@t3tools/client-runtime/kin/engine/spaceLook";
import type { KinEngineCell, KinSpaceRow, KinSpaceValue } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "../../components/ui/button";

import { RecordProperties } from "../space/RecordProperties";
import { SpaceHeading } from "../space/surfaces";
import { ENGINE_LIST, engineField, type useEngineKit } from "./engineDrawn";
import { EngineFileRow } from "./EngineFileRow";
import { EngineFiles, engineFileStray } from "./EngineFiles";
import { EngineHistory } from "./EngineHistory";
import type { EngineHost } from "./engineHost";
import type { EngineActs } from "./useEngineActs";
import { toastKinDone } from "../kinUndoToast";

const mapUrl = (query: string) => `https://www.google.com/maps/search/?api=1&query=${query}`;

type Field = KinRecordLook["fields"][number];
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

const valueOf = (field: Field, raw: KinEngineCell | undefined): KinSpaceValue => {
  if (raw === null || raw === undefined || field.text === null) return null;
  if (typeof raw !== "object")
    return typeof raw === "boolean" ? field.text : inPlace(field) ? String(raw) : raw;
  if (raw._tag === "money" && raw.amounts.length === 1 && raw.amounts[0] !== undefined)
    return raw.amounts[0];
  if (raw._tag === "texts") return kinTextsDraft(raw.texts);
  if (raw._tag === "people" && isOnePerson(field)) return raw.who[0]?.id ?? null;
  if (raw._tag === "links" && raw.to.length === 1) {
    const one = raw.to[0];
    return one === undefined || one.id === null ? field.text : { key: one.id, title: one.title };
  }
  return field.text;
};

/** The record's files, each opened, added and taken off where it stands. */
function EngineRecordFiles(props: {
  readonly look: KinRecordLook;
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
                    const made = kinCellCommand(look.row, column, next, { m });
                    if (!made.ok || made.command === null) return made.ok;
                    return acts.send([made.command], look.row, undefined, made.uploads);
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
  readonly look: KinRecordLook;
  /** The page's own place in the changes. */
  readonly seq: number;
  /** This person may change this record; which fields, each column says. */
  readonly edits: boolean;
  readonly host: EngineHost;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
}) {
  const { look, host, acts } = props;
  const gt = useGT();
  const m = useMessages();
  const [all, setAll] = useState(false);
  const every = [...look.fields, ...look.folded];
  const plain = (some: ReadonlyArray<Field>) =>
    some.filter((one) => one.column.type._tag !== "file");
  const shown = plain(all ? every : look.fields);
  const mayEdit = props.edits && host.online && host.may;
  const kit = props.kit(every.map((one) => [one, look.row.cells[one.name]] as const));
  const linksOf = (name: string) => {
    const cell = look.row.cells[name];
    if (cell !== null && typeof cell === "object" && cell._tag === "links")
      return cell.to.map(({ id, title }) => ({
        text: title,
        open: id === null ? undefined : () => host.open({ id, kind: id.split(":")[0]! }),
      }));
    const role = every.find((one) => one.name === name)?.role;
    return role === undefined ? [] : kinCellReach(role, cell, mapUrl);
  };
  const row: KinSpaceRow = {
    key: look.row.id,
    rev: look.row.rev,
    values: Object.fromEntries(
      every.map((one) => [one.name, valueOf(one, look.row.cells[one.name])]),
    ),
    can: { edit: mayEdit && acts.busy === null, remove: false },
  };
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2" data-kin-block={look.id}>
        <SpaceHeading title={gt`Details`} />
        <RecordProperties
          kit={{
            ...kit,
            edit: async (_list, _row, values) => {
              const [name, next] = Object.entries(values)[0] ?? [];
              const field = every.find((one) => one.name === name);
              if (field === undefined) return false;
              const typed =
                next !== null && typeof next === "object" && "minor" in next
                  ? kinMoneyDraft(next, "")
                  : String(next ?? "");
              const draft =
                field.column.type._tag === "person"
                  ? typed === ""
                    ? []
                    : [{ id: typed, text: typed }]
                  : typed;
              const made = kinCellCommand(look.row, field.column, draft, {
                currency: kinRowCurrency(look.row) ?? host.currency,
                m,
              });
              if (!made.ok) {
                toastKinDone("", made.problems[field.name] ?? null);
                return false;
              }
              return made.command === null || acts.send([made.command], look.row);
            },
          }}
          list={ENGINE_LIST}
          row={row}
          linksOf={linksOf}
          fields={shown.map((one) => ({
            ...engineField(one.column),
            ...(one.column.type._tag === "link" && !one.column.type.many
              ? { kind: "link" as const }
              : {}),
            writes: inPlace(one),
          }))}
        />
        <EngineRecordFiles look={look} host={host} acts={acts} mayEdit={mayEdit} />
        {plain(look.folded).length > 0 ? (
          <Button
            size="xs"
            variant="ghost-muted"
            className="-ms-2 self-start"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? <ChevronUpIcon /> : <ChevronDownIcon />}
            {all ? gt`Fewer details` : gt`More details`}
          </Button>
        ) : null}
      </section>
      {host.made === true ? null : (
        <EngineHistory recordId={look.row.id} seq={props.seq} host={host} />
      )}
    </div>
  );
}
