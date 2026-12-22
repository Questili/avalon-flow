import { expect, it } from "vite-plus/test";

import { avalonEmailOk } from "./avalonWork.ts";

it.each([
  ["", false],
  ["@", false],
  ["a@", false],
  ["@b", false],
  ["a@@b", false],
  ["a@b@c", false],
  ["rhea at team", false],
  ["a b@team", false],
  ["a\tb@team", false],
  ["a@te\nam", false],
  ["a@te\u00a0am", false],
  [" rhea@team", false],
  ["rhea@team ", false],
  ["rhea@team\n", false],
  ["a,b@team", false],
  ["a;b@team", false],
  ["a<b@team", false],
  ["a>b@team", false],
  ['a"b@team', false],
  ["rhea(ops)@team.example", true],
  ["rhea:ops@team.example", true],
  ["रिया@team", true],
  ["rhea@team", true],
  ["rhea@team.example", true],
  ['"rhea"@team.example', false],
])("checks contact email %j as %s", (email, accepted) => {
  expect(avalonEmailOk(email)).toBe(accepted);
});
