import {
  KIN_SPACE_COPY,
  kinSpaceAmount,
  kinSpaceDay,
  kinSpaceListView,
  kinSpaceValueText,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  kinSpaceAggregate,
  kinSpaceValueKey,
  type KinRecordKey,
  type KinSpaceBlockSummary,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceOp,
  type KinSpaceRow,
  type KinSpaceSum,
  type KinSpaceValue,
  type KinSpaceValues,
  type KinSpaceView,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";

import { toastKinDone, toastKinUndo } from "../kinUndoToast";
import { useNowMinuteMs } from "../useKinClock";
import type { useKinSpaceSend } from "../useKinSpace";
import { useKinWorkDirectory, type KinWorkTarget } from "../useKinWork";

export const UNDO_FOR = 10_000;

export type Send = ReturnType<typeof useKinSpaceSend>;
type Messages = ReturnType<typeof useMessages>;

/** What every block is given: the space as this reader sees it, and the ways to change it. */
export interface Kit {
  /** The company the space is in, for the pieces the app draws itself (`slot`). */
  readonly target: KinWorkTarget;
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
  /** Closes the open record's page, where the kit draws one. */
  readonly close?: (() => void) | undefined;
  /** Whose deals the reader narrowed the space to, for now; null is everyone's they may see. */
  readonly owner: KinWorkPrincipal | null;
  readonly narrowTo: (owner: KinWorkPrincipal | null) => void;
}

type ShapeSent = Awaited<ReturnType<Send["shape"]>>;
/** Why a layout change didn't save, in the host's words, or null when it did. */
export const shapeProblem = (out: ShapeSent) =>
  !out.ok ? out.problem : out.value.ok ? null : (out.value.errors[0]?.message ?? null);

export function useKit(
  view: KinSpaceView,
  send: Send,
  open: KinWorkTarget & {
    readonly openKey: KinRecordKey | null;
    readonly onOpen: (to: { readonly page: string; readonly key: KinRecordKey } | null) => void;
    readonly owner: KinWorkPrincipal | null;
    readonly onOwner: (owner: KinWorkPrincipal | null) => void;
  },
): Omit<Kit, "param"> {
  const m = useMessages();
  const locale = useLocale();
  const now = useNowMinuteMs();
  const { names } = useKinWorkDirectory(
    { environmentId: open.environmentId, orgId: open.orgId },
    true,
  );
  const [sentRev, setSentRev] = useState(0);
  const day = (iso: string) => kinSpaceDay(iso, { zone: names.zone, locale, now });
  return {
    target: { environmentId: open.environmentId, orgId: open.orgId },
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
    owner: open.owner,
    narrowTo: open.onOwner,
  };
}

export const summaryOf = (kit: Kit, id: string): KinSpaceBlockSummary | undefined =>
  kit.view.summaries?.find((one) => one.id === id);

/** Formats server-computed sums as text, matching `sumText` for empty and hidden values. */
export function summarySumText(
  kit: Kit,
  sums: ReadonlyArray<KinSpaceSum> | undefined,
  options: {
    readonly count: number;
    readonly unseen?: boolean;
    readonly zeroIn?: string | null;
  },
): string | null {
  if (sums === undefined) return null;
  if (options.count === 0)
    return options.zeroIn === undefined || options.zeroIn === null
      ? null
      : kit.amount(0, options.zeroIn);
  if (options.unseen === true) return null;
  return sums.map((one) => kit.amount(one.amount, one.currency)).join(" + ");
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

export const fieldsOf = (kit: Kit, list: KinSpaceList) => kinSpaceListView(kit.view, list).fields;
