import { expect, it } from "vite-plus/test";

import { avalonSearchText } from "./avalonSearchText.ts";

const finds = (name: string, typed: string) =>
  avalonSearchText(name).includes(avalonSearchText(typed));

it.each([
  ["José", "Jose"],
  ["Jose", "José"],
  ["O’Brien", "o'brien"],
  ["Irmak", "ırmak"],
  ["Işık", "isik"],
  ["İpek", "ipek"],
  ["किताब", "किता"],
  ["हिन्दी", "हिन्दी"],
  ["நிலா", "நிலா"],
  ["นิด", "นิด"],
])("finds %s by %s", (name, typed) => {
  expect(finds(name, typed)).toBe(true);
});

it.each([
  ["किताब", "कताब"],
  ["நிலா", "நலா"],
  ["นิด", "นัด"],
])("tells %s from %s by its vowel sign", (name, typed) => {
  expect(finds(name, typed)).toBe(false);
});
