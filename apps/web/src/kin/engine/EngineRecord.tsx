import type { KinPageLook, KinRecordLook } from "@t3tools/client-runtime/kin/engine/spaceLook";
import type { KinEngineCell, KinEngineRow, KinSpaceRow, KinSpaceValue } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { RecordProperties } from "../space/RecordBlock";
import { ENGINE_LIST, engineField, type useEngineKit } from "./engineDrawn";
import type { EngineHost } from "./engineHost";
import { engineSent } from "./engineFields";
import type { EngineActs } from "./useEngineActs";
import { toastKinDone } from "../kinUndoToast";
import { KIN_LISTS } from "@t3tools/client-runtime/kin/kinLists";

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

const valueOf = (field: Field, raw: KinEngineCell | undefined): KinSpaceValue => {
  if (raw === null || raw === undefined || field.text === null) return null;
  if (typeof raw !== "object")
    return typeof raw === "boolean" ? field.text : inPlace(field) ? String(raw) : raw;
  if (raw._tag === "money" && raw.amounts.length === 1 && raw.amounts[0] !== undefined)
    return raw.amounts[0];
  if (raw._tag === "people" && raw.who.length === 1) return raw.who[0]?.id ?? null;
  if (raw._tag === "links" && raw.to.length === 1) {
    const one = raw.to[0];
    return one === undefined || one.id === null
      ? field.text
      : { key: one.id, title: one.title };
  }
  return field.text;
};

/** The record's own fields, read as values and changed where they stand. */
export function EngineRecordFields(props: {
  readonly look: KinRecordLook;
  readonly host: EngineHost;
  readonly kit: ReturnType<typeof useEngineKit>;
  readonly acts: EngineActs;
}) {
  const { look, host, acts } = props;
  const mayEdit = look.row.can.includes("edit") && host.online;
  const kit = props.kit(look.fields.map((one) => [one, look.row.cells[one.name]] as const));
  const row: KinSpaceRow = {
    key: look.row.id,
    rev: look.row.rev,
    values: Object.fromEntries(
      look.fields.map((one) => [one.name, valueOf(one, look.row.cells[one.name])]),
    ),
    can: { edit: mayEdit && acts.busy === null, remove: false },
  };
  return (
    <section data-kin-block={look.id}>
      <RecordProperties
        kit={{
          ...kit,
          edit: async (_list, _row, values) => {
            const [name, next] = Object.entries(values)[0] ?? [];
            const field = look.fields.find((one) => one.name === name);
            if (field === undefined) return false;
            const { column } = field;
            const { type } = column;
            if (next === null || next === undefined || next === "")
              return acts.edit(look.row, { [column.name]: null });
            if (typeof next === "object" && "minor" in next && next.currency !== host.currency) {
              toastKinDone("", KIN_LISTS.entry.amountPlaceholder);
              return false;
            }
            if (typeof next === "object")
              return "minor" in next ? acts.edit(look.row, { [column.name]: next.minor }) : false;
            if (type._tag !== "number") return acts.edit(look.row, { [column.name]: next });
            const sent = engineSent(
              { name: column.name, label: column.label, type, need: false },
              { text: String(next), held: [] },
              host.currency,
            );
            return "value" in sent ? acts.edit(look.row, { [column.name]: sent.value }) : false;
          },
        }}
        list={ENGINE_LIST}
        row={row}
        fields={look.fields.map((one) => ({
          ...engineField(one.column),
          ...(one.column.type._tag === "link" && !one.column.type.many
            ? { kind: "link" as const }
            : {}),
          writes: inPlace(one),
        }))}
      />
    </section>
  );
}

/** A record's title, for its page: what the page is about, or "No name yet". */
export function useRecordTitle(look: KinPageLook, row: KinEngineRow | undefined) {
  const gt = useGT();
  return row?.title.trim() || look.title || gt`No name yet`;
}
