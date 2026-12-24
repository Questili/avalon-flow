import { it } from "@effect/vitest";

import { noticesPart } from "./movein.testkit.ts";

it.effect.each([0, 1, 2, 3, 4])("notices every planted mistake, part %i", noticesPart);
