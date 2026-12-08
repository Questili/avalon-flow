import {
  KIN_SPACE_COPY,
  kinSpaceAmount,
  kinSpaceListView,
  kinSpaceValueText,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  formatKinWhen,
  kinSpaceAggregate,
  kinSpaceValueKey,
  type KinRecordKey,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceOp,
  type KinSpaceRow,
  type KinSpaceValue,
  type KinSpaceValues,
  type KinSpaceView,
} from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { toastKinDone, toastKinUndo } from "../kinUndoToast";
import { useNowMinuteMs } from "../useKinClock";
import type { useKinSpaceSend } from "../useKinSpace";

export const UNDO_FOR = 10_000;

export type Send = ReturnType<typeof useKinSpaceSend>;
type Messages = ReturnType<typeof useMessages>;

/** What every block is given: the space as this reader sees it, and the ways to change it. */
export interface Kit {
  readonly view: KinSpaceView;
  readonly m: Messages;
  readonly text: (
    field: KinSpaceField | undefined,
    value: KinSpaceValue | undefined,
  ) => string | null;
  readonly amount: (amount: number, currency: string | null) => string;
  readonly now: number;
  /** The open page's record, for `$param.key`. */
  readonly param: string | undefined;
  /** The definition is being saved; changing it waits for it to come back. */
  readonly settling: boolean;
  readonly reshape: (op: KinSpaceOp | null) => void;
  readonly edit: (list: KinSpaceList, row: KinSpaceRow, values: KinSpaceValues) => Promise<boolean>;
  readonly send: Send;
  readonly openKey: KinRecordKey | null;
  readonly open: (page: string, key: KinRecordKey) => void;
}

type ShapeSent = Awaited<ReturnType<Send["shape"]>>;
/** Why a layout change didn't save, in the host's words, or null when it did. */
export const shapeProblem = (out: ShapeSent) =>
  !out.ok ? out.problem : out.value.ok ? null : (out.value.errors[0]?.message ?? null);

export function useKit(
  view: KinSpaceView,
  send: Send,
  open: {
    readonly openKey: KinRecordKey | null;
    readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
  },
): Omit<Kit, "param"> {
  const m = useMessages();
  const locale = useLocale();
  const now = useNowMinuteMs();
  const [sentRev, setSentRev] = useState(0);
  const day = (iso: string) => formatKinWhen(Date.parse(iso), "dateYear", { locale });
  return {
    view,
    m,
    now,
    send,
    text: (field, value) => kinSpaceValueText(view, field, value, { day, locale }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, locale),
    settling: sentRev > view.rev,
    reshape: (op) => {
      if (op === null) return;
      void send.shape({ rev: Math.max(view.rev, sentRev), ops: [op] }).then((out) => {
        const problem = shapeProblem(out);
        if (problem !== null || !out.ok || !out.value.ok) {
          toastKinDone("", problem);
          return;
        }
        setSentRev(out.value.rev);
        toastKinUndo({
          title: m(KIN_SPACE_COPY.changed),
          timeout: UNDO_FOR,
          undone: m(KIN_SPACE_COPY.undone),
          undo: async () => {
            const back = await send.shape({ undo: true });
            if (back.ok && back.value.ok) setSentRev(back.value.rev);
            return shapeProblem(back);
          },
        });
      });
    },
    edit: async (list, row, values) => {
      const out = await send.change({ _tag: "edit", list, key: row.key, rev: row.rev, values });
      if (!out.ok) toastKinDone("", out.problem);
      return out.ok;
    },
    openKey: open.openKey,
    open: (page, key) => open.onOpen({ page, key }),
  };
}

/** Whether this reader is sent the list at all. */
export const reads = (kit: Kit, list: KinSpaceList) =>
  kit.view.lists.some((one) => one.list === list);

/** One way to name a group: a choice's name, a person's, or none. */
export const groupName = (kit: Kit, field: KinSpaceField | undefined, value: string | null) =>
  kit.text(field, value) ?? kit.m(KIN_SPACE_COPY.none);

/**
 * A sum of rows as text. Values this reader can't see add up to nothing shown, never a 0; a group
 * with no records at all is the block's currency's zero, when the block has one currency.
 */
export function sumText(
  kit: Kit,
  field: string | undefined,
  rows: ReadonlyArray<KinSpaceRow>,
  zeroIn?: string | null,
): string | null {
  if (field === undefined) return null;
  if (rows.length === 0)
    return zeroIn === undefined || zeroIn === null ? null : kit.amount(0, zeroIn);
  if (rows.every((row) => kinSpaceValueKey(row.values[field]) === null)) return null;
  return kinSpaceAggregate({ op: "sum", field }, rows)
    .map((one) => kit.amount(one.amount, one.currency))
    .join(" + ");
}

/** The one currency a money field's values share across rows, for a group's zero. */
export function oneCurrency(field: string | undefined, rows: ReadonlyArray<KinSpaceRow>) {
  if (field === undefined) return null;
  const seen = new Set<string>();
  for (const row of rows) {
    const value = row.values[field];
    if (value !== null && typeof value === "object" && "currency" in value)
      seen.add(value.currency);
  }
  return seen.size === 1 ? [...seen][0]! : null;
}

export const fieldsOf = (kit: Kit, list: KinSpaceList) => kinSpaceListView(kit.view, list).fields;
