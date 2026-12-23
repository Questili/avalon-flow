import * as Schema from "effect/Schema";

import { KinTrimmedText, NonNegativeInt } from "./baseSchemas.ts";

const Name = KinTrimmedText.check(Schema.isMaxLength(40));

export const KinShellSection = Schema.Struct({
  id: Schema.String,
  on: Schema.Boolean,
  name: Schema.optional(Name),
  noun: Schema.optional(Name),
  dock: Schema.optional(Schema.Boolean),
});
export type KinShellSection = typeof KinShellSection.Type;

const Sections = Schema.Array(KinShellSection);
export const KinShell = Schema.Struct({
  rev: NonNegativeInt,
  sections: Sections,
});
export type KinShell = typeof KinShell.Type;

/**
 * Starts the `clientMessageId` of the message "Set up for my kind of company…" sends: the host
 * gives that turn the Chief of staff's set-up guidance. Typed words alone never do.
 */
export const KIN_SET_UP_MESSAGE_PREFIX = "set-up:";
