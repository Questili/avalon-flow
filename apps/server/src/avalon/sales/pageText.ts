/**
 * Streaming HTML-to-text extractor: single forward pass in bounded memory, dropping scripts,
 * styles and hidden elements while keeping link addresses and supporting offset pagination.
 */

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: String.fromCodePoint(0x2014),
  ndash: "\u2013",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  laquo: "«",
  raquo: "»",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
};
// Bounded lookahead: an `&` is followed at most 32 characters.
const ENTITY = /&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z][a-z0-9]{1,31});/gi;
const TRAILING_ENTITY = /&(?:#x[0-9a-f]{0,6}|#\d{0,7}|[a-z][a-z0-9]{0,31})?$/i;
const decode = (text: string) =>
  text.includes("&")
    ? text.replace(ENTITY, (whole, name: string) => {
        if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? whole;
        const code =
          name[1] === "x" || name[1] === "X"
            ? parseInt(name.slice(2), 16)
            : parseInt(name.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
      })
    : text;

/** Elements whose content is not markup: skipped to their closing tag. */
const RAW = new Set([
  "script",
  "style",
  "title",
  "noscript",
  "template",
  "iframe",
  "object",
  "xmp",
]);
const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);
const CELL = new Set(["td", "th", "option"]);
const BLOCK = new Set([
  "p",
  "div",
  "br",
  "hr",
  "tr",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "table",
  "section",
  "article",
  "header",
  "footer",
  "nav",
  "aside",
  "main",
  "ul",
  "ol",
  "dl",
  "dt",
  "dd",
  "pre",
  "form",
  "figure",
  "figcaption",
]);
// As mail's: text a reader never sees can still talk to an agent.
const HIDDEN_STYLE =
  /display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])|max-height\s*:\s*0(?![.\d])/i;

/** Bound on buffering one incomplete opening tag across chunks before discarding it as unclosed. */
const MAX_TAG_BUFFER = 64 * 1024;

const isNameChar = (code: number) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 45;
const isSpace = (code: number) =>
  code === 32 || code === 9 || code === 10 || code === 12 || code === 13;

export type PageTextLimits = {
  readonly offset?: number;
  readonly chars: number;
  readonly links: number;
  readonly title: number;
};

export type PageText = {
  readonly title: string;
  readonly text: string;
  /** Each link's address as the page gives it, resolved against the page, at most `links`. */
  readonly links: ReadonlyArray<string>;
  /** Each media address (`img`/`video`/`audio`/`source`) as the page gives it, at most `links`. */
  readonly mediaLinks: ReadonlyArray<string>;
  /** More readable text follows this window (`nextOffset` names where to continue). */
  readonly cut: boolean;
  /** Character offset to pass next when `cut` is true. */
  readonly nextOffset: number | undefined;
};

export interface PageTextReader {
  /** Feed one decoded chunk; when `collect` is false, advances parser state without emitting. */
  readonly push: (chunk: string, collect?: boolean) => boolean;
  /** Flush any trailing partial token and return the extracted page part. */
  readonly finish: () => PageText;
}

type Mode =
  | { readonly _tag: "normal" }
  | { readonly _tag: "comment" }
  | { readonly _tag: "bang" }
  | { readonly _tag: "closingTag"; readonly name: string }
  | { readonly _tag: "raw"; readonly name: string }
  | { readonly _tag: "rawClose" }
  | { readonly _tag: "unclosedTag" };

export const createPageTextReader = (base: URL, limits: PageTextLimits): PageTextReader => {
  const offset = limits.offset ?? 0;
  const out: Array<string> = [];
  let emitted = 0;
  let collected = 0;
  let space = false;
  let breaks = 0;
  let bullet = false;
  let cut = false;
  let title: string | undefined;
  let titleBuf = "";
  const titleCap = limits.title * 4;
  const links = new Set<string>();
  const mediaLinks = new Set<string>();
  let openLink: string | undefined;
  // Inside a hidden element: its name and how deep the same name nests in it.
  let skip: string | undefined;
  let depth = 0;
  let mode: Mode = { _tag: "normal" };
  let pending = "";
  let collecting = true;

  const emitRaw = (piece: string) => {
    if (!collecting || piece.length === 0 || cut) return;
    const start = emitted;
    const end = start + piece.length;
    emitted = end;
    if (end <= offset) return;
    const windowEnd = offset + limits.chars;
    if (start >= windowEnd) {
      cut = true;
      return;
    }
    const sliceStart = Math.max(start, offset) - start;
    const sliceEnd = Math.min(end, windowEnd) - start;
    const slice =
      sliceStart === 0 && sliceEnd === piece.length ? piece : piece.slice(sliceStart, sliceEnd);
    out.push(slice);
    collected += slice.length;
    if (end > windowEnd) cut = true;
  };

  const emit = (piece: string) => {
    if (cut) return;
    if (emitted > 0) {
      if (breaks > 0) emitRaw(breaks > 1 ? "\n\n" : "\n");
      else if (space) emitRaw(" ");
    }
    if (bullet) emitRaw("- ");
    breaks = 0;
    space = false;
    bullet = false;
    emitRaw(piece);
  };

  const words = (run: string) => {
    if (cut) return;
    const text = decode(run).replace(/[\s\u00a0]+/g, " ");
    const trimmed = text.trim();
    if (trimmed === "") {
      if (text !== "") space = true;
      return;
    }
    if (text.startsWith(" ")) space = true;
    emit(trimmed);
    if (text.endsWith(" ")) space = true;
  };

  const block = () => {
    breaks = Math.min(breaks + 1, 2);
  };

  const closeLink = () => {
    if (openLink === undefined) return;
    space = true;
    emit(`(${openLink})`);
    openLink = undefined;
  };

  const hrefOf = (value: string) => {
    const href = decode(value).trim();
    if (href === "" || !URL.canParse(href, base.href)) return undefined;
    const url = new URL(href, base);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  };

  const applyClosingTag = (name: string) => {
    if (skip !== undefined) {
      if (name === skip && --depth === 0) skip = undefined;
      return;
    }
    if (name === "a") closeLink();
    if (BLOCK.has(name)) block();
    else if (CELL.has(name)) space = true;
  };

  const process = (chunk: string, final: boolean) => {
    if (cut) return;
    const html = pending === "" ? chunk : pending + chunk;
    pending = "";
    const n = html.length;
    let i = 0;

    while (i < n) {
      if (cut) break;
      if (mode._tag === "comment") {
        const at = html.indexOf("-->", i);
        if (at < 0) {
          if (!final && n - i > 0) pending = html.slice(Math.max(i, n - 2));
          return;
        }
        i = at + 3;
        mode = { _tag: "normal" };
        continue;
      }
      if (mode._tag === "bang") {
        const at = html.indexOf(">", i);
        if (at < 0) return;
        i = at + 1;
        mode = { _tag: "normal" };
        continue;
      }
      if (mode._tag === "unclosedTag") {
        const at = html.indexOf(">", i);
        if (at < 0) return;
        i = at + 1;
        mode = { _tag: "normal" };
        continue;
      }
      if (mode._tag === "closingTag") {
        const at = html.indexOf(">", i);
        if (at < 0) {
          if (final) applyClosingTag(mode.name);
          return;
        }
        applyClosingTag(mode.name);
        i = at + 1;
        mode = { _tag: "normal" };
        continue;
      }
      if (mode._tag === "rawClose") {
        const at = html.indexOf(">", i);
        if (at < 0) return;
        i = at + 1;
        mode = { _tag: "normal" };
        continue;
      }
      if (mode._tag === "raw") {
        const name = mode.name;
        let at = html.indexOf("</", i);
        let found = -1;
        let needMore = false;
        while (at >= 0) {
          const after = at + 2 + name.length;
          if (after >= n && !final) {
            needMore = true;
            break;
          }
          if (
            html.slice(at + 2, after).toLowerCase() === name &&
            (after >= n || !isNameChar(html.charCodeAt(after)))
          ) {
            found = at;
            break;
          }
          at = html.indexOf("</", at + 2);
        }
        if (found >= 0) {
          if (name === "title" && title === undefined) {
            if (titleBuf.length < titleCap)
              titleBuf += html.slice(i, Math.min(found, i + (titleCap - titleBuf.length)));
            title = decode(titleBuf).replace(/\s+/g, " ").trim().slice(0, limits.title);
          }
          const gt = html.indexOf(">", found + 2 + name.length);
          if (gt < 0) {
            mode = { _tag: "rawClose" };
            return;
          }
          i = gt + 1;
          mode = { _tag: "normal" };
          continue;
        }
        if (final) {
          if (name === "title" && title === undefined) {
            if (titleBuf.length < titleCap)
              titleBuf += html.slice(i, Math.min(n, i + (titleCap - titleBuf.length)));
            title = decode(titleBuf).replace(/\s+/g, " ").trim().slice(0, limits.title);
          }
          return;
        }
        const keepFrom = needMore ? at : Math.max(i, n - (name.length + 3));
        if (name === "title" && title === undefined && keepFrom > i && titleBuf.length < titleCap) {
          titleBuf += html.slice(i, Math.min(keepFrom, i + (titleCap - titleBuf.length)));
        }
        pending = html.slice(keepFrom);
        return;
      }

      // mode === "normal"
      const lt = html.indexOf("<", i);
      if (lt < 0) {
        if (!final) {
          const tail = TRAILING_ENTITY.exec(html.slice(i));
          if (tail !== null) {
            const cutAt = n - tail[0].length;
            if (cutAt > i && skip === undefined) words(html.slice(i, cutAt));
            pending = html.slice(cutAt);
            return;
          }
        }
        if (skip === undefined) words(html.slice(i, n));
        return;
      }
      if (lt > i && skip === undefined) words(html.slice(i, lt));
      if (cut) return;
      i = lt;
      if (i + 1 >= n) {
        if (!final) {
          pending = "<";
          return;
        }
        if (skip === undefined) words("<");
        return;
      }
      const next = html.charCodeAt(i + 1);
      if (next === 33 || next === 63) {
        // `<!--…-->`, `<!doctype>`, `<?…?>`: dropped.
        if (next === 33 && i + 4 > n && !final && "<!--".startsWith(html.slice(i))) {
          pending = html.slice(i);
          return;
        }
        if (html.startsWith("<!--", i)) {
          i += 4;
          mode = { _tag: "comment" };
        } else {
          i += 2;
          mode = { _tag: "bang" };
        }
        continue;
      }
      const closing = next === 47;
      if (closing && i + 2 >= n) {
        if (!final) {
          pending = "</";
          return;
        }
        if (skip === undefined) words("</");
        return;
      }
      let p = closing ? i + 2 : i + 1;
      const nameStart = p;
      while (p < n && isNameChar(html.charCodeAt(p))) p += 1;
      if (p === n && !final) {
        if (n - i > MAX_TAG_BUFFER) {
          mode = { _tag: "unclosedTag" };
          return;
        }
        pending = html.slice(i);
        return;
      }
      if (p === nameStart) {
        // A `<` that opens no tag is text.
        if (skip === undefined) words("<");
        i += 1;
        continue;
      }
      const name = html.slice(nameStart, p).toLowerCase();
      if (closing) {
        i = p;
        mode = { _tag: "closingTag", name };
        continue;
      }

      // Attributes, each read once; an incomplete tag waits for the next chunk up to MAX_TAG_BUFFER.
      let href: string | undefined;
      let mediaSrc: string | undefined;
      let mediaPoster: string | undefined;
      let hidden = false;
      let selfClosing = false;
      let incomplete = false;
      for (;;) {
        while (p < n && isSpace(html.charCodeAt(p))) p += 1;
        if (p >= n) {
          incomplete = true;
          break;
        }
        const c = html.charCodeAt(p);
        if (c === 62) {
          p += 1;
          break;
        }
        if (c === 47) {
          if (p + 1 >= n && !final) {
            incomplete = true;
            break;
          }
          selfClosing = html.charCodeAt(p + 1) === 62;
          p += 1;
          continue;
        }
        const attrStart = p;
        while (p < n) {
          const d = html.charCodeAt(p);
          if (isSpace(d) || d === 61 || d === 62 || d === 47) break;
          p += 1;
        }
        if (p >= n) {
          incomplete = true;
          break;
        }
        if (p === attrStart) p += 1;
        const attr = html.slice(attrStart, p).toLowerCase();
        while (p < n && isSpace(html.charCodeAt(p))) p += 1;
        if (p >= n) {
          incomplete = true;
          break;
        }
        let value = "";
        if (html.charCodeAt(p) === 61) {
          p += 1;
          while (p < n && isSpace(html.charCodeAt(p))) p += 1;
          if (p >= n) {
            incomplete = true;
            break;
          }
          const q = html.charCodeAt(p);
          if (q === 34 || q === 39) {
            const at = html.indexOf(q === 34 ? '"' : "'", p + 1);
            if (at < 0) {
              incomplete = true;
              break;
            }
            value = html.slice(p + 1, at);
            p = at + 1;
          } else {
            const valueStart = p;
            while (p < n && !isSpace(html.charCodeAt(p)) && html.charCodeAt(p) !== 62) p += 1;
            if (p >= n) {
              incomplete = true;
              break;
            }
            value = html.slice(valueStart, p);
          }
        }
        if (attr === "hidden") hidden = true;
        else if (attr === "style" && HIDDEN_STYLE.test(value)) hidden = true;
        else if (attr === "href" && name === "a") href = hrefOf(value);
        else if (
          attr === "src" &&
          (name === "img" || name === "video" || name === "audio" || name === "source")
        )
          mediaSrc = hrefOf(value);
        else if (attr === "poster" && name === "video") mediaPoster = hrefOf(value);
      }

      if (incomplete) {
        if (final) return;
        if (n - i > MAX_TAG_BUFFER) {
          mode = { _tag: "unclosedTag" };
          return;
        }
        pending = html.slice(i);
        return;
      }

      i = p;
      if (RAW.has(name) && !selfClosing) {
        if (name === "title" && title === undefined) titleBuf = "";
        mode = { _tag: "raw", name };
        continue;
      }
      if (skip !== undefined) {
        if (name === skip && !selfClosing && !VOID.has(name)) depth += 1;
        continue;
      }
      if (hidden && !selfClosing && !VOID.has(name)) {
        skip = name;
        depth = 1;
        continue;
      }
      if (name === "a") {
        closeLink();
        if (href !== undefined) {
          openLink = href;
          if (collecting && links.size < limits.links) links.add(href);
        }
      }
      if (collecting) {
        if (mediaSrc !== undefined && mediaLinks.size < limits.links) mediaLinks.add(mediaSrc);
        if (mediaPoster !== undefined && mediaLinks.size < limits.links)
          mediaLinks.add(mediaPoster);
      }
      if (name === "li") {
        block();
        bullet = true;
      } else if (BLOCK.has(name)) block();
      else if (CELL.has(name)) space = true;
    }
  };

  return {
    push: (chunk: string, collect = true) => {
      collecting = collect;
      process(chunk, false);
      return cut;
    },
    finish: () => {
      collecting = true;
      process("", true);
      closeLink();
      const text = out.join("");
      return {
        title: title ?? "",
        text,
        links: [...links],
        mediaLinks: [...mediaLinks],
        cut,
        nextOffset: cut ? offset + collected : undefined,
      };
    },
  };
};

export const createPlainTextReader = (limits: {
  readonly offset?: number;
  readonly chars: number;
}): PageTextReader => {
  const offset = limits.offset ?? 0;
  const out: Array<string> = [];
  let started = false;
  let emitted = 0;
  let collected = 0;
  let cut = false;
  let trailingSpace = "";

  const emitRaw = (piece: string) => {
    if (piece.length === 0 || cut) return;
    const start = emitted;
    const end = start + piece.length;
    emitted = end;
    if (end <= offset) return;
    const windowEnd = offset + limits.chars;
    if (start >= windowEnd) {
      cut = true;
      return;
    }
    const sliceStart = Math.max(start, offset) - start;
    const sliceEnd = Math.min(end, windowEnd) - start;
    const slice =
      sliceStart === 0 && sliceEnd === piece.length ? piece : piece.slice(sliceStart, sliceEnd);
    out.push(slice);
    collected += slice.length;
    if (end > windowEnd) cut = true;
  };

  return {
    push: (chunk: string, collect = true) => {
      if (!collect || cut || chunk.length === 0) return cut;
      let text = chunk;
      if (!started) {
        text = text.trimStart();
        if (text.length === 0) return false;
        started = true;
      }
      const trimmedEnd = text.trimEnd();
      if (trimmedEnd.length === 0) {
        // Hold trailing whitespace only until more non-whitespace arrives; cap so whitespace bombs don't buffer.
        if (trailingSpace.length < limits.chars) trailingSpace += text;
        return false;
      }
      if (trailingSpace.length > 0) {
        emitRaw(trailingSpace);
        trailingSpace = "";
      }
      emitRaw(trimmedEnd);
      trailingSpace = text.slice(trimmedEnd.length);
      return cut;
    },
    finish: () => ({
      title: "",
      text: out.join(""),
      links: [],
      mediaLinks: [],
      cut,
      nextOffset: cut ? offset + collected : undefined,
    }),
  };
};
