import * as Schema from "effect/Schema";

import { AvalonTrimmedText } from "./baseSchemas.ts";
import { AvalonEmbed } from "./avalonEmbed.ts";

/** UI figures one message carries, inside `AVALON_MESSAGE_FIGURES_MAX`. */
export const AVALON_MESSAGE_UI_MAX = 2;

/**
 * A live figure an agent put in an earlier message. None are made now: the message keeps its
 * title and one plain sentence, which is what a reader sees in its place.
 */
export const AvalonUiRef = Schema.TaggedStruct("ui", {
  v: Schema.Literal(1),
  figureId: Schema.String.check(Schema.isPattern(/^f_[A-Za-z0-9_-]{10}$/)),
  title: AvalonTrimmedText.check(Schema.isMaxLength(120)),
  fallback: AvalonTrimmedText.check(Schema.isMaxLength(512)),
});
export type AvalonUiRef = typeof AvalonUiRef.Type;

/** What a chat message's stored embeds hold: a doc's figures, and references to earlier live ones. */
export const AvalonMessageEmbed = Schema.Union([AvalonEmbed, AvalonUiRef]);
export type AvalonMessageEmbed = typeof AvalonMessageEmbed.Type;
export const isAvalonUiRef = (embed: AvalonMessageEmbed): embed is AvalonUiRef =>
  embed._tag === "ui";
