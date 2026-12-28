import * as Schema from "effect/Schema";

import { avalonEntityId } from "./avalonSchemas.ts";

const pattern = (regex: RegExp, expected: string) =>
  Schema.String.check(Schema.makeFilter((value: string) => regex.test(value), { expected }));

export const RepoSlug = pattern(
  /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/,
  "an owner/name repository slug",
);
export type RepoSlug = typeof RepoSlug.Type;

export const AvalonActionId = avalonEntityId("AvalonActionId");
export type AvalonActionId = typeof AvalonActionId.Type;
