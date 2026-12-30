// oxlint-disable effecttsgo/node-builtin-import -- fixtures plant links and odd files the way a worker could.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { vi } from "vite-plus/test";
import * as Effect from "effect/Effect";

import { takeFile, typeMismatch } from "./returnPath.ts";
import { types, zip } from "./zip.testkit.ts";

const pdf = Buffer.from(
  "%PDF-1.7\n1 0 obj << /Type /Page >> endobj\n2 0 obj << /Type /Pages >> endobj\n%%EOF\n",
);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const xlsx = zip([
  [
    "[Content_Types].xml",
    types(
      "xl/workbook.xml",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
    ),
  ],
  ["xl/workbook.xml", "<workbook/>"],
]);

const worktree = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "avalon-return-"))),
  (root) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
);

it("checks leading bytes and text", async () => {
  assert.isUndefined(await typeMismatch("pdf", pdf));
  assert.isDefined(
    await typeMismatch("xlsx", Buffer.from("PK\x03\x04[Content_Types].xml word/document.xml")),
  );
  assert.isUndefined(await typeMismatch("xlsx", xlsx));
  assert.strictEqual(
    await typeMismatch("csv", Buffer.from([0x61, 0x00, 0x62])),
    "it isn't plain UTF-8 text",
  );
  assert.isDefined(await typeMismatch("json", Buffer.from("{not json")));
  // A cell a spreadsheet would run as a formula, unless it is a plain number or starts with '.
  assert.isUndefined(
    await typeMismatch("csv", Buffer.from('a,-5,"1,000.50",+3.5\r\n\'=1+1,"\'@x","a ""=q"""\r\n')),
  );
  const fix =
    "a spreadsheet would run it as a formula. Write that cell with a leading ' (as the starter recipes do) or as a plain number";
  for (const [csv, where] of [
    ["a,b\r\nc,=1+1\r\n", 'row 2, column 2 starts with "="'],
    ['"=HYPERLINK(""x"")",b\n', 'row 1, column 1 starts with "="'],
    ["a,@SUM(A1)", 'row 1, column 2 starts with "@"'],
    ["a\n-x", 'row 2, column 1 starts with "-"'],
    ["+cmd", 'row 1, column 1 starts with "+"'],
    ['"\tx"', "row 1, column 1 starts with a tab"],
    ['"\rx"', "row 1, column 1 starts with a carriage return"],
    ["a,  =1", 'row 1, column 2 starts with "="'],
  ] as const)
    assert.strictEqual(await typeMismatch("csv", Buffer.from(csv)), `${where}: ${fix}`, csv);
});

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const XL = 'xmlns:xlink="http://www.w3.org/1999/xlink"';
it("requires exact file signatures, not just the name or first few bytes", async () => {
  for (const [extension, bytes, accepted] of [
    ["png", png.subarray(0, 8), true],
    ["png", png.subarray(0, 7), false],
    ["png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0]), false],
    ["jpg", Buffer.from([0xff, 0xd8, 0xff]), true],
    ["jpeg", Buffer.from([0xff, 0xd8, 0xff]), true],
    ["jpeg", Buffer.from([0xff, 0xd8]), false],
    ["jpeg", Buffer.from([0xff, 0xd8, 0x00]), false],
    ["webp", Buffer.from("RIFF1234WEBP"), true],
    ["webp", Buffer.from("RIFF1234WEB"), false],
    ["webp", Buffer.from("RIFFWEBPxxxx"), false],
    ["webp", Buffer.from("RIFX1234WEBP"), false],
    ["png", Buffer.from("GIF89a"), false],
    ["png", Buffer.from("<svg></svg>"), false],
    ["pdf", Buffer.from("%PDF-"), true],
    ["pdf", Buffer.from("%PDF"), false],
    ["pdf", Buffer.from(" %PDF-"), false],
    ["pdf", png, false],
  ] as const) {
    assert.strictEqual(
      (await typeMismatch(extension, bytes)) === undefined,
      accepted,
      `${extension}: ${bytes.toString("hex")}`,
    );
  }
});

it("takes an SVG only when it parses as a drawing made of listed parts", async () => {
  const svg = (body: string, root = `<svg ${NS} ${XL} viewBox="0 0 10 10">`) =>
    Buffer.from(`${root}${body}</svg>`);
  // What recipes, Typst and charting libraries write.
  for (const body of [
    '<rect fill="#000" width="1" height="1"/>',
    '<defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect fill="url(#g)" style="stroke: url( \'#g\' ); fill-opacity: .5"/>',
    '<defs><symbol id="a"><path d="M0 0L1 1"/></symbol></defs><use xlink:href="#a" x="1"/><use href=" #a"/>',
    '<style type="text/css"><![CDATA[ *{stroke-linejoin: round;} @media print { rect { fill: #000 } } ]]></style><text x="1" xml:space="preserve">a &amp; b &#x41;<tspan>c@d</tspan></text>',
    "<!-- a comment --><g><title>t</title><desc>d</desc></g>",
  ])
    assert.isUndefined(await typeMismatch("svg", svg(body)), body);
  assert.isUndefined(
    await typeMismatch("svg", Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<svg ${NS}/>`)),
  );
  const refused = [
    ["<script>alert(1)</script>", "<script>"],
    ['<s:script xmlns:s="http://www.w3.org/2000/svg">alert(1)</s:script>', "<s:script>"],
    ["<SCRIPT>alert(1)</SCRIPT>", "<SCRIPT>"],
    ['<g><script xlink:href="data:,alert(1)"/></g>', "<script>"],
    [
      '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>',
      "<foreignObject>",
    ],
    ['<h:iframe xmlns:h="http://www.w3.org/1999/xhtml"/>', "<h:iframe>, which isn't SVG"],
    ['<rect onload="x()"/>', "an onload attribute"],
    ['<rect ONLOAD="x()"/>', "an ONLOAD attribute"],
    [
      '<rect ev:event="click" xmlns:ev="http://www.w3.org/2001/xml-events"/>',
      "an ev:event attribute",
    ],
    ['<a href="https://example.invalid">x</a>', "<a>"],
    ['<image href="data:image/png;base64,AA=="/>', "<image>"],
    ['<use href="https://example.invalid/x.svg#a"/>', "a link to something outside the file"],
    ['<use xlink:href="&#x68;ttps://example.invalid#a"/>', "a link to something outside the file"],
    ['<use href="javascript:alert(1)"/>', "a link to something outside the file"],
    ['<set attributeName="href" to="javascript:alert(1)"/>', "<set>"],
    ['<animate attributeName="href"/>', "<animate>"],
    ['<feImage href="https://example.invalid"/>', "<feImage>"],
    ['<rect fill="url(https://example.invalid/t.png)"/>', "a url() to something outside the file"],
    ["<rect fill=\"URL( '//example.invalid' )\"/>", "a url() to something outside the file"],
    ['<rect style="fill: url(x.svg#a)"/>', "a url() to something outside the file"],
    ["<rect style=\"background: image-set('x.png' 1x)\"/>", "CSS that loads or runs something"],
    ['<rect style="width: expression(alert(1))"/>', "CSS that loads or runs something"],
    ['<style>@import "https://example.invalid/t.css";</style>', "@import in its CSS"],
    ["<style>@im<!-- split -->port url(x.css);</style>", "@import in its CSS"],
    ["<style><![CDATA[@import url(x.css);]]></style>", "@import in its CSS"],
    ["<style>@im/**/port url(x.css);</style>", "@import in its CSS"],
    ["<style>@\\69mport url(x.css);</style>", "CSS escapes"],
    ["<style>@font-face { font-family: x }</style>", "@font-face in its CSS"],
    [
      "<style>rect { fill: url(&quot;x.png&quot;) }</style>",
      "a url() to something outside the file",
    ],
    ["<style>/* never closed </style>", "an unclosed CSS comment"],
    ["<style><g/></style>", "an element inside <style>"],
    ["<text>&xxe;</text>", "XML that isn't well formed"],
    ["<g>", "XML that isn't well formed"],
  ] as const;
  for (const [body, why] of refused)
    assert.strictEqual(await typeMismatch("svg", svg(body)), `it's an SVG with ${why}`, body);
  for (const [text, why] of [
    [`<!DOCTYPE svg [<!ENTITY x "y">]><svg ${NS}>&x;</svg>`, "a DOCTYPE"],
    [
      `<?xml-stylesheet href="https://example.invalid/t.css"?><svg ${NS}/>`,
      "a processing instruction",
    ],
    [`<?xml version="1.0" encoding="ISO-8859-1"?><svg ${NS}/>`, "an ISO-8859-1 encoding"],
    ['<svg viewBox="0 0 1 1"/>', "<svg>, which isn't SVG"],
    [`<g ${NS}><svg/></g>`, "no <svg> at its root"],
  ] as const)
    assert.strictEqual(
      await typeMismatch("svg", Buffer.from(text)),
      `it's an SVG with ${why}`,
      text,
    );
  assert.strictEqual(
    await typeMismatch("svg", Buffer.from("not xml")),
    "its bytes aren't an SVG file",
  );
});

it.effect(
  "takeFile refuses escaping symlinks (file and parent folder), traversal, and swaps while allowing normal files",
  () =>
    Effect.gen(function* () {
      const root = yield* worktree;
      const allowed = NodePath.join(root, "allowed");
      const state = NodePath.join(root, "server-state");
      NodeFS.mkdirSync(NodePath.join(allowed, "sub"), { recursive: true });
      NodeFS.mkdirSync(state, { recursive: true });
      const settingsPath = NodePath.join(state, "settings.json");
      NodeFS.writeFileSync(settingsPath, '{"secret":"invented-token"}');
      const normalPath = NodePath.join(allowed, "sub", "report.json");
      NodeFS.writeFileSync(normalPath, '{"ok":true}');

      // (a) symlinked final file -> refused
      const fileLink = NodePath.join(allowed, "link.json");
      NodeFS.symlinkSync(settingsPath, fileLink);
      const resFileLink = yield* takeFile(fileLink, {
        allowedRoots: [{ kind: "agent", path: allowed }],
      });
      assert.isFalse("bytes" in resFileLink, "symlinked final file must be refused");

      // (b) symlinked parent folder (`out-link -> state`) -> refused
      const dirLink = NodePath.join(allowed, "out-link");
      NodeFS.symlinkSync(state, dirLink);
      const resParentLink = yield* takeFile(NodePath.join(dirLink, "settings.json"), {
        allowedRoots: [{ kind: "agent", path: allowed }],
      });
      assert.isFalse("bytes" in resParentLink, "symlinked parent folder must be refused");

      // (c) `..` traversal and direct path outside allowed root -> refused with allowed-folder hint
      const resTraversal = yield* takeFile(`${allowed}/../server-state/settings.json`, {
        allowedRoots: [{ kind: "agent", path: allowed }],
      });
      assert.isFalse("bytes" in resTraversal, ".. traversal must be refused");
      const resOutside = yield* takeFile(settingsPath, {
        allowedRoots: [{ kind: "agent", path: allowed }],
      });
      assert.isFalse("bytes" in resOutside, "path outside allowedRoots must be refused");
      if (!("bytes" in resOutside)) {
        assert.include(resOutside.retry ?? "", allowed);
      }

      // (d) normal file inside folder -> works
      const resNormal = yield* takeFile(normalPath, {
        allowedRoots: [{ kind: "agent", path: allowed }],
      });
      assert.isTrue("bytes" in resNormal, "normal file inside allowed folder should succeed");
      if ("bytes" in resNormal) {
        assert.strictEqual(Buffer.from(resNormal.bytes).toString("utf8"), '{"ok":true}');
      }

      // S3: empty allowedRoots dies with RangeError instead of anchoring at `/`
      const emptyExit = yield* Effect.exit(takeFile(normalPath, { allowedRoots: [] }));
      assert.strictEqual(emptyExit._tag, "Failure");
    }).pipe(Effect.scoped),
);

it.effect("takeFile refuses a parent folder swapped to a symlink between check and open", () =>
  Effect.gen(function* () {
    const root = yield* worktree;
    const allowed = NodePath.join(root, "allowed");
    const sub = NodePath.join(allowed, "sub");
    const state = NodePath.join(root, "server-state");
    NodeFS.mkdirSync(sub, { recursive: true });
    NodeFS.mkdirSync(state, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(sub, "settings.json"), '{"safe":true}');
    NodeFS.writeFileSync(NodePath.join(state, "settings.json"), '{"secret":"invented-token"}');
    const subStat = NodeFS.lstatSync(sub, { bigint: true });

    let swapped = false;
    const open = NodeFS.promises.open.bind(NodeFS.promises);
    using _open = vi
      .spyOn(NodeFS.promises, "open")
      .mockImplementation(async (target: NodeFS.PathLike, flags?: string | number) => {
        const handle = await open(target, flags);
        if (!swapped) {
          const info = await handle.stat({ bigint: true });
          if (info.dev === subStat.dev && info.ino === subStat.ino) {
            swapped = true;
            NodeFS.renameSync(sub, `${sub}-old`);
            NodeFS.symlinkSync(state, sub);
          }
        }
        return handle;
      });

    const result = yield* takeFile(NodePath.join(sub, "settings.json"), {
      allowedRoots: [{ kind: "agent", path: allowed }],
    });
    assert.isTrue(swapped);
    assert.isFalse("bytes" in result, "swapped parent directory must be refused");
  }).pipe(Effect.scoped),
);
