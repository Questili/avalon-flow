import * as Schema from "effect/Schema";

import { kinEntityId } from "./kinSchemas.ts";

const pattern = (regex: RegExp, expected: string) =>
  Schema.String.check(Schema.makeFilter((value: string) => regex.test(value), { expected }));

export const RepoSlug = pattern(
  /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/,
  "an owner/name repository slug",
);
export type RepoSlug = typeof RepoSlug.Type;

export const KinActionId = kinEntityId("KinActionId");
export type KinActionId = typeof KinActionId.Type;
