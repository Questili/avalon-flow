import { kinVisualPageDocument } from "@t3tools/shared/kinVisual";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { reviewVisual } from "../pictures/visualReview.ts";

import { pageText, plainBriefPage, withBriefStyle } from "./briefPage.ts";

const SHEET = '<style id="kin-brief">';

it.each([
  ["plain sections", "<section><h2>Done</h2><p>W-12</p></section>", "<!doctype html>"],
  ["a doctype", "<!DOCTYPE html><html><body><h2>Done</h2></body></html>", "<!DOCTYPE html>"],
  ["a doctype after a byte-order mark", "﻿<!doctype html><h2>Done</h2>", "﻿<!doctype html>"],
  [
    "<html> with no doctype",
    '<html lang="en"><head></head><body><h2>Done</h2></body></html>',
    "<!doctype html>",
  ],
])("puts the house sheet behind the doctype of a page with %s", (_, html, doctype) => {
  const page = withBriefStyle(html);
  assert.isTrue(page.startsWith(doctype + SHEET));
  assert.strictEqual(page.split(SHEET).length, 2);
  assert.strictEqual(withBriefStyle(page), page);
  // What a reader is served keeps a leading doctype, so the page never draws in quirks mode.
  assert.isTrue(kinVisualPageDocument(page).startsWith("<!doctype html><script>"));
});

it.each([
  ["tags", "<h2>Money</h2><p>INV-1 <b>late</b></p>", ["Money", "INV-1", "late"], []],
  [
    "script and style bodies",
    "<style>p{x}</style><SCRIPT>zq<b</SCRIPT >Corran",
    ["Corran"],
    ["p{x}", "zq"],
  ],
  ["a tag that only starts like script", "<scripts>Corran</scripts>", ["Corran"], []],
  ["an unclosed tag", "Corran <p class=", ["Corran"], ["class"]],
  ["an unclosed script", "Corran<script>never", ["Corran"], ["never"]],
  ["many opens", `Corran${"<script".repeat(2000)}`, ["Corran"], ["script"]],
])("reads a page's words past %s", (_, html, kept, gone) => {
  const words = pageText(html);
  for (const word of kept) assert.include(words, word);
  for (const word of gone) assert.notInclude(words, word);
});

it.each([
  ["<section><h2>Done</h2><table><tr><td>W-12</td></tr></table></section>", true],
  ['<!DOCTYPE html><p>Paid: <a href="https://pay.example/1">INV-1</a>, 3 < 4.<br/></p>', true],
  [
    "<ul>\n  <li><b>W-12</b> <em>late</em></li>\n</ul><a href=mailto:anita@orbit.example>Anita</a>",
    true,
  ],
  // Anything else goes through the preview: the reviewer's payloads, then a few more.
  ["<img src=x onerror=alert(1)>", false],
  ["<svg onload=alert(1)>", false],
  ["<details open ontoggle=alert(1)>", false],
  ['<img src="https://track.example/p.gif">', false],
  ['<p><a href="https://x.example" onclick="alert(1)">x</a></p>', false],
  ['<div/style="background:url(https://x.example/a)">', false],
  ['<svg><rect><animate attributeName="x" repeatCount="indefinite"/></rect></svg>', false],
  ["<marquee>Done</marquee>", false],
  ["<button>Approve</button>", false],
  ['<table width="5000"><tr><td>W-12</td></tr></table>', false],
  ['<section style="color:red"><h2>Done</h2></section>', false],
  ['<a href="javascript:alert(1)">x</a>', false],
  ["<style>h2{color:red}</style><h2>Done</h2>", false],
  ["<h2>Done</h2><script>1</script>", false],
  ["<!-- note --><p>Done</p>", false],
  ["<p>Done<b", false],
])(
  "posts a scheduled page unpreviewed only when the house sheet alone draws it: %s",
  (html, plain) => {
    assert.strictEqual(plainBriefPage(html), plain);
  },
);

it.effect("posts a plain scheduled page without a preview, even one asked for", () =>
  Effect.gen(function* () {
    const page = {
      title: "Tuesday evening",
      html: withBriefStyle("<section><h2>Done</h2><p>W-12</p></section>"),
    };
    assert.isNull(yield* reviewVisual("w", { ...page, review: "preview" }, undefined, true));
    assert.isNull(yield* reviewVisual("w", page, undefined, true));
    // Any other page still previews: with no renderer here, it is refused, not posted.
    assert.isTrue(yield* Effect.isFailure(reviewVisual("w", { ...page, review: "preview" })));
  }),
);
