import * as NodeNet from "node:net";
import * as NodeZlib from "node:zlib";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AvalonChatError, AvalonOrgId } from "@t3tools/contracts/avalonChat";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import { ServerConfig } from "../../config.ts";
import * as Vcs from "../../vcs/VcsProcess.ts";
import { openPdfPageDocument } from "../lead/turn/pdfPageImages.ts";
import { styleOf } from "../spaceEngine/prints/look.ts";
import { PRINT_TEMPLATE } from "../spaceEngine/prints/template.ts";
import { runCapped } from "../runCapped.ts";
import { decodeProblem } from "./brand.ts";
import { sampleInputs } from "./recipeLabels.ts";
import * as Render from "./render.ts";
import { STARTER_FILES } from "./starter.ts";
import { AvalonToolchain } from "./toolchain.ts";
import * as Workspace from "./workspace.ts";

// A Typst 0.15.1 binary on this machine, if the run names one; the cases needing it skip without.
const typst = process.env.AVALON_TEST_TYPST;
const orgId = AvalonOrgId.make("org-render");
const toolchain = Layer.succeed(AvalonToolchain, {
  ensure: () =>
    typst === undefined
      ? Effect.fail(new AvalonChatError({ reason: "unavailable", message: "no Typst here" }))
      : Effect.succeed(typst),
  present: () => Effect.succeed(typst),
  fonts: () => Effect.succeed([]),
});
const layerOf = (limits = Render.RENDER_LIMITS) =>
  Render.makeLayer(limits).pipe(
    Layer.provideMerge(toolchain),
    Layer.provideMerge(Workspace.layer),
    Layer.provideMerge(Vcs.layer),
    Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "avalon-render-" })),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

/** Everything a record's page may say, unsaid. */
const EMPTY_PAGE = {
  heading: "Invoice",
  title: null,
  stamp: null,
  serial: "1",
  unnumbered: false,
  dates: [],
  facts: [],
  tables: [],
  totals: [],
  inWords: null,
  below: [],
  notes: [],
  foot: null,
  printedOn: null,
  pay: [],
  sign: null,
  paper: "a4",
  company: {
    name: "Tidewater",
    subtitle: null,
    address: [],
    lines: [],
    logo: null,
    primaryColor: null,
    secondaryColor: null,
    font: null,
    footer: null,
  },
};

/** A recipe committed to the workspace as an agent's change would be. */
const commitRecipe = (name: string, files: Readonly<Record<string, string>>, link?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const vcs = yield* Vcs.VcsProcess;
    const workspace = yield* Workspace.AvalonWorkspace;
    yield* workspace.recipes(orgId);
    const root = yield* workspace.root(orgId);
    const git = (...args: ReadonlyArray<string>) =>
      vcs.run({
        operation: "AvalonRenderTest.git",
        command: "git",
        cwd: root,
        args: ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
        env: { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" },
      });
    yield* fs.makeDirectory(`${root}/recipes/${name}`, { recursive: true });
    const markdown = `---\nname: ${name}\ntitle: Probe\ndescription: A probe.\noutputs: [probe.pdf]\ninputs:\n  note: { type: text }\n---\nProbe.\n`;
    for (const [file, text] of Object.entries({ "RECIPE.md": markdown, ...files }))
      yield* fs.writeFileString(`${root}/recipes/${name}/${file}`, text);
    if (link !== undefined) yield* fs.symlink(link, `${root}/recipes/${name}/linked.txt`);
    yield* git("add", "--all");
    yield* git("commit", "-qm", `Add ${name}`);
    return (yield* workspace.recipes(orgId)).find((one) => one.name === name)!;
  });
const starter = (name: string) =>
  Effect.gen(function* () {
    const recipes = yield* (yield* Workspace.AvalonWorkspace).recipes(orgId);
    const recipe = recipes.find((one) => one.name === name)!;
    const inputs = sampleInputs(recipe, STARTER_FILES[`recipes/${name}/sample.json`]);
    if (typeof inputs === "string") return yield* Effect.die(inputs);
    // Rendered with no logo: a sample's stand-in text is no file in the root.
    const logos = recipe.inputs.filter((input) => input.from === "company.logo");
    return {
      recipe,
      inputs: { ...inputs, ...Object.fromEntries(logos.map((input) => [input.name, null])) },
    };
  });
const render = (
  recipe: Workspace.StoredRecipe,
  inputs: Render.RenderRequest["inputs"] = { note: "hello" },
) =>
  Effect.flatMap(Render.AvalonDocRenderer, (renderer) =>
    renderer.render({ orgId, recipe, commit: recipe.commit, inputs, day: "2026-11-12" }),
  );
const reason = (rendered: Render.Rendered) =>
  rendered._tag === "failed" ? rendered.reason : "made a file";

it.live("caps Typst wrapper CPU time wherever the host allows it", () =>
  Effect.gen(function* () {
    const limited = Render.limitedCommand("/bin/sh", ["-c", "while :; do :; done"], {
      cpuSeconds: 1,
      addressSpaceKiB: undefined,
    });
    const spun = yield* runCapped({
      ...limited,
      env: {},
      cwd: "/",
      timeoutMs: 10_000,
      maxStdout: 1000,
    });
    assert.deepStrictEqual(spun._tag === "exited" ? spun.signal : spun._tag, "SIGXCPU");
    // A child that ignores the signal is still killed at the hard limit, a second later.
    if ((yield* HostProcess.Platform) === "linux") {
      const deaf = Render.limitedCommand("/bin/sh", ["-c", "trap '' XCPU; while :; do :; done"], {
        cpuSeconds: 1,
        addressSpaceKiB: undefined,
      });
      const held = yield* runCapped({
        ...deaf,
        env: {},
        cwd: "/",
        timeoutMs: 10_000,
        maxStdout: 1000,
      });
      assert.deepStrictEqual(held._tag === "exited" ? held.signal : held._tag, "SIGKILL");
    }
  }),
);

it.layer(layerOf())("AvalonDocRenderer", (it) => {
  it.effect("refuses a recipe whose folder holds a link, before anything runs", () =>
    Effect.gen(function* () {
      const recipe = yield* commitRecipe(
        "linked",
        { "template.typ": '#read("linked.txt")' },
        "/etc/hosts",
      );
      assert.match(reason(yield* render(recipe)), /linked\.txt is a link or a submodule/);
    }),
  );

  it.effect("removes the render folders a crash left, and follows no link out of them", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { stateDir } = yield* ServerConfig;
      const renders = `${stateDir}/kin/renders`;
      const outside = yield* fs.makeTempDirectoryScoped({ prefix: "avalon-outside-" });
      yield* fs.writeFileString(`${outside}/keep.txt`, "invented");
      yield* fs.makeDirectory(`${renders}/r-left`, { recursive: true });
      yield* fs.writeFileString(`${renders}/r-left/inputs.json`, "{}");
      yield* fs.symlink(outside, `${renders}/r-link`);
      yield* fs.symlink(outside, `${renders}/r-left/linked`);
      yield* Effect.provide(Effect.void, Layer.fresh(Render.layer));
      assert.deepStrictEqual(
        [
          yield* fs.exists(`${renders}/r-left`),
          yield* fs.exists(`${renders}/r-link`),
          yield* fs.readFileString(`${outside}/keep.txt`),
        ],
        [false, false, "invented"],
      );
      // A render folder that is itself a link is left alone, and so is what it points at.
      yield* fs.makeDirectory(`${outside}/r-elsewhere`);
      yield* fs.remove(renders, { recursive: true });
      yield* fs.symlink(outside, renders);
      yield* Effect.provide(Effect.void, Layer.fresh(Render.layer));
      assert.isTrue(yield* fs.exists(`${outside}/r-elsewhere`));
      yield* fs.remove(renders);
    }).pipe(Effect.scoped),
  );

  it.effect("writes a table recipe's files itself, with no Typst", () =>
    Effect.gen(function* () {
      const recipe = yield* commitRecipe("stock", {
        "RECIPE.md": `---
name: stock
title: Stock
description: What is on the shelf.
kind: table
outputs: ["stock-{month}.xlsx", "shelf-{month}.csv"]
inputs:
  month: { type: month }
  shelf: { type: table, columns: { what: text, left: integer } }
workbook: "stock-{month}.xlsx"
sheets:
  - name: Shelf
    input: shelf
    file: "shelf-{month}.csv"
    columns:
      - { header: What, field: what }
      - { header: Left, field: left }
---
What is left.
`,
      });
      const rendered = yield* render(recipe, {
        month: "2026-10",
        shelf: [{ what: "Lamps", left: 4 }],
      });
      assert.deepStrictEqual(
        rendered._tag === "made" ? rendered.files.map((file) => file.name) : reason(rendered),
        ["stock-2026-10.xlsx", "shelf-2026-10.csv"],
      );
    }),
  );

  it.effect.skipIf(typst === undefined)(
    "draws a logo once as documents do, and says why one whose image data is garbage won't",
    () =>
      Effect.gen(function* () {
        const renderer = yield* Render.AvalonDocRenderer;
        const chunk = (type: string, data: Uint8Array) => {
          const out = new Uint8Array(12 + data.length);
          const view = new DataView(out.buffer);
          view.setUint32(0, data.length);
          out.set(new TextEncoder().encode(type), 4);
          out.set(data, 8);
          view.setUint32(8 + data.length, NodeZlib.crc32(out.subarray(4, 8 + data.length)));
          return out;
        };
        const header = new Uint8Array([0, 0, 0, 40, 0, 0, 0, 12, 8, 2, 0, 0, 0]);
        const png = new Uint8Array(
          [
            new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
            chunk("IHDR", header),
            chunk("IDAT", NodeZlib.deflateSync(new Uint8Array((40 * 3 + 1) * 12))),
            chunk("IEND", new Uint8Array()),
          ].flatMap((part) => [...part]),
        );
        // Every marker in place, so the bytes check passes; only drawing it finds the garbage.
        const garbled = new Uint8Array([
          0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x0c, 0x00, 0x28, 0x03, 0x01, 0x22, 0x00,
          0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xda, 0x00, 0x0c, 0x03, 0x01, 0x00, 0x02, 0x11,
          0x03, 0x11, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0x8a, 0x28, 0xff, 0xd9,
        ]);
        assert.deepStrictEqual(
          [
            yield* decodeProblem(png, "image/png"),
            yield* decodeProblem(garbled, "image/jpeg"),
            yield* renderer.drawable({ bytes: png, extension: "png" }),
          ],
          [undefined, undefined, undefined],
        );
        assert.isString(yield* renderer.drawable({ bytes: garbled, extension: "jpg" }));
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "breaks a name with no spaces in a record's page, so it runs over nothing",
    () =>
      Effect.gen(function* () {
        const renderer = yield* Render.AvalonDocRenderer;
        const pagesWith = Effect.fnUntraced(function* (name: string) {
          const made = yield* renderer.sheet({
            template: PRINT_TEMPLATE,
            data: { ...EMPTY_PAGE, party: { label: "To", name, lines: [] } },
            files: [],
            day: "2026-11-20",
          });
          assert(made._tag === "made", JSON.stringify(made));
          return made.files[0]!.pages;
        });
        assert.strictEqual(yield* pagesWith("Kaveri Foods"), 1);
        assert.isAbove((yield* pagesWith("Kaverifoods".repeat(800))) ?? 0, 1);
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "draws a record's page in a look of its own, a long one over as many sheets as it takes",
    () =>
      Effect.gen(function* () {
        const renderer = yield* Render.AvalonDocRenderer;
        const look = styleOf(
          {
            page: "#101312",
            text: "#f5efe0",
            top: "heading",
            table: "band",
            foot: "page",
            bigTotal: true,
          },
          "#7fd8b5",
        );
        const drawn = Effect.fnUntraced(function* (whats: ReadonlyArray<string>) {
          const columns = ["What", "Amount"].map((label) => ({ label, align: "left" }));
          const rows = whats.map((what) => [what, "$10.00"]);
          const made = yield* renderer.sheet({
            template: PRINT_TEMPLATE,
            data: {
              ...EMPTY_PAGE,
              party: null,
              tables: [{ label: "Lines", columns, wide: 0, rows }],
              totals: [{ label: "Total", value: "$600.00", big: true }],
              pay: ["Sample Bank"],
              look,
            },
            files: [],
            day: "2026-11-20",
          });
          assert(made._tag === "made", JSON.stringify(made));
          return made.files[0]!;
        });
        const lines = (count: number) => Array.from({ length: count }, (_, at) => `Line ${at + 1}`);
        const pages: Array<number | null> = [];
        for (const count of [1, 12, 60]) pages.push((yield* drawn(lines(count))).pages);
        assert.deepStrictEqual(pages, [1, 1, 3]);
        // Items longer than a sheet break over it, and end above how to pay, on the page with it.
        for (const what of [
          "Survey of the works. ".repeat(75),
          "Survey of the works. ".repeat(600),
        ]) {
          const { bytes } = yield* drawn([what, `${what}Endmost`]);
          const last = yield* Effect.promise(async () => {
            const task = await openPdfPageDocument(bytes);
            const document = await task.promise;
            const { items } = await (await document.getPage(document.numPages)).getTextContent();
            await task.destroy();
            return items.flatMap((one) => ("str" in one ? [one] : []));
          });
          const heightOf = (word: string) =>
            last.find((one) => one.str.includes(word))?.transform[5] as number;
          assert.isAbove(heightOf("Endmost"), heightOf("Sample Bank") + 10);
        }
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "renders the same bytes from the same inputs, recipe commit and day",
    () =>
      Effect.gen(function* () {
        const { recipe, inputs } = yield* starter("report");
        const first = yield* render(recipe, inputs);
        const second = yield* render(recipe, inputs);
        assert.deepStrictEqual(
          first._tag === "made" && second._tag === "made"
            ? first.files[0]!.sha256 === second.files[0]!.sha256
            : reason(first),
          true,
        );
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "lets a template read its own folder and inputs, and nothing outside its root",
    () =>
      Effect.gen(function* () {
        const own = yield* commitRecipe("own", {
          "template.typ": '#let d = json("/inputs.json")\n#read("/recipe/note.txt") #d.note',
          "note.txt": "own file",
        });
        assert.strictEqual(reason(yield* render(own)), "made a file");
        const climbing = yield* commitRecipe("climbing", {
          "template.typ": '#read("../../../../../../../../../etc/hosts")',
        });
        assert.match(reason(yield* render(climbing)), /escape|outside/i);
        // An absolute path means the render folder's own, where there is no /etc.
        const absolute = yield* commitRecipe("absolute", { "template.typ": '#read("/etc/hosts")' });
        assert.match(reason(yield* render(absolute)), /not found|does not exist/i);
        const broken = yield* commitRecipe("broken", { "template.typ": "#let x = (" });
        assert.match(reason(yield* render(broken)), /^probe\.pdf: template\.typ line 1:/);
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "puts the logo in the root only for a recipe that reads it, and shows the first page",
    () =>
      Effect.gen(function* () {
        const logo = {
          bytes: new TextEncoder().encode(
            '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0A5C8F"/></svg>',
          ),
          extension: "svg",
        };
        const markdown = (name: string, reads: boolean) =>
          `---\nname: ${name}\ntitle: Probe\ndescription: A probe.\noutputs: [probe.pdf]\ninputs:\n  note: { type: text }\n${reads ? "  logo: { type: text, from: company.logo, required: false }\n" : ""}---\nProbe.\n`;
        const template = '#image("/brand/logo.svg", width: 2cm)\n#json("/inputs.json").note';
        const reads = yield* commitRecipe("branded", {
          "RECIPE.md": markdown("branded", true),
          "template.typ": template,
        });
        const shown = yield* Effect.flatMap(Render.AvalonDocRenderer, (renderer) =>
          renderer.render({
            orgId,
            recipe: reads,
            commit: reads.commit,
            inputs: { note: "hello", logo: "/brand/logo.svg" },
            day: "2026-11-12",
            logo,
            page: true,
          }),
        );
        assert.deepStrictEqual(
          shown._tag === "made"
            ? [shown.files.map((file) => file.name), shown.page?.name, shown.page?.mimeType]
            : [reason(shown)],
          [["probe.pdf"], "probe-page-1.png", "image/png"],
        );
        // A recipe that doesn't declare the logo finds no file there, though Avalon was given one.
        const sneaks = yield* commitRecipe("sneaks", {
          "RECIPE.md": markdown("sneaks", false),
          "template.typ": template,
        });
        const refused = yield* Effect.flatMap(Render.AvalonDocRenderer, (renderer) =>
          renderer.render({
            orgId,
            recipe: sneaks,
            commit: sneaks.commit,
            inputs: { note: "hello" },
            day: "2026-11-12",
            logo,
          }),
        );
        assert.match(reason(refused), /not found|does not exist/i);
      }),
  );

  it.effect.skipIf(typst === undefined)(
    "imports no package and makes no connection to fetch one",
    () =>
      Effect.gen(function* () {
        const connections = { count: 0 };
        const server = NodeNet.createServer((socket) => {
          connections.count += 1;
          socket.destroy();
        });
        const port = yield* Effect.callback<number>((resume) => {
          server.listen(0, "127.0.0.1", () => {
            const address = server.address();
            resume(
              Effect.succeed(typeof address === "object" && address !== null ? address.port : 0),
            );
          });
        });
        const fs = yield* FileSystem.FileSystem;
        const root = yield* fs.realPath(
          yield* fs.makeTempDirectoryScoped({ prefix: "avalon-typst-" }),
        );
        yield* fs.makeDirectory(`${root}/recipe`);
        yield* fs.writeFileString(
          `${root}/recipe/template.typ`,
          '#import "@preview/cetz:0.3.0": *\nhello',
        );
        const run = yield* runCapped({
          command: typst!,
          args: Render.typstArgs({ root, output: "probe.pdf", creationTimestamp: 0 }),
          env: Render.typstEnv(`http://127.0.0.1:${port}`),
          cwd: root,
          timeoutMs: 20_000,
          maxStdout: 1024 * 1024,
        });
        server.close();
        assert.deepStrictEqual(
          [run._tag, run._tag === "exited" ? run.code : null, connections.count],
          ["exited", 1, 0],
        );
        assert.isFalse(yield* fs.exists(`${root}/.no-packages`));
      }).pipe(Effect.scoped),
  );
});

it.layer(layerOf({ ...Render.RENDER_LIMITS, timeoutMs: 1500, pdfBytes: 64 * 1024 }))(
  "AvalonDocRenderer caps",
  (it) => {
    it.effect.skipIf(typst === undefined)(
      "stops a template that runs forever or makes too much, and makes nothing",
      () =>
        Effect.gen(function* () {
          const forever = yield* commitRecipe("forever", {
            "template.typ": "#for i in range(100000) { for j in range(100000) {} }",
          });
          assert.match(reason(yield* render(forever)), /ran over 1\.5 seconds/);
          const huge = yield* commitRecipe("huge", {
            "template.typ": "#for i in range(300) [#lorem(500) #pagebreak()]",
          });
          assert.match(reason(yield* render(huge)), /made more than/);
        }),
    );
  },
);
