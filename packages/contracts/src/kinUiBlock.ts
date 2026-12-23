import * as Schema from "effect/Schema";

import { KinTrimmedText } from "./baseSchemas.ts";
import { KinEmbed } from "./kinEmbed.ts";

/** UI figures one message carries, inside `KIN_MESSAGE_FIGURES_MAX`. */
export const KIN_MESSAGE_UI_MAX = 2;

/**
 * A live figure an agent put in an earlier message. None are made now: the message keeps its
 * title and one plain sentence, which is what a reader sees in its place.
 */
export const KinUiRef = Schema.TaggedStruct("ui", {
  v: Schema.Literal(1),
  figureId: Schema.String.check(Schema.isPattern(/^f_[A-Za-z0-9_-]{10}$/)),
  title: KinTrimmedText.check(Schema.isMaxLength(120)),
  fallback: KinTrimmedText.check(Schema.isMaxLength(512)),
});
export type KinUiRef = typeof KinUiRef.Type;

/** What a chat message's stored embeds hold: a doc's figures, and references to earlier live ones. */
export const KinMessageEmbed = Schema.Union([KinEmbed, KinUiRef]);
export type KinMessageEmbed = typeof KinMessageEmbed.Type;
export const isKinUiRef = (embed: KinMessageEmbed): embed is KinUiRef => embed._tag === "ui";
