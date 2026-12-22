import { STORED_ID } from "./avalonStoredIds.ts";
import * as Schema from "effect/Schema";
import { AvalonTrimmedText, PositiveInt, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { AvalonChartCardState } from "./avalonChart.ts";

export const AvalonEmbed = Schema.Union([
  Schema.TaggedStruct("chart", { chart: AvalonChartCardState }),
  Schema.TaggedStruct("visual", {
    title: AvalonTrimmedText,
    attachmentId: TrimmedNonEmptyString,
    height: PositiveInt,
    heights: Schema.optional(
      Schema.Array(Schema.Tuple([PositiveInt, PositiveInt])).check(Schema.isMaxLength(24)),
    ),
    sensitive: Schema.optional(Schema.Literal(true)),
  }),
  Schema.TaggedStruct("broken", { message: AvalonTrimmedText }),
]);
export type AvalonEmbed = typeof AvalonEmbed.Type;

/**
 * Figures, and of them visual pages, one message carries, as every client decodes it; a reply
 * with more continues in messages of its own after it, so none is refused or dropped.
 */
export const AVALON_MESSAGE_FIGURES_MAX = 4;
export const AVALON_MESSAGE_PAGES_MAX = 2;
export const AVALON_FIGURE_SCHEME = STORED_ID.figure;
