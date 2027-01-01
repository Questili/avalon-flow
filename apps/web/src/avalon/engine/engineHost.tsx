import type { AvalonEngineReview } from "@t3tools/client-runtime/avalon/engine/governHooks";
import type { AvalonClosedDays } from "@t3tools/client-runtime/avalon/avalonDays";
import type { AvalonEngineAnswer } from "@t3tools/client-runtime/avalon/engine/act";
import type { AvalonTaskAccessCalls } from "@t3tools/client-runtime/avalon/engine/taskAccess";
import type { AvalonEngineListPlace } from "@t3tools/client-runtime/avalon/engine/hooks";
import {
  AVALON_LIST_QUERY,
  type AvalonListQuery,
} from "@t3tools/client-runtime/avalon/engine/lists";
import type { AvalonAttachment } from "@t3tools/contracts/avalonChat";
import type {
  AvalonEngineCard,
  AvalonEngineCommand,
  AvalonEngineListBlock,
  AvalonEngineRow,
} from "@t3tools/contracts/avalonEngine";
import type { ReactNode } from "react";

import type { AvalonWorkTarget } from "../useAvalonWork";
import { avalonEngineHooks } from "./avalonEngineHooks";

export const { useAvalonEnginePage, useAvalonEngineAct } = avalonEngineHooks;

/** One list as this reader narrowed it, and the ways to narrow it further. */
export interface EngineListRead {
  readonly block: AvalonEngineListBlock;
  readonly fresh: number;
  readonly gone: ReadonlySet<string>;
  readonly moved: boolean;
  readonly query: AvalonListQuery;
  readonly setQuery: (next: AvalonListQuery) => void;
  readonly narrowed: boolean;
  readonly loading: boolean;
  readonly failed: { readonly problem: string; readonly retry: boolean } | null;
  readonly retry: () => void;
  readonly more: (() => void) | null;
  readonly hold: () => void;
  readonly showNew: () => void;
  /** Where the host keeps it. With this, `EngineList` narrows and reads it further itself. */
  readonly place?: AvalonEngineListPlace;
  readonly seq?: number;
  /** Nothing can be asked again, so there is nothing to search or narrow with. */
  readonly still?: true;
}
/** What managing a Space needs to know about it. */
export interface EngineManagePartProps {
  readonly onLeaveManage?: () => void;
  readonly reviews?: ReadonlyArray<AvalonEngineReview> | undefined;
  readonly target: AvalonWorkTarget;
  readonly space: AvalonEngineCard;
  readonly zone: string | undefined;
  readonly online: boolean;
  /** This person may change things from this device. */
  readonly may: boolean;
}
/** Whether a page shows every total it has, and the way to and from that. */
export interface EngineTotalsChoice {
  readonly all: boolean;
  readonly show: (all: boolean) => void;
}
export interface EngineListReadProps {
  readonly target: AvalonWorkTarget;
  readonly place: AvalonEngineListPlace;
  readonly block: AvalonEngineListBlock;
  readonly seq: number;
  /** What it opens narrowed to, such as the words typed in the tab beside it. */
  readonly start?: AvalonListQuery | undefined;
  readonly saves: number;
  readonly children: (read: EngineListRead) => ReactNode;
}

/** Where a page reads and writes. A draft hands over one with made-up records. */
export interface EngineHost {
  /** The Space or draft registered with useAvalonUndoSpace, when a record belongs to another Space. */
  readonly visit?: string;
  /** In a draft, `me` is the sample role. Undo still belongs to the signed-in person. */
  readonly undoPersonId?: string;
  readonly target: AvalonWorkTarget;
  readonly me: string;
  readonly people: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly zone: string | undefined;
  readonly now: number;
  readonly currency: string | undefined;
  readonly country: string | null | undefined;
  /** When the company is closed. */
  readonly closed?: AvalonClosedDays;
  readonly online: boolean;
  /** This person may change things from this device. */
  readonly may: boolean;
  /**
   * Which records these are, where the company alone doesn't say: whose, or which draft's samples.
   * What was just done to one is shown, and followed up, only among the same.
   */
  readonly scope?: string | undefined;
  /** Its records are made up, so nothing can be done to them. */
  readonly made?: true;
  readonly ListRead: (props: EngineListReadProps) => ReactNode;
  /** All of these are saved, or none. */
  readonly act: (
    commands: ReadonlyArray<AvalonEngineCommand>,
    /** New files they name. */
    uploads?: ReadonlyArray<AvalonAttachment>,
    /** The save they take back, by its `seq`. */
    undoes?: number,
  ) => Promise<AvalonEngineAnswer>;
  /** Lets in whoever was just given a task and can't open it; a draft has none. */
  readonly letIn?: AvalonTaskAccessCalls;
  /** The Space's own menu; a draft has none. */
  readonly reviews?: ReadonlyArray<AvalonEngineReview>;
  readonly Manage?: (
    props: EngineManagePartProps & {
      readonly exports: boolean;
      /** Set when the page has more totals than it starts with. */
      readonly totals?: EngineTotalsChoice | undefined;
    },
  ) => ReactNode;
  /** Where the records come from when a connected app fills them; a draft has none. */
  readonly Source?: (props: {
    readonly target: AvalonWorkTarget;
    readonly space: string;
    readonly record?: string;
    readonly online: boolean;
    readonly otherwise?: string | null;
    readonly className?: string;
  }) => ReactNode;
  /** What this person paid themselves; a draft has none. */
  readonly WhatIPaid?: (
    props: EngineManagePartProps & {
      readonly open: boolean;
      readonly onOpenChange: (open: boolean) => void;
      readonly onRecord: (record: string) => void;
      /** Adds one by hand; absent where this person can't. */
      readonly onAddOne?: (() => void) | undefined;
    },
  ) => ReactNode;
  /** Something was saved beside `act`. Without it nothing can be done to several records at once. */
  readonly saved?: () => void;
  /** How often something was saved from here, so a list shows it at once. */
  readonly saves: number;
  /** Null goes back to what the open record was opened from, or closes it with `all`. */
  readonly open: (row: Pick<AvalonEngineRow, "id" | "kind"> | null, how?: EngineOpening) => void;
  /** Leaves this record if it is the one open now. */
  readonly leave?: (id: string) => void;
  /** The record the open one was opened from. */
  readonly under?: string | undefined;
}

export interface EngineOpening {
  /** Opened from this record, which Back then returns to. */
  readonly over?: string;
  readonly all?: true;
}

const asOnPage = (block: AvalonEngineListBlock): EngineListRead => ({
  block,
  fresh: 0,
  gone: new Set(),
  moved: false,
  query: AVALON_LIST_QUERY,
  setQuery: () => undefined,
  narrowed: false,
  loading: false,
  failed: null,
  retry: () => undefined,
  more: null,
  hold: () => undefined,
  showNew: () => undefined,
});

/**
 * A list the host narrows, sorts, groups and pages. `EngineList` is its only reader
 * (`useAvalonEngineViews`): a second read here would keep asking for the words it opened with.
 */
export function LiveListRead(props: EngineListReadProps) {
  return props.children({
    ...asOnPage(props.block),
    place: props.place,
    seq: props.seq,
    query: props.start ?? AVALON_LIST_QUERY,
  });
}

/** A list as its page has it, where nothing can be asked again: a draft's made-up records. */
export function StillListRead(props: EngineListReadProps) {
  return props.children({ ...asOnPage(props.block), still: true });
}
