// The records behind a figure: every number it says can be opened as a list of what it counts.
import { AVALON_ENGINE_BEHIND } from "@t3tools/contracts/avalonEngine";
import * as Option from "effect/Option";

import { topAggs } from "../engine.ts";
import type { C } from "../lang.ts";
import { periodSpan } from "../periods.ts";
import {
  blocksOf,
  figureRef,
  FIRST_PAGE,
  plainColumns,
  withStage,
  type ListSpec,
  type Room,
} from "./lists.ts";
import { kindWords } from "./words.ts";

/** The lists a figure opens. One that picks a first or last day stands for no records it could list. */
export const behindOf = (room: Room, space: string, written: string) => {
  const { key } = figureRef(space, written);
  const sums = topAggs(room.c.figures[key]!.node);
  if (sums.some(({ fn }) => fn !== "count" && fn !== "sum")) return [];
  return [...new Set(sums.map((one) => one.kind))]
    .filter((kind) => room.rights.opens(kind))
    .map((kind) => ({
      block: `${AVALON_ENGINE_BEHIND}${kind}.${written}`,
      kind,
      label: kindWords(kind, room.c.kinds[kind]!.d as never).many,
    }));
};

const decoded = Option.liftThrowable(decodeURIComponent);

const splitsBy = (c: C, figure: string, by: string) => {
  const held = c.figures[figure]!;
  return by === "month" ? held.dated : held.splits.includes(by);
};

/** One of those lists, drawn as the page draws that kind. Undefined when it isn't theirs to open. */
export const behindSpec = (
  room: Room,
  input: { readonly space: string; readonly screen: string; readonly block: string },
): ListSpec | undefined => {
  if (!input.block.startsWith(AVALON_ENGINE_BEHIND)) return undefined;
  const [list = "", part, currency] = input.block.slice(AVALON_ENGINE_BEHIND.length).split("|");
  const dot = list.indexOf(".");
  const [kind, written] = [list.slice(0, dot), list.slice(dot + 1)];
  const { key: figure, how, period } = figureRef(input.space, written);
  const outline = room.outlines.find((one) => one.space === input.space);
  if (outline === undefined || !room.rights.figure(figure)) return undefined;
  const known = behindOf(room, input.space, written).find((one) => one.kind === kind);
  const span = how === "in" ? periodSpan(period, room.today) : undefined;
  if (known === undefined || (how === "in" && span === undefined)) return undefined;
  if (part !== undefined && (how !== "by" || !splitsBy(room.c, figure, period))) return undefined;
  const key = decoded(part ?? "");
  if (Option.isNone(key)) return undefined;
  const like = blocksOf(room, outline, input.screen).find(({ list }) => list?.kind === kind);
  const as = like?.block.as;
  // Rows come first: a board folds away what is finished, and a calendar what has no day.
  const views = new Set(["rows" as const, ...(typeof as === "string" ? [as] : (as ?? []))]);
  return {
    id: input.block,
    kind,
    label: known.label,
    ...withStage(room, { kind, show: like?.list?.show ?? plainColumns(room, kind) }),
    views: [...views],
    by: like?.block.by,
    on: like?.block.on,
    sortedAs: like?.list,
    behind: {
      figure,
      ...span,
      ...(part === undefined ? {} : { part: { by: period, key: part === "" ? null : key.value } }),
      ...(currency === undefined ? {} : { currency }),
    },
    size: FIRST_PAGE,
    withAdd: false,
  };
};
