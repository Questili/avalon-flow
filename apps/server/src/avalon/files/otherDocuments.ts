import type { OfficePreviewKind } from "@t3tools/shared/filePreview";
import { notebookOutputGroups } from "@t3tools/shared/notebookOutput";
import { RTF_CHARACTERS, RTF_TAB, rtfCodePageDecoder } from "@t3tools/shared/rtf";
import { terminalOutputPlainText } from "@t3tools/shared/terminalOutput";

import { htmlToText } from "../connections/MailText.ts";
import { openZip, refuse, ZIP_CAPS } from "./zipParts.ts";

// T3 leaves OpenDocument, EPUB, RTF and notebooks to agents that open files themselves. An Avalon
// agent has only the text Files and Mail hand it, so these kinds are read here, plainly.

export type OtherDocumentKind = Exclude<OfficePreviewKind, "docx" | "xlsx" | "pptx">;

/** The most markup one document hands on: it is parsed on the server's own thread. */
const MARKUP_CHARS = 4 * 1024 * 1024;
const CAPS = { ...ZIP_CAPS, totalBytes: 64 * 1024 * 1024 };
const TRUNCATED = "\n\n[Extracted text truncated.]";

const openParts = (bytes: Uint8Array) => {
  const zip = openZip(bytes, CAPS);
  const parts = new Map(zip.parts.map((part) => [part.name, part]));
  let left = MARKUP_CHARS;
  return {
    names: [...parts.keys()],
    full: () => left <= 0,
    read: async (name: string) => {
      const part = parts.get(name) ?? refuse(`has no ${name}`);
      let text = "";
      try {
        await zip.stream(part, (chunk) => {
          text += chunk.slice(0, left);
          left -= chunk.length;
          if (left <= 0) refuse("is longer than Avalon Flow reads");
        });
      } catch (error) {
        // Past the limit, what was read so far stands.
        if (left > 0) throw error;
      }
      return text;
    },
  };
};

/** XML as HTML reads it: no header, and an element empty in its own tag closed after it. */
const closeEmpty = (xml: string) =>
  xml
    .replaceAll(/<\?[^<>]*>/g, "")
    .replace(/<([a-z][\w:.-]*)(?![\w:.-])((?:[^"'<>]|"[^"]*"|'[^']*')*)\/>/gi, "<$1$2></$1>");

// OpenDocument's names for what HTML already says; deleted text goes the way of hidden text.
const ODF_TAGS: Record<string, string> = {
  "text:p": "p",
  "text:h": "h1",
  "text:list-item": "li",
  "text:line-break": "br",
  "text:tracked-changes": "template",
  "table:table-cell": "td",
  "table:table-row": "tr",
  "table:table": "table",
  "draw:page": "section",
};

/** The most cells one repeated cell stands for: a longer run only fills a sheet's empty edge. */
const REPEATS = 64;
/**
 * Each cell closed by a bar, so a blank one keeps its place, and written as often as it stands for.
 * What repeats adds is capped like the markup itself.
 */
const cellsApart = (xml: string) => {
  const cell = /<(\/?)table:(?:covered-)?table-cell\b([^<>]*)>/g;
  let out = "";
  let at = 0;
  let left = MARKUP_CHARS;
  let open: { readonly from: number; readonly times: number } | undefined;
  for (const tag of xml.matchAll(cell)) {
    const [whole, close, rest = ""] = tag;
    if (close === "/" && open === undefined) continue;
    if (close !== "/") {
      out += xml.slice(at, tag.index);
      const times = Number(attribute(whole, "table:number-columns-repeated") ?? 1);
      open = { from: tag.index + whole.length, times: times <= REPEATS ? times : 1 };
      at = open.from;
    }
    if (close !== "/" && !rest.endsWith("/")) continue;
    // A cell holds a paragraph: its line ends with the row, not with it.
    const inside = xml.slice(open!.from, tag.index).replace(/<\/text:p>\s*$/, "");
    // Blank ones share a cell, so a long sheet with wide gaps stays within what repeats may add.
    const isBlank = inside.trim() === "";
    const one = isBlank ? " |" : `<table:table-cell>${inside} |</table:table-cell>`;
    const extra = Math.max(0, Math.min(open!.times - 1, Math.floor(left / one.length)));
    left -= extra * one.length;
    const all = one.repeat(1 + extra);
    out += isBlank ? `<table:table-cell>${all}</table:table-cell>` : all;
    at = tag.index + whole.length;
    open = undefined;
  }
  return out + xml.slice(at);
};

const openDocumentText = async (bytes: Uint8Array) => {
  const parts = openParts(bytes);
  const xml = cellsApart(await parts.read("content.xml"))
    // Line ends in the markup are only spaces; the document's own are elements.
    .replaceAll(/\s+/g, " ")
    .replaceAll(/<text:(?:s|tab)\b[^<>]*>/g, " ")
    .replaceAll(/<office:annotation\b[^<>]*>/g, " [Comment: ")
    .replaceAll(/<\/dc:(?:creator|date)>/g, " ")
    .replaceAll(/(?:<\/text:p>)?<\/office:annotation>/g, "] ");
  const html = closeEmpty(xml).replace(
    /<(\/?)([a-z]+:[\w-]+)/g,
    (whole, slash: string, name: string) =>
      ODF_TAGS[name] === undefined ? whole : `<${slash}${ODF_TAGS[name]}`,
  );
  return htmlToText(html).replaceAll(/(?<![ |])(?: ?\|)+$/gm, "") + (parts.full() ? TRUNCATED : "");
};

const attribute = (tag: string, name: string) =>
  new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find(Boolean);
const tags = (xml: string, name: string) =>
  xml.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^<>]*>`, "g")) ?? [];

/** A book's chapters in reading order, or in the archive's own when its package doesn't say. */
const chapters = async (parts: ReturnType<typeof openParts>) => {
  const all = parts.names.filter((name) => /\.x?html?$/i.test(name));
  if (!parts.names.includes("META-INF/container.xml")) return all;
  const root = tags(await parts.read("META-INF/container.xml"), "rootfile")[0] ?? "";
  const book = attribute(root, "full-path")?.trim() ?? "";
  if (!parts.names.includes(book)) return all;
  const xml = await parts.read(book);
  const files = new Map(
    tags(xml, "item").map((item) => [attribute(item, "id"), attribute(item, "href")] as const),
  );
  const byPath = new Map<string, Array<string>>();
  const addPath = (key: string, name: string) => {
    const list = byPath.get(key);
    if (list === undefined) byPath.set(key, [name]);
    else if (!list.includes(name)) list.push(name);
  };
  for (const name of parts.names) {
    addPath(name, name);
    addPath(encodeURI(name), name);
  }
  const base = `https://book.invalid/${book}`;
  const seen = new Set<string>();
  for (const ref of tags(xml, "itemref")) {
    const href = files.get(attribute(ref, "idref"));
    if (href === undefined || !URL.canParse(href, base)) continue;
    const path = new URL(href, base).pathname.slice(1);
    for (const name of byPath.get(path) ?? []) seen.add(name);
  }
  return seen.size > 0 ? [...seen] : all;
};

const bookText = async (bytes: Uint8Array) => {
  const parts = openParts(bytes);
  const texts: Array<string> = [];
  for (const name of await chapters(parts)) {
    if (parts.full()) break;
    texts.push(htmlToText(closeEmpty(await parts.read(name))));
  }
  return texts.filter(Boolean).join("\n\n") + (parts.full() ? TRUNCATED : "");
};

// Groups that hold a document's settings, pictures or field codes, not its words.
const RTF_SKIPPED = new Set(
  "fonttbl colortbl stylesheet info pict object fldinst listtable listoverridetable".split(" "),
);
const RTF_BREAKS = new Set(["par", "line", "row", "sect", "page"]);

const rtfText = (bytes: Uint8Array) => {
  const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
  if (!source.startsWith("{\\rtf")) return refuse("isn't RTF");
  let decoder = rtfCodePageDecoder(1252)!;
  let group = { hidden: false, unicodeSkip: 1 };
  const outer: Array<typeof group> = [];
  let held: Array<number> = [];
  let skip = 0;
  const out: Array<string> = [];
  const write = (text: string) => {
    if (held.length > 0) out.push(decoder.decode(Uint8Array.from(held)));
    held = [];
    out.push(text);
  };
  const tokens = /\\'([0-9a-f]{2})|\\([a-z]+)(-?\d+)? ?|\\([^a-z])|([{}])|[\r\n]+|([^\\{}\r\n]+)/gi;
  for (let match = tokens.exec(source); match !== null; match = tokens.exec(source)) {
    const [, hex, word, value, symbol, brace, plain] = match;
    if (brace === "{") {
      outer.push(group);
      group = { hidden: group.hidden, unicodeSkip: group.unicodeSkip };
      skip = 0;
    } else if (brace === "}") {
      group = outer.pop() ?? group;
      skip = 0;
    } else if (word === "bin") tokens.lastIndex += Math.max(0, Number(value ?? 0));
    else if (word === "uc") group.unicodeSkip = Number(value ?? 1);
    else if (word === "ansicpg") decoder = rtfCodePageDecoder(Number(value)) ?? decoder;
    else if (word === "v" || word === "deleted") group.hidden = value !== "0";
    else if (symbol === "*" || (word !== undefined && RTF_SKIPPED.has(word))) group.hidden = true;
    else if (group.hidden) continue;
    else if (hex !== undefined) {
      if (skip > 0) skip -= 1;
      else held.push(Number.parseInt(hex, 16));
    } else if (word === "u") {
      write(String.fromCharCode(Number(value ?? 0) & 0xffff));
      skip = group.unicodeSkip;
    } else if (word !== undefined) {
      if (RTF_BREAKS.has(word)) write("\n");
      else if (word === "cell" || RTF_TAB.test(word)) write("\t");
      else write(RTF_CHARACTERS.get(word) ?? "");
    } else if (symbol !== undefined) {
      // A backslash before a line end is a paragraph, as Apple's apps write it.
      if (symbol === "\r" || symbol === "\n") write("\n");
      else write(/[\\{}]/.test(symbol) ? symbol : (RTF_CHARACTERS.get(symbol) ?? ""));
    } else if (plain !== undefined) {
      write(plain.slice(skip));
      skip = Math.max(0, skip - plain.length);
    }
  }
  write("");
  return out.join("");
};

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
const joined = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((line) => typeof line === "string").join("")
    : typeof value === "string"
      ? value
      : "";

/** A notebook's cells and what they printed; its pictures stay out. */
const notebookText = (bytes: Uint8Array) => {
  const cells = record(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))).cells;
  if (!Array.isArray(cells)) return refuse("has no cells");
  return cells
    .flatMap((value) => {
      const cell = record(value);
      const outputs = Array.isArray(cell.outputs) ? cell.outputs : [];
      return [
        joined(cell.source),
        ...Array.from(notebookOutputGroups(outputs, joined), (group) => {
          if (group.kind === "stream") return terminalOutputPlainText(group.text);
          const output = record(group.output);
          return output.output_type === "error"
            ? terminalOutputPlainText(`${joined(output.ename)}: ${joined(output.evalue)}`)
            : terminalOutputPlainText(joined(record(output.data)["text/plain"]));
        }),
      ];
    })
    .filter((text) => text.trim() !== "")
    .join("\n\n");
};

/** The text of a document T3's reader doesn't take; rejects when it can't be read. */
export const otherDocumentText = async (kind: OtherDocumentKind, bytes: Uint8Array) => {
  switch (kind) {
    case "odt":
    case "ods":
    case "odp":
      return openDocumentText(bytes);
    case "epub":
      return bookText(bytes);
    case "rtf":
      return rtfText(bytes);
    case "ipynb":
      return notebookText(bytes);
  }
};
