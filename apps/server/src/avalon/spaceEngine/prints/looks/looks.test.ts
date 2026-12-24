import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId, AvalonPersonId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../../../config.ts";
import * as Vcs from "../../../../vcs/VcsProcess.ts";
import * as Render from "../../../gendocs/render.ts";
import { AvalonToolchain } from "../../../gendocs/toolchain.ts";
import * as Workspace from "../../../gendocs/workspace.ts";
import type { PrintDocumentData } from "../layout.ts";
import { PRINT_TEMPLATE } from "../template.ts";
import { drawLook, lookFails, lookFor } from "./looks.ts";
import { DARK_LOOK, INVENTED_LOGO, inventedPage, lookRecipe } from "./looks.testkit.ts";
import type { PageText } from "./pageText.ts";
import { lookProblem, mustSay } from "./saysAll.ts";

// A Typst 0.15.1 binary on this machine, if the run names one; the cases needing it skip without.
const typst = process.env.AVALON_TEST_TYPST;
/** Where to leave the pages it draws, to look at them. */
const out = process.env.AVALON_TEST_LOOK_OUT;
const orgId = AvalonOrgId.make("org-looks");
const owner = { _tag: "owner", personId: AvalonPersonId.make("owner") } as const;
const toolchain = Layer.succeed(AvalonToolchain, {
  ensure: () =>
    typst === undefined
      ? Effect.fail(new AvalonChatError({ reason: "unavailable", message: "no Typst here" }))
      : Effect.succeed(typst),
  present: () => Effect.succeed(typst),
  fonts: () => Effect.succeed([]),
});
const layer = Render.makeLayer({ ...Render.RENDER_LIMITS, timeoutMs: 4_000 }).pipe(
  Layer.provideMerge(toolchain),
  Layer.provideMerge(Workspace.layer),
  Layer.provideMerge(Vcs.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-looks-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** A look as an owner's yes leaves it: committed, whether or not it should ever have been offered. */
const keep = Effect.fn("test.keep")(function* (template: string, name = "dark-look", more = "") {
  const fs = yield* FileSystem.FileSystem;
  const vcs = yield* Vcs.VcsProcess;
  const workspace = yield* Workspace.AvalonWorkspace;
  const root = yield* workspace.root(orgId);
  const git = (...args: ReadonlyArray<string>) =>
    vcs.run({
      operation: "looks.test",
      command: "git",
      cwd: root,
      args: ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
      env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
    });
  yield* fs.makeDirectory(`${root}/recipes/${name}`, { recursive: true });
  yield* fs.writeFileString(`${root}/recipes/${name}/RECIPE.md`, lookRecipe(name, more));
  yield* fs.writeFileString(`${root}/recipes/${name}/template.typ`, template);
  yield* git("add", "--all");
  yield* git("commit", "-qm", "look");
  const { commit } = (yield* workspace.looks(orgId)).find((one) => one.name === name)!;
  return { orgId, name, commit };
});
const pageOf = (data: PrintDocumentData) => ({
  data,
  files: data.company.logo === null ? [] : [{ name: data.company.logo, bytes: INVENTED_LOGO }],
  day: "2026-12-03",
  country: "GB",
  decimal: ".",
});
const said = (drawn: string | { readonly files: ReadonlyArray<{ pages: number | null }> }) =>
  typeof drawn === "string" ? drawn : drawn.files[0]!.pages;

/** The page a look that changes nothing would print, as its PDF gives it back. */
const readBack = (data: PrintDocumentData): PageText => [
  [...mustSay(data).together.flatMap((one) => one.parts), ...mustSay(data).said].map((text) => ({
    text,
    apart: true,
  })),
];
const without = (page: PageText, text: string): PageText =>
  page.map((runs) => runs.filter((run) => run.text !== text));
const instead = (page: PageText, text: string, other: string): PageText =>
  page.map((runs) => runs.map((run) => (run.text === text ? { ...run, text: other } : run)));

describe("what a look may change", () => {
  const data = inventedPage(4);
  const page = readBack(data);
  const why = (changed: PageText, of = data) => lookProblem(of, changed, ".");

  it("lets it change nothing a page says", () => {
    assert.isUndefined(why(page));
    assert.strictEqual(why(without(page, "VAT at 5%")), "it leaves out “VAT at 5%”");
    assert.strictEqual(why(without(page, "2 Jan 2027")), "it leaves out “2 Jan 2027”");
    assert.strictEqual(why(without(page, "Sample Bank")), "it leaves out “Sample Bank”");
    assert.strictEqual(why(instead(page, "£726.10", "£72.61")), "it leaves out “£726.10”");
    // Whole amounts may lose their zeros, and nothing else.
    assert.isUndefined(why(instead(page, "£3,000.00", "£3,000")));
    assert.isString(why(instead(page, "£726.10", "£726")));
    assert.isString(why(instead(page, "\u2212£1,687.35", "£1,687.35")));
    // Every amount is there, each beside the wrong thing.
    const swapped = instead(instead(page, "£726.10", "x"), "£15.75", "£726.10");
    assert.strictEqual(
      why(instead(swapped, "x", "£15.75")),
      "it doesn't show “VAT at 20%” and “£726.10” side by side",
    );
  });

  it("lets it add words, a row's number and a page's, but no other number", () => {
    const add = (...texts: ReadonlyArray<string>) => [
      [...page[0]!, ...texts.map((text) => ({ text, apart: true }))],
    ];
    assert.isUndefined(why(add("Thank you", "1", "2", "3", "4", "Page 1 of 1", "£3,000")));
    assert.strictEqual(
      why(add("Total", "£9,999.00")),
      "it says “£9,999.00”, which its record doesn't",
    );
    // A quantity of 2 is no amount of £2.
    assert.isString(why(add("£2")));
    assert.isString(why(add("7")));
  });

  it("reads an amount in the way of its country, and a row its page ended in", () => {
    const abroad = {
      ...data,
      totals: [{ label: "Summe", value: "1.200,00\u00a0€", big: true }],
    };
    const german = readBack(abroad);
    const short = instead(german, "1.200,00\u00a0€", "1.200\u00a0€");
    assert.isUndefined(lookProblem(abroad, short, ","));
    assert.isString(lookProblem(abroad, instead(german, "1.200,00\u00a0€", "1\u00a0€"), ","));
    const runs = page[0]!;
    const cut = runs.findIndex((run) => run.text.startsWith("Hand-lettered"));
    const foot = { text: "Signs that last.", apart: true };
    const over: PageText = [
      [
        ...runs.slice(0, cut),
        { text: "Hand-lettered shop", apart: true },
        ...runs.slice(cut + 1, cut + 4),
        foot,
      ],
      [{ text: "sign, two coats", apart: true }, ...runs.slice(cut + 4)],
    ];
    assert.isUndefined(why(over));
  });

  it("picks a page's own look before its Space's, and that before the company's", () => {
    const look = (space: string | null, page: string | null) => ({ look: { space, page } });
    const all = [look(null, null), look("shop", null), look("shop", "bill")];
    assert.strictEqual(lookFor(all, "shop", "bill"), all[2]);
    assert.strictEqual(lookFor(all, "shop", "slip"), all[1]);
    assert.strictEqual(lookFor(all, "trips", "bill"), all[0]);
    assert.isUndefined(lookFor(all.slice(1), "trips", "bill"));
  });
});

describe.skipIf(typst === undefined)("a look drawn by Typst", () => {
  it.live("prints an invented page in full, over one sheet and over two", () =>
    Effect.gen(function* () {
      const renderer = yield* Render.AvalonDocRenderer;
      const look = yield* keep(DARK_LOOK);
      assert.isUndefined(yield* lookFails(renderer, look));
      for (const [lines, pages] of [
        [4, 1],
        [22, 2],
      ] as const) {
        const drawn = yield* drawLook(renderer, look, pageOf(inventedPage(lines)));
        assert.strictEqual(said(drawn), pages);
        if (out !== undefined && typeof drawn !== "string")
          yield* (yield* FileSystem.FileSystem).writeFile(
            `${out}/dark-${pages}.pdf`,
            drawn.files[0]!.bytes,
          );
      }
    }).pipe(Effect.provide(layer)),
  );

  it.live("can be the plain page itself, in any script", () =>
    Effect.gen(function* () {
      const renderer = yield* Render.AvalonDocRenderer;
      const look = yield* keep(PRINT_TEMPLATE);
      assert.isUndefined(yield* lookFails(renderer, look));
      const data = inventedPage(4);
      const abroad = {
        ...data,
        party: { label: "إلى", name: "शर्मा एंड संस", lines: ["Łódź, Ελλάδα, Київ"] },
      };
      assert.strictEqual(said(yield* drawLook(renderer, look, pageOf(abroad))), 1);
      const nameless = PRINT_TEMPLATE.replace('text(weight: "bold", d.party.name)', "[]");
      assert.include(
        String(yield* drawLook(renderer, yield* keep(nameless), pageOf(abroad))),
        "it leaves out",
      );
    }).pipe(Effect.provide(layer)),
  );

  it.live.each([
    [
      "drops a tax line",
      DARK_LOOK.replace("..d.totals.map", '..d.totals.filter(x => not x.label.contains("5%")).map'),
      "it leaves out “VAT at 5%”",
    ],
    [
      "alters an amount",
      DARK_LOOK.replace("#let short(s) = s", '#let short(s) = s.replace("4,687", "4,678")'),
      "it leaves out “£4,687.35”",
    ],
    ["prints a total of its own", `${DARK_LOOK}\nTotal £9,999.00`, "it says “£9,999.00”"],
    [
      "hides a total in the page's own colour",
      DARK_LOOK.replace("text(size: 24pt, short", "text(size: 24pt, fill: night, short"),
      "it leaves out “£4,687.35”",
    ],
    [
      "never ends",
      `#for a in range(100000) { for b in range(100000) { let _ = calc.rem(a * b, 7) } }\n${DARK_LOOK}`,
      "it takes too long to make",
    ],
    ["reads a file of the host", `#read("/etc/hostname")\n${DARK_LOOK}`, "file not found"],
    ["reads outside its folder", `#read("../../../../secrets")\n${DARK_LOOK}`, "line 1"],
  ] as const)("isn't used when it %s", ([, template, why]) =>
    Effect.gen(function* () {
      const renderer = yield* Render.AvalonDocRenderer;
      const drawn = yield* drawLook(renderer, yield* keep(template), pageOf(inventedPage(4)));
      assert.include(String(drawn), why);
    }).pipe(Effect.provide(layer)),
  );
});

describe("a look in the workspace", () => {
  it.effect("is used only as it was offered last, and undone, removed and brought back", () =>
    Effect.gen(function* () {
      const workspace = yield* Workspace.AvalonWorkspace;
      const vcs = yield* Vcs.VcsProcess;
      assert.deepStrictEqual(yield* workspace.looks(orgId), []);
      yield* keep("first");
      const root = yield* workspace.root(orgId);
      const treeNow = Effect.map(
        vcs.run({
          operation: "looks.test",
          command: "git",
          cwd: root,
          args: ["rev-parse", "main^{tree}"],
        }),
        ({ stdout }) => stdout.trim(),
      );
      const first = yield* treeNow;
      yield* keep("second");
      const names = Effect.map(workspace.looks(orgId), (all) => all.map((one) => one.name));

      yield* workspace.offerLook(orgId, "dark-look", yield* treeNow);
      yield* workspace.offerLook(orgId, "dark-look", first);
      const old = yield* workspace.putLook(orgId, "dark-look", yield* treeNow, owner);
      assert.strictEqual(old._tag, "refused");
      const put = yield* workspace.putLook(orgId, "dark-look", first, owner);
      assert.strictEqual(put._tag, "undone");
      assert.strictEqual(yield* treeNow, first);
      assert.strictEqual(
        (yield* workspace.putLook(orgId, "dark-look", null, owner))._tag,
        "undone",
      );
      assert.deepStrictEqual(yield* names, []);
      const gone = Effect.map(workspace.goneLooks(orgId), (all) => all.map((one) => one.name));
      assert.deepStrictEqual(yield* gone, ["dark-look"]);
      const verify = () => Effect.undefined;
      yield* workspace.undoRecipe(orgId, "dark-look", owner, verify);
      assert.deepStrictEqual(yield* names, ["dark-look"]);
      assert.deepStrictEqual(yield* gone, []);
      assert.strictEqual(yield* treeNow, first);
    }).pipe(Effect.provide(layer)),
  );
});
