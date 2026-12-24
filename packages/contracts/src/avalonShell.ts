import * as Schema from "effect/Schema";

import { AvalonTrimmedText, NonNegativeInt } from "./baseSchemas.ts";

const Name = AvalonTrimmedText.check(Schema.isMaxLength(40));

export const AvalonShellSection = Schema.Struct({
  id: Schema.String,
  on: Schema.Boolean,
  name: Schema.optional(Name),
  noun: Schema.optional(Name),
  dock: Schema.optional(Schema.Boolean),
});
export type AvalonShellSection = typeof AvalonShellSection.Type;

const Sections = Schema.Array(AvalonShellSection);
export const AvalonShell = Schema.Struct({
  rev: NonNegativeInt,
  sections: Sections,
});
export type AvalonShell = typeof AvalonShell.Type;

/**
 * Starts the `clientMessageId` of the message "Set up for my kind of company…" sends: the host
 * gives that turn the Chief of staff's set-up guidance. Typed words alone never do.
 */
export const AVALON_SET_UP_MESSAGE_PREFIX = "set-up:";
