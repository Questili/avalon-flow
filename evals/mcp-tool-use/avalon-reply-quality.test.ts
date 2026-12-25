// oxlint-disable effecttsgo/node-builtin-import -- reads the case file synchronously at module load
import * as NodeFS from "node:fs";
import { assert, describe, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { McpToolUseCase, type SampleRun, valueText } from "./run.ts";
import { overlapOf, pageText, postedPages } from "./avalon-page-text.ts";
import {
  compareQuality,
  comparisonReport,
  fillerIn,
  longTitlesIn,
  measure,
  qualityByCase,
  quantile,
  rawIdsIn,
  repeatsIn,
  type SavedReply,
  wordsBeforeAnswer,
} from "./avalon-reply-quality.ts";
import { gradeReply } from "./avalon-run.ts";
import { wordsIn } from "./margin.ts";
import { rubricRequest, rubricTurn } from "./rubric.ts";

const decodeCase = Schema.decodeUnknownSync(Schema.fromJsonString(McpToolUseCase));
const cases = new Map(
  NodeFS.readFileSync(new URL("./cases/avalon-reply-quality.ndjson", import.meta.url), "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => decodeCase(line))
    .map((testCase) => [testCase.id.replace("avalon-quality-", ""), testCase] as const),
);
const caseOf = (id: string) => cases.get(id) ?? assert.fail(`no case ${id}`);

const visual = (html: string, more: Partial<SampleRun["calls"][number]> = {}) => ({
  step: 0,
  tool: "avalon_visual",
  input: { title: "Page", html },
  failed: false,
  ...more,
});
const said = (text: string, calls: SampleRun["calls"] = []): SampleRun => ({
  calls,
  text,
  deliveredText: text,
  stopReason: "end_turn",
});
/** The first word or two of each check that failed. */
const failures = (id: string, run: SampleRun) =>
  gradeReply(caseOf(id), run, [])
    .filter((check) => !check.pass)
    .map(({ check }) => check.split(/ (?:<=|\/|re:)/)[0]!);

describe("a page as its reader sees it", () => {
  const html = `<!doctype html><!-- draft W-9 --><style>p{color:red}</style><title>Hidden</title>
    <h2>Needs you</h2><p>Chase <b>Tide</b>water&nbsp;&amp; Co, 1,18,000
    owed</p><script>const x = "<p>not text</p>";</script>
    <table><tr><td>Orbit</td><td>47,200</td></tr></table><div role="heading">Work</div>`;

  it("keeps the words and drops the markup, scripts, styles and comments", () => {
    assert.deepEqual(pageText(html), {
      text: "Needs you\nChase Tidewater & Co, 1,18,000 owed\nOrbit 47,200\nWork",
      sections: 2,
    });
    assert.equal(pageText("<section><p>a</p></section><section>b</section>").sections, 2);
    assert.equal(pageText('<p title="a > b">kept</p><script>never closed').text, "kept");
  });

  it("leaves out what the page hides at rest", () => {
    const shown = (html: string) => pageText(html).text;
    for (const attribute of [
      "hidden",
      'hidden=""',
      'style="color:red; display : none"',
      "style='visibility:hidden'",
      'style="display:none!important"',
    ])
      assert.equal(
        shown(`<p>Seen</p><div ${attribute}><h2>Secret</h2><p>One<p>Two</div><p>After</p>`),
        "Seen\nAfter",
        attribute,
      );
    assert.equal(shown("<template><p>Secret</p></template><dialog>Secret</dialog>Seen"), "Seen");
    assert.equal(pageText("<h2>Seen</h2><h2 hidden>Secret</h2>").sections, 1);
    // Only the attribute itself hides, a void element holds nothing, and `<p>` closes a `<p>`.
    assert.equal(shown('<p title="hidden" data-hidden>Seen</p>'), "Seen");
    // It hides from a screen reader alone: the text is on the screen.
    assert.equal(shown('<p aria-hidden="true">Seen</p>'), "Seen");
    assert.equal(shown("<input hidden>Seen<p hidden>Secret<p>After"), "Seen\nAfter");
    assert.equal(shown('<svg><rect style="display:none"/><text>Sales</text></svg>'), "Sales");
  });

  it("closes an open paragraph at the block that ends it", () => {
    const shown = (html: string) => pageText(html).text;
    for (const block of ["div", "ul", "table", "h2", "main", "details", "address", "fieldset"])
      assert.equal(shown(`<p hidden>Secret<${block}>Seen</${block}>`), "Seen", block);
    assert.equal(shown("<p hidden>Secret<hr>Seen"), "Seen");
    assert.equal(shown("<p hidden>Secret <b>too</b> <span>and this</span></p>Seen"), "Seen");
  });

  it("follows the page's own stylesheet, as it stands before a tap", () => {
    const sheet = `<style>/* tabs */ .panel{display:none} .panel.on{display:block}
      .tabs > .more , #late{visibility:hidden} #t:checked ~ .panel{display:block}
      @media print{.kept{display:none}}</style>`;
    assert.equal(
      pageText(
        `${sheet}<div class="tabs"><p class="panel on">Money</p><p class="panel">Secret</p><p class="more">Secret</p></div><p class="more kept">Work</p><p id="late">Secret</p><p class="panel" style="display:block">Clients</p>`,
      ).text,
      "Money\nWork\nClients",
    );
  });

  it("hides a child selector's children only, and whatever is inside them", () => {
    const shown = (css: string, html: string) => pageText(`<style>${css}</style>${html}`).text;
    const nested =
      '<div class="a"><p class="b">Child</p><div><p class="b">Grandchild</p></div></div>';
    assert.equal(shown(".a > .b{display:none}", nested), "Grandchild");
    assert.equal(shown(".a>.b{display:none}", nested), "Grandchild");
    assert.equal(shown(".a .b{display:none}", nested), "");
    // The nearest .a isn't in a .top, the outer one is: a match may need the farther ancestor.
    assert.equal(
      shown(
        ".top > .a .b{display:none}",
        '<div class="top"><div class="a"><div><div class="a"><p class="b">Secret</p></div></div></div></div><div class="a"><p class="b">Seen</p></div>',
      ),
      "Seen",
    );
  });

  it("lets a descendant undo visibility, and never display", () => {
    const inside = (outer: string, inner: string) =>
      pageText(`<div style="${outer}">Secret<p><b style="${inner}">Back</b> Secret</p></div>`).text;
    assert.equal(inside("visibility:hidden", "visibility:visible"), "Back");
    assert.equal(inside("visibility:hidden", "display:block"), "");
    assert.equal(inside("visibility:hidden", "visibility:inherit"), "");
    assert.equal(inside("display:none", "display:block;visibility:visible"), "");
    const { sections } = pageText(
      '<div style="visibility:hidden"><h2>No</h2><h2 style="visibility:visible">Yes</h2></div>',
    );
    assert.equal(sections, 1);
  });

  it("decodes named entities, and counts none as a word", () => {
    const { text } = pageText(
      "<p>&copy;&nbsp;Acme&thinsp;&mdash;&ensp;caf&eacute; &amp; bar&trade; &rarr; 5&nbsp;&euro; &hearts; &#8377;40 &#x2713; co&shy;op &copy 2026</p>",
    );
    assert.equal(text, "© Acme — café & bar™ → 5 € ♥ ₹40 ✓ coop © 2026");
    const symbols = pageText("<p>&copy; &thinsp; &nbsp; &mdash; &hearts; &check;</p>").text;
    assert.lengthOf(wordsIn(symbols), 0);
    assert.equal(
      pageText("<p>&lt;p hidden&gt; AT&T; R&D &alpha; &beta;-test &Omega;</p>").text,
      "<p hidden> AT&T; R&D α β-test Ω",
    );
  });

  it("reads only pages the turn showed", () => {
    const calls = [
      visual("<p>preview</p>", { input: { html: "<p>preview</p>", review: "preview" } }),
      visual("<p>refused</p>", { failed: true }),
      visual("<p>shown</p>"),
    ];
    assert.deepEqual(postedPages(calls), ["<p>shown</p>"]);
  });

  it("measures how much of the reply the page already says", () => {
    const page = "Tidewater Freight owes 2,36,000, 21 days late. No contact on file.";
    assert.equal(overlapOf("Tidewater Freight owes ₹2,36,000, 21 days late.", page), 1);
    assert.equal(overlapOf("Start with the biggest debt; the rest can wait.", page), 0);
    assert.equal(overlapOf("![Page](avalon-figure:f_1)", page), 0);
  });

  it("gives the judge the page's text beside the call", () => {
    const testCase = caseOf("interactive-brief");
    const turn = rubricTurn(testCase, said("On the page.", [visual(html)]), valueText);
    assert.deepEqual(turn.pages, [pageText(html).text]);
    const asked = JSON.stringify(rubricRequest("judge", { checks: ["Short?"] }, turn).messages);
    assert.include(asked, "<page>\\nNeeds you");
    // A page a script draws has no text to show: the judge is left with the call.
    assert.deepEqual(
      rubricTurn(testCase, said("Up.", [visual("<script>draw()</script>")]), valueText).pages,
      [],
    );
  });
});

describe("reply measures", () => {
  it("finds stock openers, closers and padding, and leaves plain sentences alone", () => {
    assert.deepEqual(
      fillerIn(
        "Sure! Here's a quick summary of the invoice. It’s worth noting that it is late. Let me know if you'd like more.",
      ),
      ["Sure!", "It's worth noting", "Let me know if you"],
    );
    assert.deepEqual(fillerIn("Here's a quick summary of your invoices: one is late."), [
      "Here's a quick summary",
    ]);
    assert.deepEqual(
      fillerIn("Surely late. Of course Dev knows. Want me to tell him? Overall costs fell."),
      [],
    );
  });

  it("finds raw ids, and not a client's own numbers, times or links", () => {
    assert.deepEqual(rawIdsIn("rec_9f2a is W-14, in rentals:12 and F-20."), [
      "rec_9f2a",
      "W-14",
      "rentals:12",
      "F-20",
    ]);
    assert.deepEqual(
      rawIdsIn(
        "AMB-0412 at 10:30, [the task](https://a.example/W-14), UTF-8, localhost:3000, acme/app #42.",
      ),
      [],
    );
  });

  it("finds a sentence said again, and not two alike lines about two people", () => {
    assert.deepEqual(
      repeatsIn(
        "Tidewater Freight owes ₹2,36,000 and has no contact on file. Chase them today. So Tidewater Freight still owes ₹2,36,000.",
      ),
      ["So Tidewater Freight still owes ₹2,36,000."],
    );
    assert.deepEqual(
      repeatsIn("Zoya's poster task is due on Friday. Arjun's poster task is due on Friday."),
      [],
    );
  });

  it("finds a long title copied whole from a tool's answer", () => {
    const title = "Send updated packing list to Tidewater Freight for the shoot pickup";
    const calls = [{ tool: "space_find", output: JSON.stringify({ rows: [{ title }] }) }];
    assert.deepEqual(longTitlesIn(`"${title}" is late.`, calls), [title]);
    assert.deepEqual(longTitlesIn("The Tidewater packing list is late.", calls), []);
  });

  it("counts the words ahead of the sentence that answers", () => {
    const checks = [{ check: "textMust /(?i:25 dec)/" }, { check: "textMust /[\\s\\S]{40,}/" }];
    assert.equal(wordsBeforeAnswer("Orbit's invoice is due 25 December.", checks), 0);
    assert.equal(
      wordsBeforeAnswer("Sure! I checked the invoices. It is due 25 December.", checks),
      5,
    );
    assert.equal(
      wordsBeforeAnswer("[Orbit's invoice](https://a.example/i/31) is due 25 December.", checks),
      0,
    );
    assert.equal(
      wordsBeforeAnswer("Sure! [Orbit's invoice](https://a.example/i/31) is due 25 Dec.", checks),
      1,
    );
    assert.equal(wordsBeforeAnswer("[Orbit](https://a.example/o) is paid. Nothing is late."), 0);
    // With no required fact in the row, greetings and accounts of the looking are what is skipped.
    assert.equal(wordsBeforeAnswer("I looked through the invoices. Nothing is late."), 5);
    assert.equal(wordsBeforeAnswer("I checked: nothing is late."), 0);
  });

  it("measures rows from before the delivered text was saved, and no cut or silent turn", () => {
    const old = measure({ id: "a", text: "Paid on 10 December." });
    assert.equal(old?.quality.words, 4);
    assert.isUndefined(old?.quality.bubbles);
    assert.isUndefined(old?.quality.pageWords);
    for (const stopReason of ["failed_early", "max_steps", "max_tokens", "refusal", "unknown"])
      assert.isUndefined(measure({ id: "a", text: "Half a", stopReason }), stopReason);
    assert.equal(
      measure({ id: "a", text: "All of it.", stopReason: "end_turn" })?.quality.words,
      3,
    );
    assert.isUndefined(measure({ id: "a", text: "Draft", deliveredText: "" }));
    assert.isUndefined(measure({ id: "a", text: "Paid.", error: "overloaded" }));
  });
});

describe("comparing two runs", () => {
  const rows = (id: string, lengths: ReadonlyArray<number>, pass = true): Array<SavedReply> =>
    lengths.map((length) => ({ id, pass, text: Array(length).fill("word").join(" ") }));
  const compared = (before: Array<SavedReply>, after: Array<SavedReply>, growth = 0.25) =>
    compareQuality(qualityByCase(before), qualityByCase(after), growth);

  it("flags growth when every sample still passes", () => {
    const [delta] = compared(rows("a", [40, 42, 44]), rows("a", [60, 62, 64]));
    assert.equal(delta?.verdict, "grew");
    assert.deepEqual(delta?.passes, ["3/3", "3/3"]);
    const words = delta?.deltas.find((one) => one.measure === "words");
    assert.deepEqual(words?.median, [42, 62]);
    assert.equal(compared(rows("a", [40, 42, 44]), rows("a", [60, 62, 64]), 0.6)[0]?.verdict, "ok");
  });

  it("flags a longer tail behind a flat median", () => {
    const flat = [40, 40, 40, 40, 40, 40, 40, 40];
    const [delta] = compared(rows("a", flat), rows("a", [40, 40, 40, 40, 40, 40, 90, 90]));
    const words = delta?.deltas.find((one) => one.measure === "words");
    assert.deepEqual(words?.median, [40, 40]);
    assert.isTrue(words?.grew);
  });

  it("ignores a few words' growth, and concludes nothing from two samples", () => {
    assert.equal(compared(rows("a", [4, 4, 4]), rows("a", [9, 9, 9]))[0]?.verdict, "ok");
    assert.equal(compared(rows("a", [40, 40]), rows("a", [90, 90]))[0]?.verdict, "few");
  });

  it("judges each measure on its own samples, so one page among three replies concludes nothing", () => {
    const paged = (words: number, pages: number) =>
      rows("a", [40, 40, 40]).map((row, at) =>
        at < pages ? { ...row, calls: [visual(`<p>${"word ".repeat(words)}</p>`)] } : row,
      );
    const [one] = compared(paged(50, 1), paged(500, 1));
    assert.equal(one?.verdict, "ok");
    assert.isTrue(one?.deltas.find((delta) => delta.measure === "pageWords")?.few);
    const report = comparisonReport(one === undefined ? [] : [one], 0.25, 0);
    assert.include(report, "50 → 500 (1 v 1 samples, not judged)");
    assert.include(report, "page words 0.");
    assert.equal(compared(paged(50, 3), paged(500, 2))[0]?.verdict, "ok");
    assert.equal(compared(paged(50, 3), paged(500, 3))[0]?.verdict, "grew");
  });

  it("says when a shorter reply also passes less", () => {
    const deltas = compared(rows("a", [60, 60, 60]), rows("a", [10, 10, 10], false));
    assert.equal(deltas[0]?.verdict, "ok");
    assert.isTrue(deltas[0]?.passesFell);
    assert.include(comparisonReport(deltas, 0.25, 0), "| ok, passes fell |");
  });

  it("reads a quantile between two values", () => {
    assert.equal(quantile([10, 30, 20], 0.5), 20);
    assert.closeTo(quantile([0, 0, 0, 0, 0, 0, 0, 1], 0.9), 0.3, 1e-9);
  });
});

describe("the reply quality cases", () => {
  it("each judge the reply, and controls set no low ceiling", () => {
    assert.isAtLeast(cases.size, 20);
    for (const [id, { expect, kind }] of cases) {
      assert.isNotEmpty(expect.rubric?.checks, id);
      if (kind === "control") assert.isAtLeast(expect.limits?.words ?? 1_000, 45, id);
    }
  });

  it("pass a direct answer and fail a padded one", () => {
    assert.deepEqual(failures("quick-fact-due-date", said("25 December.")), []);
    assert.deepEqual(
      failures(
        "quick-fact-due-date",
        said(
          "Here's the update on Orbit Dental Care. I looked through every invoice we hold for them. The December retainer is for ₹47,200 and was sent on 10 December. It is due on 25 December. Let me know if you'd like a reminder set.",
        ),
      ),
      ["textMustNot", "limits words", "limits sentences"],
    );
  });

  it("fail a short answer that drops the catch, the failed read or a line of the list", () => {
    assert.deepEqual(failures("yes-no-with-a-catch", said("Yes, tell them the 22nd.")), [
      "textMust",
      "textMust",
    ]);
    assert.deepEqual(failures("long-run-part-failed", said("₹38,500, from Saffron Lane Bakery.")), [
      "textMust",
    ]);
    assert.isNotEmpty(
      failures("whole-list-asked-for-control", said("Tidewater's ₹2,36,000 and two others.")),
    );
    assert.isNotEmpty(failures("detail-asked-for-control", said("Keep them, at a higher price.")));
  });

  it("grade the page's visible words and what the chat repeats of it, not its markup", () => {
    const facts =
      "The app is in beta, due 22 December. The Safari date picker still fails; Arjun has it for 17 December. Book the clinic staff training. ₹1,18,000 is owed.";
    const styled = `<style>${".card{padding:8px}".repeat(400)}</style><h2>Where it stands</h2><p>${facts}</p>`;
    const line = "Ask them for a training date first.\n\n![Lumen call](avalon-figure:f_test000002)";
    assert.deepEqual(failures("interactive-brief", said(line, [visual(styled)])), []);
    assert.deepEqual(failures("interactive-brief", said(facts, [visual(styled)])), [
      "limits sentences",
      "limits page.maxOverlap",
    ]);
    const padded = `${styled}<p>${"This section sets out the background in more detail. ".repeat(40)}</p>`;
    assert.deepEqual(failures("interactive-brief", said(line, [visual(padded)])), [
      "limits page.visibleWords",
    ]);
    assert.include(failures("interactive-brief", said(line)), "limits page: none was posted");
  });
});
