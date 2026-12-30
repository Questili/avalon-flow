/**
 * Mail as text an agent can read: the plain part when there is one, else the HTML with hidden
 * text dropped, plus sender-check verdict parsing. Sign-in code/link guarding lives in
 * `mailSecretGuard.ts`.
 */

import { isPlainAddress, type MailAuthResults } from "./MailProvider.ts";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
};

const decodeEntities = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code =
        name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1));
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });

// Text a reader never sees can still talk to an agent, so it goes before anything else.
const VOID = new Set(
  "area base br col embed hr img input link meta param source track wbr".split(" "),
);
const INVISIBLE = new Set(["script", "style", "head", "title", "template", "noscript"]);
const ZERO = /^(?:0+(?:\.0*)?|\.0+)(?:[a-z]+|%)?$/;
type Frame = { tag: string; hidden: boolean; zeroFont: boolean; href: string };

const frameOf = (tag: string, attributes: string, parent?: Frame): Frame => {
  const frame = {
    tag,
    hidden: !!parent?.hidden || INVISIBLE.has(tag),
    zeroFont: !!parent?.zeroFont,
    href: "",
  };
  if (frame.hidden) return frame;
  for (const match of attributes.matchAll(
    /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g,
  )) {
    const key = match[1]!.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (key === "hidden") frame.hidden = true;
    if (tag === "a" && key === "href") frame.href = value;
    if (key !== "style") continue;
    const styles = new Map<string, string>();
    for (const declaration of decodeEntities(value).toLowerCase().split(";")) {
      const colon = declaration.indexOf(":");
      if (colon !== -1)
        styles.set(
          declaration.slice(0, colon).trim(),
          declaration
            .slice(colon + 1)
            .replace(/!\s*important\s*$/, "")
            .trim(),
        );
    }
    const font = styles.get("font-size");
    if (font && font !== "inherit" && font !== "unset") frame.zeroFont = ZERO.test(font);
    if (
      styles.get("display") === "none" ||
      styles.get("visibility") === "hidden" ||
      ZERO.test(styles.get("opacity") ?? "") ||
      (ZERO.test(styles.get("max-height") ?? "") &&
        (styles.get("overflow") === "hidden" || styles.get("mso-hide") === "all"))
    )
      frame.hidden = true;
  }
  return frame;
};

export const htmlToText = (html: string) => {
  const stack: Frame[] = [];
  const open = new Map<string, number>();
  const output: string[] = [];
  // An unclosed comment runs to the end, as in a browser; rescanning from each would take minutes.
  // The lookahead stops an unclosed hyphenated or colon tag name from backtracking on every prefix.
  const tokens =
    /<!--[\s\S]*?(?:-->|$)|<![^>]*(?:>|$)|<(\/?)([a-z][\w:-]*)(?![\w:-])((?:[^"'<>]|"[^"]*"|'[^']*')*)>|[^<]+|</gi;
  for (const match of html.matchAll(tokens)) {
    const parent = stack.at(-1);
    const tag = match[2]?.toLowerCase();
    if (!tag) {
      if (!parent?.hidden && !parent?.zeroFont && !match[0].startsWith("<!")) output.push(match[0]);
      continue;
    }
    if (match[1]) {
      if ((open.get(tag) ?? 0) === 0) continue;
      let frame: Frame;
      do {
        frame = stack.pop()!;
        const count = (open.get(frame.tag) ?? 1) - 1;
        if (count === 0) open.delete(frame.tag);
        else open.set(frame.tag, count);
      } while (frame.tag !== tag);
      if (frame.hidden) continue;
      if (frame.href && !frame.zeroFont) output.push(" (" + frame.href + ")");
      if (/^t[dh]$/.test(tag)) output.push(" ");
      if (/^(p|div|tr|li|h[1-6]|blockquote|table|section)$/.test(tag)) output.push("\n");
    } else {
      const frame = frameOf(tag, match[3]!, parent);
      if (!VOID.has(tag)) {
        stack.push(frame);
        open.set(tag, (open.get(tag) ?? 0) + 1);
      }
      if (frame.hidden || frame.zeroFont) continue;
      if (tag === "br" || tag === "hr") output.push("\n");
      if (tag === "li") output.push("- ");
    }
  }
  return tidy(decodeEntities(output.join("")));
};

const tidy = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export type SenderCheckVerdict = "passed" | "failed" | "not checked";
export type SenderCheckReason =
  | "no_stamp"
  | "multiple_stamps"
  | "unknown_stamp"
  | "no_compauth"
  | "no_dmarc_for_domain"
  | "draft";
export type SenderCheck = {
  readonly verdict: SenderCheckVerdict;
  readonly reason: SenderCheckReason | null;
};

const SENDER_CHECK_REASON_TEXT: Readonly<Record<SenderCheckReason, string>> = {
  no_stamp: "the mail server left no sender-check stamp",
  multiple_stamps: "the mail carried more than one sender-check stamp",
  unknown_stamp: "the mail server's sender-check stamp wasn't in a shape Avalon Flow recognises",
  no_compauth: "the mail server's stamp had no compauth result",
  no_dmarc_for_domain: "the stamp had no passing DMARC result for the sender's domain",
  draft: "the message is a draft",
};

const isSenderCheckReason = (value: string | null | undefined): value is SenderCheckReason =>
  value != null && Object.hasOwn(SENDER_CHECK_REASON_TEXT, value);

export const senderCheckReasonText = (reason: SenderCheckReason | string | null | undefined) =>
  isSenderCheckReason(reason) ? SENDER_CHECK_REASON_TEXT[reason] : null;

export const senderCheckSummary = (
  verdict: SenderCheckVerdict | null | undefined,
  reason: SenderCheckReason | string | null | undefined,
) => {
  if (verdict === "failed") return "failed";
  if (verdict !== "not checked") return undefined;
  const why = senderCheckReasonText(reason);
  return why === null ? "not checked" : `not checked (${why})`;
};

export const senderCheckForAddress = (
  results: MailAuthResults,
  fromAddress: string | null,
): SenderCheck => {
  const from = fromAddress?.trim().toLowerCase();
  const domain = from !== undefined && isPlainAddress(from) ? (domainIn(from) ?? null) : null;
  return senderCheck(results, domain);
};

export const senderVerdictForAddress = (results: MailAuthResults, fromAddress: string | null) =>
  senderCheckForAddress(results, fromAddress).verdict;

type Verdict = {
  readonly method: string;
  readonly result: string;
  readonly props: Map<string, string>;
};

// Comments and quoted values carry sender-controlled text (a bounce address), so they never split.
const segments = (header: string) => {
  const out: Array<string> = [];
  let current = "";
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < header.length; i++) {
    const char = header[i]!;
    if (char === "\\" && (quoted || depth > 0)) {
      if (quoted) current += char + (header[i + 1] ?? "");
      i++;
    } else if (quoted) {
      current += char;
      if (char === '"') quoted = false;
    } else if (char === "(") depth++;
    else if (char === ")" && depth > 0) {
      // A comment separates the words around it; it never joins them.
      if (--depth === 0) current += " ";
    } else if (depth > 0) continue;
    else if (char === '"') {
      quoted = true;
      current += char;
    } else if (char === ";") {
      out.push(current);
      current = "";
    } else current += char;
  }
  return [...out, current];
};

const PROPERTY = /^\s*([a-z0-9_.-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^\s"]+)/;

const GMAIL = /^\s*mx\.google\.com\s*;/i;
// Exchange Online names itself and a version before its results; its older stamps start with them.
const MICROSOFT = /^\s*mx\.microsoft\.com\s+1\s*;/;
// What Microsoft's stamp opens with; any other first word is not its stamp.
const STAMP_METHODS = new Set(["spf", "dkim", "dmarc", "compauth"]);
const METHOD_RESULT = /^\s*([a-z0-9_-]+)(?:\/\d+)?\s*=\s*([a-z0-9_-]+)/;

// Keep sender-controlled comments and quoted properties out of the method results.
const parseVerdicts = (header: string) =>
  segments(header).flatMap((segment): Array<Verdict> => {
    const head = METHOD_RESULT.exec(segment);
    if (head === null) return [];
    const props = new Map<string, string>();
    let rest = segment.slice(head[0].length);
    for (let found = PROPERTY.exec(rest); found !== null; found = PROPERTY.exec(rest)) {
      const value = found[2]!;
      props.set(
        found[1]!,
        value.startsWith('"') ? value.slice(1, -1).replace(/\\(.)/g, "$1") : value,
      );
      rest = rest.slice(found[0].length);
    }
    return [{ method: head[1]!, result: head[2]!, props }];
  });

const receiverVerdicts = (
  auth: MailAuthResults,
): {
  readonly vouches: boolean;
  readonly verdicts: ReadonlyArray<Verdict>;
  readonly reason: SenderCheckReason | null;
} => {
  if ("receiver" in auth) {
    if (auth.results.length === 0) return { vouches: false, verdicts: [], reason: "no_stamp" };
    if (auth.results.length > 1) return { vouches: false, verdicts: [], reason: "multiple_stamps" };
    const stamp = auth.results[0]!.toLowerCase();
    const header = stamp.replace(MICROSOFT, "");
    const verdicts = parseVerdicts(header);
    // Microsoft stamps inbound mail. A second result makes the receiver's stamp ambiguous.
    if (auth.isDraft === true) return { vouches: false, verdicts, reason: "draft" };
    if (!STAMP_METHODS.has(METHOD_RESULT.exec(header)?.[1] ?? ""))
      return { vouches: false, verdicts, reason: "unknown_stamp" };
    if (!verdicts.some(({ method, result }) => method === "compauth" && result === "pass"))
      return { vouches: false, verdicts, reason: "no_compauth" };
    return { vouches: true, verdicts, reason: null };
  }
  // Gmail puts its own named header above any results carried with the message.
  const first = auth[0] ?? "";
  if (first.trim() === "") return { vouches: false, verdicts: [], reason: "no_stamp" };
  const header = first.toLowerCase();
  const receiver = GMAIL.exec(header);
  const verdicts = parseVerdicts(receiver === null ? header : header.slice(receiver[0].length));
  return receiver === null
    ? { vouches: false, verdicts, reason: "unknown_stamp" }
    : { vouches: true, verdicts, reason: null };
};

const domainIn = (value: string | undefined) =>
  value?.slice(value.lastIndexOf("@") + 1).replace(/\.$/, "");
const aligned = (domain: string | undefined, from: string) =>
  domain !== undefined &&
  domain !== "" &&
  (domain === from || from.endsWith(`.${domain}`) || domain.endsWith(`.${from}`));

const dmarcPass = (verdicts: ReadonlyArray<Verdict>, domain: string) =>
  verdicts.some(
    ({ method, result, props }) =>
      method === "dmarc" && result === "pass" && domainIn(props.get("header.from")) === domain,
  );

const dmarcFailed = (verdicts: ReadonlyArray<Verdict>) =>
  verdicts.some(({ method, result }) => method === "dmarc" && result === "fail");

const verdictOf = (verdicts: ReadonlyArray<Verdict>, fromDomain: string | null) => {
  const passes = (method: string, domain: (props: Map<string, string>) => string | undefined) =>
    fromDomain !== null &&
    verdicts.some(
      (one) =>
        one.method === method && one.result === "pass" && aligned(domain(one.props), fromDomain),
    );
  if (dmarcFailed(verdicts)) return "failed" as const;
  if (fromDomain !== null && dmarcPass(verdicts, fromDomain)) return "passed" as const;
  if (
    verdicts.some(
      ({ method, result }) =>
        (method === "dkim" || method === "spf") && (result === "fail" || result === "softfail"),
    )
  )
    return "failed" as const;
  if (
    passes("dkim", (props) => domainIn(props.get("header.d") ?? props.get("header.i"))) &&
    passes("spf", (props) => domainIn(props.get("smtp.mailfrom")))
  )
    return "passed" as const;
  return "not checked" as const;
};

/**
 * DMARC passed for the From domain (ASCII, lower case), or for Gmail only, aligned DKIM and SPF
 * both passed. Carries the machine reason when the verdict is "not checked".
 */
export const senderCheck = (results: MailAuthResults, fromDomain: string | null): SenderCheck => {
  const microsoft = "receiver" in results;
  if (microsoft && results.results.length > 1) {
    return results.results.some(
      (header) => verdictOf(parseVerdicts(header.toLowerCase()), fromDomain) === "failed",
    )
      ? { verdict: "failed", reason: null }
      : { verdict: "not checked", reason: "multiple_stamps" };
  }
  const { vouches, verdicts, reason } = receiverVerdicts(results);
  const verdict = verdictOf(verdicts, fromDomain);
  if (verdict === "failed") return { verdict: "failed", reason: null };
  if (!vouches) return { verdict: "not checked", reason: reason ?? "unknown_stamp" };
  if (
    verdict === "passed" &&
    (!microsoft || (fromDomain !== null && dmarcPass(verdicts, fromDomain)))
  )
    return { verdict: "passed", reason: null };
  return { verdict: "not checked", reason: "no_dmarc_for_domain" };
};

export const senderVerdict = (results: MailAuthResults, fromDomain: string | null) =>
  senderCheck(results, fromDomain).verdict;

type Part = {
  readonly mimeType?: unknown;
  readonly filename?: unknown;
  readonly partId?: unknown;
  readonly body?: {
    readonly data?: unknown;
    readonly size?: unknown;
    readonly attachmentId?: unknown;
  };
  readonly parts?: unknown;
  readonly headers?: unknown;
};

const fromBase64Url = (data: string) => Buffer.from(data, "base64url").toString("utf8");

const walk = (part: unknown, out: Array<Part>, depth = 0) => {
  if (depth > 12 || typeof part !== "object" || part === null) return;
  out.push(part as Part);
  const parts = (part as Part).parts;
  if (Array.isArray(parts)) for (const child of parts) walk(child, out, depth + 1);
};

// Gmail gives an attachment a new attachmentId on every read of its message; its partId stays.
const isForwarded = (part: Part) =>
  part.mimeType === "message/rfc822" && Array.isArray(part.parts) && part.parts.length > 0;
const attachmentIdOf = (part: Part) =>
  typeof part.partId === "string" &&
  ((typeof part.body?.attachmentId === "string" && part.body.attachmentId !== "") ||
    typeof part.body?.data === "string" ||
    isForwarded(part))
    ? `part:${part.partId}`
    : undefined;
const headerOf = (headers: unknown, name: string) => {
  if (!Array.isArray(headers)) return undefined;
  const found = headers.find(
    (entry: { readonly name?: unknown }) =>
      typeof entry?.name === "string" && entry.name.toLowerCase() === name.toLowerCase(),
  ) as { readonly value?: unknown } | undefined;
  return typeof found?.value === "string" ? found.value : undefined;
};
export const isPicture = (type: string) => /^\s*image\//i.test(type);
/** A picture shown within the text. Apple Mail calls every file inline, and a PDF is still a file. */
export const isInlinePart = (part: unknown) => {
  const { headers, mimeType } = (part ?? {}) as Part;
  if (typeof mimeType !== "string" || !isPicture(mimeType)) return false;
  const disposition = headerOf(headers, "Content-Disposition");
  return disposition !== undefined
    ? /^\s*inline\b/i.test(disposition)
    : headerOf(headers, "Content-ID") !== undefined;
};
const isAttachment = (part: Part) => typeof part.filename === "string" && part.filename !== "";
const fileOf = (part: Part) => {
  const attachmentId = attachmentIdOf(part);
  return {
    name: String(part.filename),
    type: typeof part.mimeType === "string" ? part.mimeType : "unknown",
    bytes: typeof part.body?.size === "number" ? part.body.size : null,
    ...(attachmentId === undefined ? {} : { attachmentId }),
    ...(isInlinePart(part) ? { inline: true as const } : {}),
  };
};
export const attachmentPart = (payload: unknown, id: string) => {
  const parts: Array<Part> = [];
  walk(payload, parts);
  const part = parts.find((item) => isAttachment(item) && attachmentIdOf(item) === id);
  return part === undefined
    ? undefined
    : {
        ...fileOf(part),
        data: typeof part.body?.data === "string" ? part.body.data : undefined,
        /** This read's own download id, good for this payload only. */
        fetchId: typeof part.body?.attachmentId === "string" ? part.body.attachmentId : undefined,
      };
};

/** A mail attached to the payload's message, as Gmail unfolds it: its headers, text and files. */
export const forwardedPart = (payload: unknown, id: string) => {
  const parts: Array<Part> = [];
  walk(payload, parts);
  const part = parts.find(
    (item) => isAttachment(item) && attachmentIdOf(item) === id && isForwarded(item),
  );
  if (part === undefined) return undefined;
  const inner = (part.parts as ReadonlyArray<Part>)[0]!;
  const header = (name: string) => headerOf(inner.headers, name) ?? null;
  return {
    name: String(part.filename),
    from: header("From"),
    subject: header("Subject") ?? "",
    date: header("Date"),
    ...messageBody({ parts: part.parts }),
  };
};

/** The forwarded mails a part sits in, outermost first: their subject and text. */
export const forwardedAround = (payload: unknown, id: string) => {
  const around: Array<{ readonly subject: string; readonly text: string }> = [];
  const find = (part: unknown, depth: number): boolean => {
    if (depth > 12 || typeof part !== "object" || part === null) return false;
    const one = part as Part;
    if (isAttachment(one) && attachmentIdOf(one) === id) return true;
    const children = Array.isArray(one.parts) ? one.parts : [];
    const enclosing =
      isForwarded(one) && typeof one.partId === "string"
        ? forwardedPart(payload, `part:${one.partId}`)
        : undefined;
    if (enclosing !== undefined) around.push({ subject: enclosing.subject, text: enclosing.text });
    if (children.some((child) => find(child, depth + 1))) return true;
    if (enclosing !== undefined) around.pop();
    return false;
  };
  find(payload, 0);
  return around;
};

/** Shorter than this, with far more in the HTML beside it, a plain text only says to open the HTML. */
const STUB_CHARS = 300;
/** What the sender wrote, in order; a mail within it only when there is nothing else. */
const textOf = (part: Part, depth = 0): string => {
  if (depth > 12 || typeof part !== "object" || part === null || isAttachment(part)) return "";
  const type = String(part.mimeType ?? "")
    .split(";", 1)[0]!
    .trim()
    .toLowerCase();
  if (!Array.isArray(part.parts)) {
    if (typeof part.body?.data !== "string") return "";
    const body = fromBase64Url(part.body.data);
    return type === "text/plain" ? tidy(body) : type === "text/html" ? htmlToText(body) : "";
  }
  const parts = (part.parts as ReadonlyArray<Part>)
    .map((child) => ({ type: String(child?.mimeType ?? ""), text: textOf(child, depth + 1) }))
    .filter((child) => child.text !== "");
  if (type === "multipart/alternative") {
    const plain = parts.find((child) => /^text\/plain\b/i.test(child.type));
    const rich = parts.findLast((child) => child !== plain)?.text ?? "";
    return plain === undefined ||
      (plain.text.length < STUB_CHARS && rich.length > 3 * plain.text.length)
      ? rich
      : plain.text;
  }
  const own = parts.filter((child) => !/^message\//i.test(child.type));
  return (own.length > 0 ? own : parts).map((child) => child.text).join("\n\n");
};

/** A message payload's text, and the attachments it names (never fetched). */
export const messageBody = (payload: unknown) => {
  const parts: Array<Part> = [];
  walk(payload, parts);
  return { text: textOf(payload as Part), attachments: parts.filter(isAttachment).map(fileOf) };
};

type MailWords = { readonly subject: string; readonly text: string };
/** How much of one header block or one text part of a mail file is read. */
const HEAD_CHARS = 16_000;
const PART_CHARS = 200_000;

const inCharset = (bytes: Uint8Array, charset = "utf-8") => {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
};
const unpacked = (raw: string, how: string) =>
  how === "base64"
    ? Buffer.from(raw, "base64")
    : Buffer.from(
        how === "quoted-printable"
          ? raw
              .replace(/=\r?\n/g, "")
              .replace(/=([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
          : raw,
        "latin1",
      );
const subjectIn = (raw: string) =>
  inCharset(Buffer.from(raw.slice(0, 2_000), "latin1"))
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?([^?*]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (_, charset, how, said) =>
      /b/i.test(how)
        ? inCharset(unpacked(said, "base64"), charset)
        : inCharset(unpacked(said.replaceAll("_", " "), "quoted-printable"), charset),
    );

/** An Outlook .msg keeps its words as runs of text between binary, those of attached mails too. */
const msgWords = (file: Buffer): ReadonlyArray<MailWords> => {
  const wide = file.toString("utf16le").match(/[\t\r\n -\u2e7f]{4,20000}/g) ?? [];
  const narrow = file.toString("latin1").match(/[\t\r\n -~\u00a0-\u00ff]{12,20000}/g) ?? [];
  const text = [...wide, ...narrow]
    // Names of the file's own parts, and the mail's transport headers, are nobody's words.
    .filter((run) => !/^(?:__|Root Entry|[\w-]+: .*\r?\n[\w-]+: )/.test(run))
    .map((run) =>
      /<(?:html|body|div|p)\b/i.test(run) ? htmlToText(run.slice(0, PART_CHARS)) : run,
    )
    .join("\n")
    .slice(0, PART_CHARS);
  // The guard looks at a mail's opening, and here any place may be one.
  return Array.from({ length: Math.ceil(text.length / 1_000) }, (_, at) => ({
    subject: "",
    text: text.slice(at * 1_000, at * 1_000 + 2_000),
  }));
};

/** The words of a mail saved as a file (.eml or .msg), and of each mail attached in it. */
export const mailFileWords = (file: Uint8Array): ReadonlyArray<MailWords> => {
  const found: Array<MailWords> = [];
  let left = 1_000;
  const read = (raw: string, within: string | undefined, depth: number) => {
    if (left-- <= 0 || depth > 10) return;
    if (raw.startsWith("\u00d0\u00cf\u0011\u00e0")) {
      found.push(...msgWords(Buffer.from(raw, "latin1")));
      return;
    }
    const at = raw.search(/^\r?\n|\r?\n\r?\n/);
    const head = raw.slice(0, at < 0 ? HEAD_CHARS : Math.min(at, HEAD_CHARS));
    const body = at < 0 ? "" : raw.slice(at).replace(/^(?:\r?\n){1,2}/, "");
    const lines = head.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
    const header = (name: string) =>
      lines
        .find((line) => line.toLowerCase().startsWith(`${name}:`))
        ?.slice(name.length + 1)
        .trim() ?? "";
    const subject = within ?? subjectIn(header("subject"));
    if (within === undefined) found.push({ subject, text: "" });
    const type = header("content-type");
    const how = header("content-transfer-encoding").toLowerCase();
    const boundary = /\bboundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type);
    const name = /name\*?="?([^";]+)/i.exec(`${header("content-disposition")};${type}`)?.[1] ?? "";
    if (/^multipart\//i.test(type) && boundary !== null)
      for (const part of body.split(`--${boundary[1] ?? boundary[2]}`, left + 1).slice(1))
        read(part.replace(/^[ \t]*\r?\n/, ""), subject, depth + 1);
    else if (/^message\/rfc822/i.test(type) || /\.(?:eml|msg)\s*$/i.test(name))
      read(unpacked(body, how).toString("latin1"), undefined, depth + 1);
    else if (type === "" || /^text\//i.test(type)) {
      const charset = /\bcharset="?([^";\s]+)/i.exec(type)?.[1];
      const text = inCharset(unpacked(body.slice(0, PART_CHARS), how), charset);
      found.push({ subject, text: /^text\/html/i.test(type) ? htmlToText(text) : text });
    }
  };
  read(Buffer.from(file).toString("latin1"), undefined, 0);
  return found;
};
