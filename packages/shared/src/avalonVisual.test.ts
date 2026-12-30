import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import * as NodeVM from "node:vm";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_VISUAL_FRAMED_GUARD,
  AVALON_VISUAL_LIBRARIES,
  AVALON_VISUAL_OPEN,
  AVALON_VISUAL_OUTER_DOCUMENT,
  avalonVisualOuterDocument,
  avalonVisualTapUrl,
  AVALON_VISUAL_PAGE_GUIDE,
  avalonVisualContentSecurityPolicy,
  avalonVisualFileReferences,
  avalonVisualHost,
  avalonVisualHostUnicode,
  avalonVisualLibraryTag,
  avalonVisualPageDocument,
  avalonVisualPageRefusal,
  avalonVisualRepeats,
  readAvalonVisualPage,
  AVALON_VISUAL_FONT_ROUTE,
  avalonVisualSaveFile,
  readAvalonVisualMessage,
  resolveAvalonVisualFileReferences,
} from "./avalonVisual.ts";

describe("avalonVisualContentSecurityPolicy", () => {
  it("seals the page: no outside host anywhere until the owner allows one, and never for script or frames", () => {
    expect(avalonVisualContentSecurityPolicy("page")).toBe(
      "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'self'; style-src 'unsafe-inline'; img-src data: blob: 'self'; font-src data: 'self'; media-src data: blob: 'self'; connect-src 'none'; worker-src 'none'; child-src 'none'; frame-src 'none'; object-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'; webrtc 'block'; require-trusted-types-for 'script'; trusted-types default avalon; sandbox allow-scripts",
    );
    expect(avalonVisualContentSecurityPolicy("outer")).toBe(
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'self'; worker-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts",
    );
    const allowed = avalonVisualContentSecurityPolicy("page", [
      "tiles.example.com",
      // Anything that is not a bare host is dropped, so a stored row cannot widen a directive.
      "evil.example.com; script-src *",
      "*",
      "https://x.example.com",
    ]);
    expect(allowed).toContain("img-src data: blob: 'self' https://tiles.example.com;");
    expect(allowed).toContain("connect-src https://tiles.example.com;");
    expect(allowed).toContain("script-src 'unsafe-inline' 'unsafe-eval' 'self';");
    expect(allowed).toContain("frame-src 'none'");
    expect(allowed).not.toMatch(/evil|\*|x\.example/);
  });

  it("opens only the outside sources: https for styles, pictures, fonts, media and data, nothing else", () => {
    const directives = (policy: string) =>
      new Map(policy.split("; ").map((part) => [part.split(" ", 1)[0], part] as const));
    const sealed = directives(avalonVisualContentSecurityPolicy("page"));
    const open = directives(avalonVisualContentSecurityPolicy("page", AVALON_VISUAL_OPEN));
    const changed = [...open].filter(([name, value]) => sealed.get(name) !== value);
    expect(Object.fromEntries(changed)).toEqual({
      "style-src": "style-src 'unsafe-inline' https:",
      "img-src": "img-src data: blob: 'self' https:",
      "font-src": "font-src data: 'self' https:",
      "media-src": "media-src data: blob: 'self' https:",
      "connect-src": "connect-src https:",
    });
    expect([...open.keys()]).toEqual([...sealed.keys()]);
    expect(open.get("script-src")).toBe("script-src 'unsafe-inline' 'unsafe-eval' 'self'");
    expect(open.get("sandbox")).toBe("sandbox allow-scripts");
    expect(avalonVisualContentSecurityPolicy("outer", AVALON_VISUAL_OPEN)).toBe(
      avalonVisualContentSecurityPolicy("outer"),
    );
  });
});

describe("avalonVisualHost", () => {
  it.each([
    ["Tiles.Example.com", "tiles.example.com"],
    ["https://fonts.example.com/css?family=x", "fonts.example.com"],
    ["xn--bcher-kva.example", "xn--bcher-kva.example"],
  ])("reads %s as %s", (input, host) => expect(avalonVisualHost(input)).toBe(host));

  it.each([
    "localhost",
    "avalon-secret-q3.localhost",
    "printer.local",
    "db.internal",
    "nas.home.arpa",
    "router.lan",
    "localhost.localdomain",
    "10.0.0.1",
    "example.com:8443",
    "*.example.com",
    "http://example.com",
    "example.com; script-src *",
    "exa mple.com",
    "'self'",
    "",
  ])("refuses %s", (input) => expect(avalonVisualHost(input)).toBeNull());
});

/** What a page document hands the prelude's own `document.write`: the markup and the hosts. */
const writeCall = (page: string) => {
  const call = "<script>document.write(";
  expect(page.endsWith(")</script>")).toBe(true);
  return JSON.parse(
    `[${page.slice(page.lastIndexOf(call) + call.length, -")</script>".length)}]`,
  ) as [string, string];
};
const written = (page: string) => writeCall(page)[0];

describe("a reader's page outside a frame", () => {
  // The page's last script, run as a browser would, with a window that is or isn't framed.
  const writes = (page: string, framed: boolean) => {
    const script = page.slice(
      page.lastIndexOf("<script>") + "<script>".length,
      -"</script>".length,
    );
    const window: { parent?: unknown } = {};
    window.parent = framed ? {} : window;
    const calls: Array<unknown> = [];
    new Function("window", "document", script)(window, {
      write: (...a: unknown[]) => calls.push(a),
    });
    return calls.length;
  };

  // Over plain http the server can't tell a frame's request from a tab's; opened on its own a
  // sandboxed page's window is its own parent, and nothing would hold its navigation.
  it("writes the agent's markup only inside a frame", () => {
    const page = avalonVisualPageDocument("<p>hi</p>", [], { framed: true });
    expect(page.lastIndexOf(`<script>${AVALON_VISUAL_FRAMED_GUARD}document.write(`)).toBe(
      page.lastIndexOf("<script>"),
    );
    expect(writes(page, true)).toBe(1);
    expect(writes(page, false)).toBe(0);
  });

  // The round-two review: comments a browser closes at once put the agent's script ahead of the
  // prelude and the guard, raw, when the page's own doctype was echoed.
  it.each(["<!-->", "<!--->", "<!-- --!>"])(
    "runs nothing the agent wrote ahead of the prelude, even after %s",
    (opener) => {
      const page = avalonVisualPageDocument(
        `${opener}<script>evil()</script><!-- --><!doctype html><html><head></head><body>hi</body></html>`,
        [],
        { framed: true },
      );
      expect(page.startsWith('<!doctype html><script>(function(){"use strict";')).toBe(true);
      expect(page.split("<script>").length).toBe(3);
      expect(writes(page, false)).toBe(0);
    },
  );

  it("is written top-level for the picture renderer, which asks for no frame", () => {
    expect(writes(avalonVisualPageDocument("<p>hi</p>"), false)).toBe(1);
  });
});

describe("avalonVisualPageDocument", () => {
  it("puts the theme and the helper ahead of the agent's markup and leaves that markup alone", () => {
    const html =
      '<!doctype html><html><head><title>x</title></head><body><p onclick="go()">hi</p></body></html>';
    const page = written(avalonVisualPageDocument(html));
    const helper = page.indexOf('<style id="avalon-visual">');
    expect(page.indexOf('<style id="t3-theme">')).toBeGreaterThan(-1);
    expect(helper).toBeGreaterThan(page.indexOf('<style id="t3-theme">'));
    expect(helper).toBeLessThan(page.indexOf("<title>"));
    expect(
      page.endsWith('<title>x</title></head><body><p onclick="go()">hi</p></body></html>'),
    ).toBe(true);
    expect(page).toContain("window.avalon=");
  });

  it("hands every byte the agent wrote to the prelude, and none of it can close the script early", () => {
    for (const html of [
      "<script>first()</script><p>no head</p></script><script>evil()</script>",
      "<!-- note --><!DOCTYPE html><script>first()</script>",
    ]) {
      const page = avalonVisualPageDocument(html);
      expect(page.startsWith('<!doctype html><script>(function(){"use strict";')).toBe(true);
      expect(page.split("</script>")).toHaveLength(3);
      expect(page.split("<script>")).toHaveLength(3);
      expect(written(page)).toContain("<script>first()</script>");
    }
  });

  it("tells the prelude which outside hosts the response allows, and only bare ones", () => {
    expect(
      writeCall(
        avalonVisualPageDocument("<p>x</p>", ["tiles.example.com", "x.com; script-src *"]),
      )[1],
    ).toBe("https://tiles.example.com");
    expect(writeCall(avalonVisualPageDocument("<p>x</p>"))[1]).toBe("");
    expect(writeCall(avalonVisualPageDocument("<p>x</p>", AVALON_VISUAL_OPEN))[1]).toBe("https:");
  });

  it("gives the page the brand's colours, font and logo, each falling back to the theme", () => {
    const branded = written(
      avalonVisualPageDocument(
        '<img src="avalon-brand:logo"><p style="color:var(--brand-primary)">',
        [],
        {
          brand: {
            primary: "#1F6F5C",
            secondary: "#F2A541",
            font: "Poppins",
            logo: "/api/assets/avalon-brand/logo",
          },
        },
      ),
    );
    expect(branded).toContain(
      ':root{--brand-primary:#1F6F5C;--brand-secondary:#F2A541;--brand-font:"Poppins",var(--font-sans)}',
    );
    expect(branded).toContain(`src:url("${AVALON_VISUAL_FONT_ROUTE}/Poppins-Bold.ttf")`);
    expect(branded).toContain('<img src="/api/assets/avalon-brand/logo">');
    expect(branded).not.toContain("html{padding:0");
    // Anything not a colour, a known font or Avalon's own picture is the theme's, and no load leaves.
    const plain = written(
      avalonVisualPageDocument('<img src="avalon-brand:logo">', [], {
        brand: {
          primary: "red;}body{display:none",
          secondary: null,
          font: "Comic Sans",
          logo: "https://cdn.example.com/logo.png",
        },
        picture: true,
      }),
    );
    expect(plain).toContain(
      ":root{--brand-primary:var(--primary);--brand-secondary:var(--chart-2);--brand-font:var(--font-sans)}",
    );
    expect(plain).toContain("html{padding:0;background:var(--background);overflow:hidden}");
    const blank = /<img src="(data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+)">/.exec(plain)?.[1];
    expect(plain).toContain(`img[src="${blank}"]{display:none!important}`);
    expect(plain).not.toContain("cdn.example.com");
    expect(written(avalonVisualPageDocument('<img src="avalon-brand:logo">'))).not.toContain(
      "avalon-brand:logo",
    );
  });

  it("draws a page saved before the rename, whatever way its script names the helper", () => {
    const library = AVALON_VISUAL_LIBRARIES[0];
    const page = written(
      avalonVisualPageDocument(
        `<img src="kin-brand:logo"><script src="/api/kin/visual-lib/${library.version}/echarts.js"></script><script>const { dark } = kin</script>`,
        [],
        { brand: { primary: null, secondary: null, font: null, logo: "/api/assets/logo" } },
      ),
    );
    expect(page).toContain('<img src="/api/assets/logo">');
    expect(page).toContain(avalonVisualLibraryTag(library));
    expect(page).toContain("window.avalon=window.kin=");
    expect(page).toContain("const { dark } = kin");
  });

  it("holds no agent content in the outer document, and its frame cannot download", () => {
    expect(AVALON_VISUAL_OUTER_DOCUMENT).toContain('"sandbox","allow-scripts")');
    expect(AVALON_VISUAL_OUTER_DOCUMENT).not.toContain("allow-downloads");
    // The page's address is the same path with the page flag and, at most, this viewer's own tap.
    expect(AVALON_VISUAL_OUTER_DOCUMENT).toContain(
      't=new URLSearchParams(location.search).get("tap");f.src=location.pathname+"?frame=1"+(t?"&tap="+encodeURIComponent(t):"")+location.hash;',
    );
  });
});

describe("avalonVisualHostUnicode", () => {
  it.each([
    ["xn--bcher-kva.example", "bücher.example"],
    ["xn--80ak6aa92e.com", "аррӏе.com"],
    ["plain.example", null],
    ["xn--zz.example", null],
  ])("reads %s as %s", (host, unicode) => expect(avalonVisualHostUnicode(host)).toBe(unicode));
});

describe("avalonVisualSaveFile", () => {
  it.each([
    ["rows", "text/csv", "rows.csv"],
    ["Chart.PNG", "image/png", "Chart.png"],
    ["Avalon invoice.pdf.command", "text/csv; charset=utf-8", "Avalon invoice.pdf.command.csv"],
    ["../../etc/passwd", "text/plain", "etc-passwd.txt"],
    ["report\u202Efdp.json", "application/json", "reportfdp.json"],
    ["a\u0000b\nc.svg", "image/svg+xml", "abc.svg"],
    ["...", "application/pdf", "visual.pdf"],
  ])("saves %j as %s to %s", (name, mimeType, saved) =>
    expect(avalonVisualSaveFile(name, mimeType)?.name).toBe(saved),
  );

  it.each([
    ["page.html", "text/html"],
    ["Avalon invoice.pdf.command", "application/x-sh"],
    ["run.js", "text/javascript"],
    ["x", "application/octet-stream"],
  ])("refuses %s as %s", (name, mimeType) =>
    expect(avalonVisualSaveFile(name, mimeType)).toBeNull(),
  );
});

describe("chat file references", () => {
  it("finds each id once and swaps in only the URLs it was given", () => {
    const html = `<img src="${STORED_ID.file}${STORED_ID.attachmentDash}a"><video src="${STORED_ID.file}${STORED_ID.attachmentDash}b"></video><img src=${STORED_ID.file}${STORED_ID.attachmentDash}a>`;
    expect(avalonVisualFileReferences(html)).toEqual([
      `${STORED_ID.attachmentDash}a`,
      `${STORED_ID.attachmentDash}b`,
    ]);
    expect(
      resolveAvalonVisualFileReferences(html, {
        [`${STORED_ID.attachmentDash}a`]: "/api/assets/t/file",
      }),
    ).toBe(
      `<img src="/api/assets/t/file"><video src="${STORED_ID.file}${STORED_ID.attachmentDash}b"></video><img src=/api/assets/t/file>`,
    );
    expect(resolveAvalonVisualFileReferences(`${STORED_ID.file}constructor`, {})).toBe(
      `${STORED_ID.file}constructor`,
    );
  });
});

describe("avalonVisualTapUrl", () => {
  it("puts the viewer's own tap on their page address, before any fragment", () => {
    expect(avalonVisualTapUrl("/api/assets/p.s/page.html", null)).toBe("/api/assets/p.s/page.html");
    expect(avalonVisualTapUrl("/api/assets/p.s/page.html#t=1", "a.b+c")).toBe(
      "/api/assets/p.s/page.html?tap=a.b%2Bc#t=1",
    );
    expect(avalonVisualTapUrl("/x?y=1", "t")).toBe("/x?y=1&tap=t");
  });
});

describe("avalonVisualOuterDocument", () => {
  it.each([true, false])(
    "relays links and saves only for an open page (waiting: %s)",
    (waiting) => {
      const sent: string[] = [];
      const frame = { contentWindow: {}, setAttribute: () => {} };
      let post: (event: unknown) => void;
      const script = avalonVisualOuterDocument(waiting)
        .split("<script>")[1]!
        .split("</script>")[0]!;
      NodeVM.runInNewContext(script, {
        document: { createElement: () => frame, body: { appendChild: () => {} } },
        window: {
          parent: {
            postMessage: (data: unknown) => {
              const message = readAvalonVisualMessage(data)!;
              sent.push(
                message.type === "policy" ? (message.shareable ? "open" : "locked") : message.type,
              );
            },
          },
          addEventListener: (_: string, listener: typeof post) => {
            post = listener;
          },
        },
        location: { search: "", pathname: "/chart", hash: "" },
        URLSearchParams,
      });
      for (const method of ["ui/open-link", "avalon/save", "avalon/notifications/blocked"]) {
        post!({
          source: frame.contentWindow,
          data: {
            jsonrpc: "2.0",
            method,
            params: {
              url: "https://example.com",
              host: "example.com",
              name: "chart",
              mimeType: "text/plain",
              data: "QQ==",
            },
          },
        });
      }
      expect(sent).toEqual(waiting ? ["locked", "waits"] : ["open", "link", "save", "blocked"]);
    },
  );

  it("always mounts the frame under CSP, and reports waits only when a blocked outside load fires", () => {
    expect(avalonVisualOuterDocument(false)).toBe(AVALON_VISUAL_OUTER_DOCUMENT);
    expect(AVALON_VISUAL_OUTER_DOCUMENT).not.toContain('type:"waits"');
    expect(AVALON_VISUAL_OUTER_DOCUMENT).toContain("document.body.appendChild(f);");
    expect(avalonVisualOuterDocument(true)).toContain("document.body.appendChild(f);");
    expect(avalonVisualOuterDocument(true)).toContain('send({type:"waits"})');
    expect(avalonVisualOuterDocument(true)).not.toContain('send({type:"waits"});})();');
    expect(readAvalonVisualMessage({ avalonVisual: true, type: "waits" })).toEqual({
      type: "waits",
    });
  });
});

describe("readAvalonVisualMessage", () => {
  it("reads only a height, a web link, a host or a file to save, and only from the outer document's envelope", () => {
    expect(readAvalonVisualMessage({ avalonVisual: true, type: "height", height: 412.4 })).toEqual({
      type: "height",
      height: 412.4,
    });
    expect(
      readAvalonVisualMessage({
        avalonVisual: true,
        type: "link",
        url: "https://example.com/a?b=1",
      }),
    ).toEqual({ type: "link", url: "https://example.com/a?b=1" });
    expect(
      readAvalonVisualMessage({ avalonVisual: true, type: "blocked", host: "CDN.example.com" }),
    ).toEqual({ type: "blocked", host: "cdn.example.com" });
    const save = { type: "save", name: "rows.csv", mimeType: "text/csv", data: "YSxiCjEsMgo=" };
    expect(readAvalonVisualMessage({ avalonVisual: true, ...save })).toEqual(save);
    for (const forged of [
      { avalonVisual: true, ...save, mimeType: "text/html; x" },
      { avalonVisual: true, ...save, name: "" },
      { avalonVisual: true, ...save, data: "not base64!" },
      { avalonVisual: true, ...save, data: "A".repeat(12 * 1024 * 1024) },
      { type: "height", height: 10 },
      { avalonVisual: true, type: "height", height: -1 },
      { avalonVisual: true, type: "link", url: "javascript:alert(1)" },
      { avalonVisual: true, type: "link", url: "avalon://approve" },
      { avalonVisual: true, type: "link", url: `https://example.com/${"a".repeat(2100)}` },
      { avalonVisual: true, type: "blocked", host: "example.com; script-src *" },
      { avalonVisual: true, type: "approve", widgetId: "approval:1" },
      { jsonrpc: "2.0", method: "ui/open-link", params: { url: "https://example.com" } },
      "height",
      null,
    ]) {
      expect(readAvalonVisualMessage(forged)).toBeUndefined();
    }
  });
});

describe("avalonVisualPageRefusal", () => {
  const words = (count: number, from = 0) =>
    Array.from({ length: count }, (_, at) => `word${from + at}`).join(" ");
  const card = (at: number) =>
    `<div class="card"><h3>Client ${at}</h3><b>${at},400</b><p>${words(9, at * 100)}</p></div>`;
  const cards = (count: number) => Array.from({ length: count }, (_, at) => card(at)).join("");
  const table = `<table>${Array.from({ length: 80 }, (_, at) => `<tr><td>Invoice ${at}</td><td>${at * 10}</td><td>Orbit Dental</td></tr>`).join("")}</table>`;
  const fact = "Orbit Dental owes twelve hundred euros and has gone quiet since the third of May";

  const swap =
    "<style>.mobile-cards{display:none}@media (max-width:480px){.desktop-table{display:none}.mobile-cards{display:block}}</style>";
  const swapped = `<div class="desktop-table">${table}</div><div class="mobile-cards">${cards(3)}</div>`;

  it.each([
    ["a brief of cards and a long table", `<h2>Clients</h2>${cards(12)}<h2>Money</h2>${table}`],
    ["one figure", "<div><b>7</b><p>tasks done</p></div>"],
    ["a chart a script draws", '<div id="c" style="height:240px"></div><script>draw()</script>'],
    ["a diagram", `<pre class="mermaid">flowchart LR; ${words(400)}</pre>`],
    ["text kept for a tap", `${cards(2)}<details><summary>Why</summary>${words(400)}</details>`],
    [
      "a panel its own styles hide",
      `<style>.more{display:none}</style>${cards(2)}<div class="more"><div>${words(400)}</div></div>`,
    ],
    ["a takeaway over its cards", `<p>${words(40)}</p>${cards(4)}`],
    ["a title and six sections", `<h1>Week</h1>${`<h2>Part</h2>${card(1)}`.repeat(6)}`],
    ...["✅", "🟢", "...", "\u2014"].map((mark) => [
      `a sentence with ${mark} after it`,
      `<b>12</b><p>${fact}. ${mark}</p>`,
    ]),
    ["a table swapped for cards on a phone", `${swap}${swapped}`],
    ["a line over such a swap", `${swap}<p>${fact}</p>${swapped}`],
    [
      "panels a class shows",
      `<style>.panel{display:none}.panel.active{display:block}</style><p>${fact}</p><div class="panel active">${card(1)}</div><div class="panel">${card(2)}</div>`,
    ],
    [
      "a figure and its line in spans",
      `<div class="hero"><span class="figure">₹47,200</span><span class="sub">${fact}</span></div>`,
    ],
    ["a figure and its line in a link", `<a href="#"><b>47,200</b> <span>${fact}</span></a>`],
    [
      "a strip of chips",
      `<div class="kpis">${'<span class="kpi"><b>$47,200</b> Overdue</span>'.repeat(6)}</div>`,
    ],
    [
      "a long strip of chips",
      `<div>${Array.from({ length: 60 }, (_, at) => `<span>Client${at} is late</span>`).join(" · ")}</div>`,
    ],
    ["a tag that a quoted > doesn't end", `<div title="a > ${words(400)}"><b>4</b></div>`],
  ])("lets a real page by: %s", (_, html) => {
    expect(avalonVisualPageRefusal(readAvalonVisualPage(html))).toBeUndefined();
  });

  it.each([
    ["no text or drawing", "<style>b{color:red}</style><div> &nbsp;</div>", /shows nothing/],
    ["one paragraph", `<p>${words(40)}</p>`, /only a paragraph/],
    ["a sentence in one span", `<p><span class="lead">${fact}</span></p>`, /only a paragraph/],
    [
      "a sentence with words picked out",
      `<p>Orbit owes <span class="sum">1,200</span> euros, <b>Harbour</b> owes 300 and both have gone quiet since May</p>`,
      /only a paragraph/,
    ],
    [
      "nothing in what its styles hide",
      `${swap}<div class="mobile-cards"> </div>`,
      /shows nothing/,
    ],
    ["only hidden text", `<div hidden>${card(1)}</div>`, /shows nothing/],
    [
      "a sentence twice in one paragraph",
      `<b>12</b><p>${fact}. ${fact}. ✅</p>`,
      /says this twice/,
    ],
    ["an essay beside a figure", `<b>7</b><p>${words(160)}</p>`, /160 words of running text/],
    ["an essay in a table", `<table><td>${words(320)}</td></table>`, /320 words of running text/],
    ["too many cards", cards(30), /words outside its tables/],
    ["seven sections", `<h2>Part</h2>${card(1)}`.repeat(7), /7 sections/],
    ["a sentence told twice", `<b>1,200</b><p>${fact}.</p><li>${fact}</li>`, /says this twice/],
  ])("sends back a page with %s", (_, html, reason) => {
    expect(avalonVisualPageRefusal(readAvalonVisualPage(html))).toMatch(reason);
  });

  it("finds a page's sentence said again beside it, and not a short label or other words", () => {
    const { sentences } = readAvalonVisualPage(
      `<b>1,200</b><h3>Two reviews wait</h3><p>${fact}</p>`,
    );
    expect(avalonVisualRepeats(`Morning. ${fact.toUpperCase()}!`, sentences)).toBe(true);
    expect(avalonVisualRepeats("Two reviews wait", sentences)).toBe(false);
    expect(avalonVisualRepeats("Orbit is the one to chase today.", sentences)).toBe(false);
  });
});

describe("AVALON_VISUAL_PAGE_GUIDE", () => {
  it("gives the exact script tag for each library and never a CDN", () => {
    for (const tag of [
      '<script src="/api/avalon/visual-lib/6.1.0/echarts.js"></script>',
      '<script src="/api/avalon/visual-lib/12.2.0/mermaid.js"></script>',
      '<script src="/api/avalon/visual-lib/7.9.0/d3.js"></script>',
    ]) {
      expect(AVALON_VISUAL_PAGE_GUIDE).toContain(tag);
    }
    expect(AVALON_VISUAL_PAGE_GUIDE).not.toMatch(/https?:\/\//);
    expect(AVALON_VISUAL_PAGE_GUIDE).not.toMatch(/\blead\b/i);
  });
});
