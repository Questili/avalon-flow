import {
  KIN_SPACE_COPY,
  kinSpaceAmount,
  kinSpaceDay,
  kinSpaceValueText,
} from "@t3tools/client-runtime/kin/kinSpace";
import {
  type KinRecordKey,
  type KinSpaceField,
  type KinSpaceList,
  type KinSpaceOp,
  type KinSpaceRow,
  type KinSpaceValue,
  type KinSpaceValues,
  type KinSpaceView,
  type KinWorkPrincipal,
} from "@t3tools/contracts";
import { useLocale, useMessages } from "gt-react";
import { useState } from "react";
import { kinHostNowMs } from "@t3tools/client-runtime/kin/kinNow";

import { useAtomValue } from "@effect/atom-react";
import { kinClient } from "../kinClient";
import { useKinHomeCurrency } from "../useKinMoney";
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
  readonly currency?: string | undefined;
  readonly mayChange?: boolean;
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
  readonly dealFilters?: boolean;
  /** Narrow pages put the lists' controls in one header popup, not a toolbar before each list. */
  readonly listTools?: {
    readonly host: HTMLElement | null;
    readonly searchHost: HTMLElement | null;
    readonly query: string;
    readonly single: boolean;
    readonly work: KinSpaceList | undefined;
    /** Where the shared list is narrowed past its page's start (its search aside), for the header. */
    readonly native: (
      change: (held: readonly SpaceNativeFilter[]) => readonly SpaceNativeFilter[],
    ) => void;
  };
  readonly form?: "new" | "invoice" | "expense" | undefined;
  readonly canReadWork?: boolean;
  readonly openPage?: string | undefined;
  /** Opens a linked record by its id, for a page whose links aren't today's lists. */
  readonly openLink?: (id: string) => void;
  readonly openKey: KinRecordKey | null;
  readonly open: (page: string, key: KinRecordKey) => void;
  /** Closes the open record's page, where the kit draws one. */
  readonly close?: (() => void) | undefined;
  /** Whose deals the reader narrowed the space to, for now; null is everyone's they may see. */
  readonly owner: KinWorkPrincipal | null;
  readonly narrowTo: (owner: KinWorkPrincipal | null) => void;
}

export interface SpaceNativeFilter {
  readonly label: string;
  /** Back to where the page started the list, searching for `text`. */
  readonly reset: (text: string) => void;
}

type ShapeSent = Awaited<ReturnType<Send["shape"]>>;
/** Why a layout change didn't save, in the host's words, or null when it did. */
export const shapeProblem = (out: ShapeSent) =>
  !out.ok ? out.problem : out.value.ok ? null : (out.value.errors[0]?.message ?? null);

export type FieldKit = Pick<
  Kit,
  "view" | "m" | "text" | "edit" | "target" | "currency" | "amount" | "send" | "mayChange"
> &
  Partial<Pick<Kit, "open" | "openLink">>;

export function useFieldKit(
  view: KinSpaceView,
  send: Send,
  open: KinWorkTarget,
): FieldKit & Pick<Kit, "now"> {
  const m = useMessages();
  const locale = useLocale();
  const localNow = useNowMinuteMs();
  const now = kinHostNowMs(localNow, view);
  const { names } = useKinWorkDirectory(
    { environmentId: open.environmentId, orgId: open.orgId },
    true,
  );
  const day = (iso: string) => kinSpaceDay(iso, { zone: view.zone ?? names.zone, locale, now });
  return {
    target: { environmentId: open.environmentId, orgId: open.orgId },
    view,
    m,
    currency: useKinHomeCurrency(open),
    mayChange: useAtomValue(kinClient.spaceChange.permissionAtom(open.environmentId)),
    now,
    send,
    text: (field, value) => kinSpaceValueText(view, field, value, { day, locale }),
    amount: (amount, currency) => kinSpaceAmount(amount, currency, locale),
    edit: async (list, row, values) => {
      const out = await send.change({ _tag: "edit", list, key: row.key, rev: row.rev, values });
      if (!out.ok) toastKinDone("", out.problem);
      return out.ok;
    },
  };
}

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
  const fields = useFieldKit(view, send, open);
  const [sentRev, setSentRev] = useState(0);
  const { m } = fields;
  return {
    ...fields,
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
    openKey: open.openKey,
    open: (page, key) => open.onOpen({ page, key }),
    owner: open.owner,
    narrowTo: open.onOwner,
  };
}

export {
  summaryOf,
  summarySumText,
  reads,
  groupName,
  sumText,
  fieldsOf,
} from "@t3tools/client-runtime/kin/kinSpaceDisplay";
