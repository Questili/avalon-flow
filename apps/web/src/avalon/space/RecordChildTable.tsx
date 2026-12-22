import { AVALON_SPACE_COPY } from "@t3tools/client-runtime/avalon/avalonSpace";
import {
  avalonSpaceChildFields,
  avalonSpaceChildRowCan,
  avalonSpaceDraftRow,
  type AvalonSpaceChildTable,
} from "@t3tools/client-runtime/avalon/avalonSpaceChildren";
import { avalonSpaceLinkBlock } from "@t3tools/client-runtime/avalon/avalonSpaceRowOpen";
import { AVALON_UI_COPY } from "@t3tools/client-runtime/avalon/avalonUiRuntime";
import {
  useAvalonSpaceChildTable,
  type AvalonSpaceChildTableState,
} from "@t3tools/client-runtime/avalon/react/avalonSpaceChildren";
import type {
  AvalonRecordKey,
  AvalonSpaceField,
  AvalonSpaceRow,
  AvalonSpaceValues,
} from "@t3tools/contracts";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useRef, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { avalonHookApp } from "../avalonHookApp";
import type { Kit } from "./kit";
import { nameOf } from "./listParts";
import { ListTable } from "./ListTable";
import { RecordProperties } from "./RecordBlock";
import { SpaceHeading, SpaceNote, SpaceSurface } from "./surfaces";
import { useSpaceRowOpener } from "./useSpaceRowOpener";

/**
 * An opened record's child table. Read-only where the host offers no change; otherwise each row
 * can be edited in place or taken off, a new one added under the table, and long tables paged.
 */
export function RecordChildTable({ kit, table }: { kit: Kit; table: AvalonSpaceChildTable }) {
  const { list, fields, label } = table;
  const parentKey = kit.openKey;
  const link = avalonSpaceLinkBlock(kit.view.body, list);
  const opener = useSpaceRowOpener(kit, link);
  const child = useAvalonSpaceChildTable(
    avalonHookApp,
    {
      environmentId: kit.target.environmentId,
      orgId: kit.target.orgId,
      space: kit.view.space,
      parentKey: parentKey ?? ("" as AvalonRecordKey),
    },
    table,
    kit.m,
  );
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<AvalonSpaceRow | null>(null);
  const { rows, total } = child.state;
  const writable = avalonSpaceChildFields(kit.view, table, child.state.editable);
  const block = {
    ...link,
    id: table.via,
    type: "list" as const,
    layout: "table" as const,
    columns: fields.map((field) => field.name),
  };
  const drawn = {
    kit,
    block,
    list,
    fields,
    groups: [{ value: null, rows }],
    sum: () => null,
    opener,
  };
  const edited = rows.find((row) => row.key === editing);
  const rowName = (row: AvalonSpaceRow) => nameOf(drawn, row);
  const rowEnd =
    (child.can.edit && writable.length > 0) || child.can.remove
      ? (row: AvalonSpaceRow) => {
          const can = avalonSpaceChildRowCan(child.can, row);
          return (
            <span className="inline-flex gap-0.5">
              {can.edit && writable.length > 0 ? (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={kit.m(AVALON_SPACE_COPY.editRow) + ": " + rowName(row)}
                  aria-pressed={editing === row.key}
                  disabled={child.busy !== null}
                  onClick={() => {
                    setAdding(false);
                    setEditing(editing === row.key ? null : row.key);
                  }}
                >
                  <PencilIcon />
                </Button>
              ) : null}
              {can.remove ? (
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={kit.m(AVALON_SPACE_COPY.removeRow) + ": " + rowName(row)}
                  disabled={child.busy !== null}
                  onClick={() => setRemoving(row)}
                >
                  <Trash2Icon className="text-destructive-foreground" />
                </Button>
              ) : null}
            </span>
          );
        }
      : undefined;
  return (
    <section aria-label={label} className="min-w-0 space-y-2">
      <SpaceHeading
        title={label}
        count={total}
        aside={
          child.can.add && writable.length > 0 && !adding ? (
            <Button
              size="icon-xs"
              variant="outline"
              aria-label={kit.m(AVALON_SPACE_COPY.addRow)}
              disabled={child.busy !== null}
              onClick={() => {
                setEditing(null);
                setAdding(true);
              }}
            >
              <PlusIcon />
            </Button>
          ) : total > rows.length ? (
            rows.length + " / " + total
          ) : null
        }
      />
      {rows.length ? (
        <ListTable inline {...drawn} rowEnd={rowEnd} />
      ) : (
        <SpaceNote>{kit.m(AVALON_SPACE_COPY.nothing)}</SpaceNote>
      )}
      {edited && avalonSpaceChildRowCan(child.can, edited).edit ? (
        <ChildRowForm
          kit={kit}
          child={child}
          list={list}
          fields={writable}
          title={kit.m(AVALON_SPACE_COPY.editRow) + ": " + rowName(edited)}
          row={edited}
          onDone={() => setEditing(null)}
        />
      ) : null}
      {adding && child.can.add ? (
        <ChildRowForm
          kit={kit}
          child={child}
          list={list}
          fields={writable}
          title={kit.m(AVALON_SPACE_COPY.addRow)}
          row={null}
          onDone={() => setAdding(false)}
        />
      ) : null}
      {child.problem ? (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive-foreground">
            {child.problem.text}
          </p>
          {child.problem.changed ? (
            <Button
              size="xs"
              variant="outline"
              disabled={child.busy !== null}
              onClick={() => void child.reload()}
            >
              {kit.m(AVALON_SPACE_COPY.reload)}
            </Button>
          ) : null}
        </div>
      ) : null}
      {child.hasMore ? (
        <div className="flex items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={child.loading || child.busy !== null}
            onClick={() => void child.loadMore()}
          >
            {kit.m(child.loading ? AVALON_UI_COPY.loading : AVALON_SPACE_COPY.loadMore)}
          </Button>
          <span className="text-xs text-muted-foreground tabular-nums">
            {rows.length + " / " + total}
          </span>
        </div>
      ) : null}
      {removing &&
      rows.some((r) => r.key === removing.key && avalonSpaceChildRowCan(child.can, r).remove) ? (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open && child.busy === null) setRemoving(null);
          }}
        >
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {kit.m(AVALON_SPACE_COPY.removeRow) + ": " + rowName(removing)}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {kit.m(AVALON_SPACE_COPY.removeRowConfirm)}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button variant="outline" disabled={child.busy !== null} />}
              >
                {kit.m(AVALON_SPACE_COPY.cancel)}
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={child.busy !== null}
                onClick={() => {
                  const row = removing;
                  void child.remove(row).then((problem) => {
                    setRemoving(null);
                    if (problem === null && editing === row.key) setEditing(null);
                  });
                }}
              >
                {child.busy === removing.key
                  ? kit.m(AVALON_UI_COPY.loading)
                  : kit.m(AVALON_SPACE_COPY.remove)}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      ) : null}
    </section>
  );
}

/**
 * One child row's fields, drawn by the record's own editors. Editing an existing row saves each
 * field as it is left; a new row is held here until Add row sends it whole.
 */
function ChildRowForm(props: {
  readonly kit: Kit;
  readonly child: AvalonSpaceChildTableState;
  readonly list: AvalonSpaceChildTable["list"];
  readonly fields: ReadonlyArray<AvalonSpaceField>;
  readonly title: string;
  readonly row: AvalonSpaceRow | null;
  readonly onDone: () => void;
}) {
  const { kit, child, row } = props;
  const [draft, setDraft] = useState<AvalonSpaceValues>({});
  const held = useRef<AvalonSpaceValues>({});
  const fieldKit = {
    ...kit,
    mayChange: true,
    edit: async (_list: unknown, _row: unknown, values: AvalonSpaceValues) => {
      if (row) return (await child.edit(row, values)) === null;
      held.current = { ...held.current, ...values };
      setDraft(held.current);
      return true;
    },
  };
  return (
    <SpaceSurface className="flex flex-col gap-3 p-3">
      <h3 className="text-sm font-medium wrap-anywhere">{props.title}</h3>
      <RecordProperties
        kit={fieldKit}
        list={props.list}
        row={row ?? avalonSpaceDraftRow(draft)}
        fields={props.fields}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {row ? (
          <Button size="sm" variant="outline" onClick={props.onDone}>
            {kit.m(AVALON_SPACE_COPY.doneEditing)}
          </Button>
        ) : (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={child.busy === "add"}
              onClick={props.onDone}
            >
              {kit.m(AVALON_SPACE_COPY.cancel)}
            </Button>
            <Button
              size="sm"
              disabled={child.busy !== null}
              onClick={() =>
                void child.add(held.current).then((problem) => {
                  if (problem === null) props.onDone();
                })
              }
            >
              {child.busy === "add"
                ? kit.m(AVALON_UI_COPY.loading)
                : kit.m(AVALON_SPACE_COPY.addRowSave)}
            </Button>
          </>
        )}
      </div>
    </SpaceSurface>
  );
}
