import { it } from "@effect/vitest";

import { noticesPart } from "./movein.testkit.ts";

it.effect.each([5, 6, 7, 8, 9])("notices every planted mistake, part %i", noticesPart);
