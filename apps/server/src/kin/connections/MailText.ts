/**
 * Mail as text an agent can read: the plain part when there is one, else the HTML with hidden
 * text dropped, and bodies of sign-in and security mail withheld. All of it stays outside text.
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
const HIDDEN =
  /<(\w+)\b[^>]*?(?:\bhidden\b|display\s*:\s*none|visibility\s*:\s*hidden|font-size\s*:\s*0(?![.\d])|opacity\s*:\s*0(?![.\d])|max-height\s*:\s*0(?![.\d]))[^>]*>[\s\S]*?<\/\1\s*>/gi;

export const htmlToText = (html: string) => {
  let text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|head|title|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, "");
  for (let pass = 0; pass < 4; pass++) {
    const next = text.replace(HIDDEN, "");
    if (next === text) break;
    text = next;
  }
  text = text
    .replace(
      /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a\s*>/gi,
      (_, href, label) => `${label} (${href})`,
    )
    .replace(/<(br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/t[dh]\s*>/gi, " ")
    .replace(/<\/(p|div|tr|li|h[1-6]|blockquote|table|section)\s*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "- ")
    .replace(/<[^>]+>/g, "");
  return tidy(decodeEntities(text));
};

const tidy = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const SIGN_IN_SUBJECT =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|links?|pins?|passcodes?|passwords?|tokens?)|password\s+reset|reset\s+(?:your\s+)?password|magic\s+links?|passcodes?|2fa|otp|verify\s+your\s+(?:email|account|identity))(?![\p{L}\p{M}\p{N}_])/iu;

const AUTH_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|pins?|passcodes?|passwords?|tokens?)|otp|2fa)(?![\p{L}\p{M}\p{N}_])/giu;

const ANY_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|pins?|passcodes?|passwords?|tokens?)|otp|2fa|passcodes?|pins?|codes?)(?![\p{L}\p{M}\p{N}_])/giu;

const NON_AUTH_CODE_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:zip|postal|post|area|country|sort|branch|routing|tax|promo|coupon|discount|referral|voucher|error|status|exit|http|response|reason|project|client|customer|vendor|product|item|sku|part|order|merchant|currency|color|colour|account|cost|bank|state|city|region|airport|station|dress|source|bar|qr|morse|cheat|binary|machine|byte|clean|dead|legacy|open|review|base|club|dialing|dialling|calling|swift|bic|iban|micr|bsb|aba|isin|cusip|sedol|lei|ean|upc|isbn|issn|asin|hsn|sac|mcc|gl)[\s-]+$/iu;

const NON_AUTH_PIN_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:safety|bowling|hair|lapel|map|push|rolling|hat|tie|brooch|cotter|dowel|bobby|clothes|linch|lynch|king|split|clevis|roll|spring|firing|wrist|piston)[\s-]+$/iu;

const SIGN_IN_LINK_PHRASE =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|magic|recovery|password\s+reset)\s+links?|password\s+reset|reset\s+(?:your\s+)?password|verify\s+your\s+(?:email|account|identity)|confirm\s+your\s+(?:email|account))(?![\p{L}\p{M}\p{N}_])/iu;

const URL_PATTERN = /https?:\/\/[^\s<>()[\]"']+/gi;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

const EXPLICIT_SIGN_IN_PATH =
  /(?:^|\/)(?:reset[-_]?password|password[-_]?reset|forgot[-_]?password|recover[-_]?password|magic[-_]?link|one[-_]?time[-_]?(?:login|sign[-_]?in|link)|passwordless|email[-_]?login|login[-_]?link|signin[-_]?link)(?:\/|$)/i;

const AUTH_PATH_SEGMENT =
  /(?:^|\/)(?:sign[-_]?in|log[-_]?in|auth(?:enticate)?|magic|verify(?:[-_]?(?:email|account|identity|login))?|confirm(?:[-_]?(?:email|account|login))?|reset|recover(?:y)?|activate|activation|otp|2fa|mfa|sso|oauth|challenge|callback)(?:\/|$)/i;

const TOKEN_PARAM_NAME =
  /^(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|oobcode|auth|magic|verify|reset|passcode|session|t|k|c|u|p)$/i;

const STATIC_INFO_PATH =
  /^\/(?:help|faq|faqs|support|settings|security|docs|privacy|terms|about|contact|status|blog)(?:\/[a-z0-9-]+)?\/?$/i;

const NUMERIC_CODE_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?:[A-Z]-\d{4,8}|(?:\d{3}[- ]\d{3}|\d{4}[- ]\d{4})(?!\s+\d{3,4}(?![\p{N}]))|\d{4,8})(?![\p{L}\p{M}\p{N}_/-]|[.,]\d|%)`;

const ALNUM_CODE_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])(?:[A-Z0-9]{6,8}|[A-Z0-9]{3,4}-[A-Z0-9]{3,4})(?![\p{L}\p{M}\p{N}_/-]|[.,]\d)`;

const CODE_AFTER_NEAR = new RegExp(
  `^(?:[ \\t]*(?:[:=]|[\\u2013\\u2014-][ \\t]+)[ \\t]*\\n{0,2}[ \\t]*|[ \\t]*\\n{1,2}[ \\t]*|(?:[ \\t]+[\\p{L}\\p{M}'\\u2019-]+){0,2}(?:[ \\t]*[:=][ \\t]*\\n{0,2}[ \\t]*|[ \\t]*\\n{1,2}[ \\t]*|[ \\t]+))[*\\x60"'(\\[]{0,2}(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})`,
  "u",
);

const CODE_AFTER_SENTENCE = new RegExp(
  `(?:\\b(?:is|are)\\b(?:[ \\t]*\\n{1,2}[ \\t]*|[ \\t]+)|[:=][ \\t]*\\n{0,2}[ \\t]*)[*\\x60"'(\\[]{0,2}(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})`,
  "gu",
);

const CODE_BEFORE_MATCH = new RegExp(
  `(${NUMERIC_CODE_SOURCE})[*\\x60"')\\]]{0,2}(?:[ \\t]+(?:is|are|[\\u2013\\u2014-])[ \\t]+(?:(?:the|your|a|an)[ \\t]+)?(?:[\\p{L}\\p{M}'\\u2019-]+[ \\t]+){0,2}|(?:[ \\t]+[\\p{L}\\p{M}'\\u2019-]+){0,2}[ \\t]+|[ \\t]*\\([ \\t]*)$`,
  "iu",
);

const UNIT_AFTER_CODE =
  /^[ \t]+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|ms|kb|mb|gb|px|em|rem)(?![\p{L}\p{M}\p{N}_])/iu;

const UPPER_UNIT_TOKEN = /^\d+(?:SEC|SECS|MIN|MINS|HR|HRS|DAYS?)$/;

const NON_CODE_PREFIX =
  /(?<![\p{L}\p{M}\p{N}_])(?:ending|ends|ending\s+in|account|a\/c|acct|card|ref|reference|order|invoice|inv|ticket|case|call|dial|phone|tel|toll[- ]?free|sms|ext|extension|balance|amount|total|paid|debited|credited|port|line|page|year|since)\s*(?:no\.?|num\.?|number|#|:|-)?\s*$/iu;

const ISO_CODE_PREFIX = /(?<![\p{L}\p{M}\p{N}_])[A-Z]{3}[ \t]+$/u;

const BODY_INSPECT_CHARS = 2000;

export const CODE_HIDDEN = "[code hidden]";
export const LINK_HIDDEN = "[link hidden]";
export const WITHHELD =
  "[body withheld: this looks like a sign-in or password-reset message; sign-in codes and reset links aren't shown to agents]";

type RedactSpan = {
  readonly start: number;
  readonly end: number;
  readonly kind: "code" | "link";
};

const findUrls = (text: string) => {
  const urls: Array<{ readonly start: number; readonly end: number; readonly url: string }> = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    const raw = match[0].replace(TRAILING_URL_PUNCT, "");
    if (raw.length === 0) continue;
    urls.push({ start, end: start + raw.length, url: raw });
  }
  return urls;
};

const hasTokenInParams = (params: URLSearchParams) => {
  for (const [name, value] of params.entries()) {
    if (TOKEN_PARAM_NAME.test(name) && value.length >= 4) return true;
    if (value.length >= 24 && /^[A-Za-z0-9._~%+-]+$/.test(value)) return true;
  }
  return false;
};

const hasTokenQuery = (parsed: URL) => {
  if (hasTokenInParams(parsed.searchParams)) return true;
  if (parsed.hash.length > 1) {
    const fragment = parsed.hash.slice(1);
    const queryAt = fragment.indexOf("?");
    const params = new URLSearchParams(queryAt >= 0 ? fragment.slice(queryAt + 1) : fragment);
    if (hasTokenInParams(params)) return true;
  }
  return false;
};

const hasTokenPathAfterAuth = (pathname: string) => {
  const match = AUTH_PATH_SEGMENT.exec(pathname);
  if (match === null) return false;
  const tail = pathname.slice(match.index + match[0].length);
  return tail
    .split("/")
    .filter((segment) => segment !== "")
    .some(
      (segment) =>
        /^\d{6,}$/.test(segment) ||
        (segment.length >= 16 && /^[A-Za-z0-9._~-]+$/.test(segment)) ||
        (segment.length >= 8 &&
          /[A-Za-z]/.test(segment) &&
          /\d/.test(segment) &&
          /^[A-Za-z0-9._~-]+$/.test(segment)),
    );
};

const isSignInUrl = (parsed: URL) => {
  const path = parsed.pathname.toLowerCase();
  if (EXPLICIT_SIGN_IN_PATH.test(path)) return true;
  return AUTH_PATH_SEGMENT.test(path) && (hasTokenQuery(parsed) || hasTokenPathAfterAuth(path));
};

const isActionOrSignInUrl = (parsed: URL) => {
  if (isSignInUrl(parsed)) return true;
  if (parsed.search.length > 1 || parsed.hash.length > 1) return true;
  if (STATIC_INFO_PATH.test(parsed.pathname)) return false;
  return parsed.pathname
    .split("/")
    .filter((segment) => segment !== "")
    .some((segment) => /\d/.test(segment) || segment.length >= 12);
};

const hasLinkPhraseBefore = (text: string, urlStart: number) => {
  const raw = text.slice(Math.max(0, urlStart - 100), urlStart);
  const gap = raw.lastIndexOf("\n\n\n");
  const window = (gap >= 0 ? raw.slice(gap + 3) : raw).trimEnd().replace(/[.!?]+$/, "");
  let lastBreak = -1;
  for (const match of window.matchAll(/[.!?](?:\s|$)/g)) lastBreak = match.index;
  const context = lastBreak >= 0 ? window.slice(lastBreak + 1) : window;
  return SIGN_IN_LINK_PHRASE.test(context);
};

const findLinkSpans = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number; readonly url: string }>,
  mode: "auth" | "any",
): Array<RedactSpan> => {
  const spans: Array<RedactSpan> = [];
  for (const item of urls) {
    const parsed = URL.parse(item.url);
    if (parsed === null) continue;
    const byUrl = isSignInUrl(parsed);
    const byPhrase = hasLinkPhraseBefore(text, item.start) && isActionOrSignInUrl(parsed);
    if (mode === "auth" ? byPhrase : byUrl || byPhrase)
      spans.push({ start: item.start, end: item.end, kind: "link" });
  }
  return spans;
};

const isSkippedLabel = (text: string, start: number, end: number, raw: string) => {
  const lower = raw.toLowerCase();
  const before = text.slice(Math.max(0, start - 32), start);
  if ((lower === "code" || lower === "codes") && NON_AUTH_CODE_BEFORE.test(before)) return true;
  if ((lower === "pin" || lower === "pins") && NON_AUTH_PIN_BEFORE.test(before)) return true;
  // Don't treat hyphenated identifiers such as PIN-2041 or CODE-1234 as a code label.
  if ((lower === "pin" || lower === "code") && /^-\d/.test(text.slice(end, end + 4))) return true;
  return false;
};

const isValidCodeMatch = (
  text: string,
  codeStart: number,
  codeEnd: number,
  token: string,
  requireExplicitAlnum: boolean,
  rejectIsoBefore: boolean,
) => {
  const hasLetter = /[A-Z]/.test(token);
  const isSingleLetterPrefix = /^[A-Z]-\d{4,8}$/.test(token);
  if (hasLetter && !isSingleLetterPrefix) {
    if (!requireExplicitAlnum || UPPER_UNIT_TOKEN.test(token)) return false;
  }
  const before = text.slice(Math.max(0, codeStart - 40), codeStart);
  if (NON_CODE_PREFIX.test(before)) return false;
  if (rejectIsoBefore && ISO_CODE_PREFIX.test(before)) return false;
  if (UNIT_AFTER_CODE.test(text.slice(codeEnd, codeEnd + 24))) return false;
  return true;
};

const insideAnyUrl = (
  start: number,
  end: number,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
) => urls.some((url) => start < url.end && end > url.start);

const findCodeSpans = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  mode: "auth" | "any",
): Array<RedactSpan> => {
  const spans: Array<RedactSpan> = [];
  const pattern = mode === "auth" ? AUTH_CODE_LABEL : ANY_CODE_LABEL;
  for (const label of text.matchAll(pattern)) {
    const labelStart = label.index;
    const labelEnd = labelStart + label[0].length;
    if (insideAnyUrl(labelStart, labelEnd, urls)) continue;
    if (isSkippedLabel(text, labelStart, labelEnd, label[0])) continue;

    // 1. Immediately after the code label (0-2 words, delimiter, or up to two newlines).
    const afterFull = text.slice(labelEnd, labelEnd + 120);
    const stopIdx = afterFull.search(/[.!?](?:\s|$)|;|\n\n\n/);
    const afterSentence = stopIdx >= 0 ? afterFull.slice(0, stopIdx) : afterFull;
    const near = CODE_AFTER_NEAR.exec(afterSentence);
    let matchedAfter = false;
    if (near !== null) {
      const token = near[1]!;
      const tokenOffset = near[0].lastIndexOf(token);
      const codeStart = labelEnd + tokenOffset;
      const codeEnd = codeStart + token.length;
      const explicitAlnum = /[:=\n]|\b(?:is|are)\b/i.test(near[0].slice(0, tokenOffset));
      if (
        !insideAnyUrl(codeStart, codeEnd, urls) &&
        isValidCodeMatch(text, codeStart, codeEnd, token, explicitAlnum, false)
      ) {
        spans.push({ start: codeStart, end: codeEnd, kind: "code" });
        matchedAfter = true;
      }
    }

    // 2. Later in the same sentence after `is`/`are`/`:`/`=` for explicit auth labels
    //    (e.g. "Your OTP for transaction of 4,200 at Merchant is 482913").
    if (!matchedAfter && mode === "auth") {
      for (const found of afterSentence.matchAll(CODE_AFTER_SENTENCE)) {
        const token = found[1]!;
        const tokenOffset = found[0].lastIndexOf(token);
        const codeStart = labelEnd + found.index + tokenOffset;
        const codeEnd = codeStart + token.length;
        if (
          !insideAnyUrl(codeStart, codeEnd, urls) &&
          isValidCodeMatch(text, codeStart, codeEnd, token, true, true)
        ) {
          spans.push({ start: codeStart, end: codeEnd, kind: "code" });
          break;
        }
      }
    }

    // 3. Before the code label in the same clause (e.g. "482913 is your OTP").
    const beforeRaw = text.slice(Math.max(0, labelStart - 60), labelStart);
    const clauseBreak = Math.max(
      beforeRaw.lastIndexOf("."),
      beforeRaw.lastIndexOf("!"),
      beforeRaw.lastIndexOf("?"),
      beforeRaw.lastIndexOf(","),
      beforeRaw.lastIndexOf(";"),
      beforeRaw.lastIndexOf("\n"),
    );
    const beforeClause = clauseBreak >= 0 ? beforeRaw.slice(clauseBreak + 1) : beforeRaw;
    const beforeStart = labelStart - beforeClause.length;
    const before = CODE_BEFORE_MATCH.exec(beforeClause);
    if (before !== null) {
      const token = before[1]!;
      const codeStart = beforeStart + before.index;
      const codeEnd = codeStart + token.length;
      if (
        !insideAnyUrl(codeStart, codeEnd, urls) &&
        isValidCodeMatch(text, codeStart, codeEnd, token, false, true)
      )
        spans.push({ start: codeStart, end: codeEnd, kind: "code" });
    }
  }
  return spans;
};

const mergeSpans = (links: ReadonlyArray<RedactSpan>, codes: ReadonlyArray<RedactSpan>) => {
  const ordered = [
    ...links,
    ...codes.filter(
      (code) => !links.some((link) => code.start < link.end && code.end > link.start),
    ),
  ].toSorted((a, b) => a.start - b.start || b.end - a.end);
  const kept: Array<RedactSpan> = [];
  for (const span of ordered) {
    const prev = kept.at(-1);
    if (prev !== undefined && span.start < prev.end) continue;
    kept.push(span);
  }
  return kept;
};

/**
 * Redacts code-like tokens adjacent to code words and sign-in or password-reset links across the
 * full text, returning the sanitized text and counts of what was hidden.
 */
export const redactMailSecrets = (text: string) => {
  if (text === "") return { text, codes: 0, links: 0 };
  const urls = findUrls(text);
  const linkSpans = findLinkSpans(text, urls, "any");
  const codeSpans = [...findCodeSpans(text, urls, "auth"), ...findCodeSpans(text, urls, "any")];
  const spans = mergeSpans(linkSpans, codeSpans);
  if (spans.length === 0) return { text, codes: 0, links: 0 };
  let out = "";
  let cursor = 0;
  let codes = 0;
  let links = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start);
    if (span.kind === "link") {
      out += LINK_HIDDEN;
      links += 1;
    } else {
      out += CODE_HIDDEN;
      codes += 1;
    }
    cursor = span.end;
  }
  out += text.slice(cursor);
  return { text: out, codes, links };
};

const isSignInSubject = (subject: string) => {
  if (SIGN_IN_SUBJECT.test(subject)) return true;
  const urls = findUrls(subject);
  return (
    findCodeSpans(subject, urls, "any").length > 0 || findLinkSpans(subject, urls, "any").length > 0
  );
};

/**
 * Sign-in codes and reset links: an agent that reads them could be talked into using them.
 * Hides the whole body only when the subject names sign-in/reset mail or the first 2,000
 * characters of the body actually carry a code or reset/sign-in link near those words.
 */
export const looksLikeSignInMail = (subject: string, body: string) => {
  if (isSignInSubject(subject)) return true;
  if (body === "") return false;
  const head = body.slice(0, BODY_INSPECT_CHARS);
  const urls = findUrls(head);
  return (
    findCodeSpans(head, urls, "auth").length > 0 || findLinkSpans(head, urls, "auth").length > 0
  );
};

const hiddenNotice = (input: {
  readonly withheld: boolean;
  readonly codes: number;
  readonly links: number;
  readonly subjectHidden: boolean;
}) => {
  if (input.withheld) {
    return input.subjectHidden
      ? "Hid the body and sign-in details in the subject because sign-in codes and password-reset links aren't shown to agents."
      : "Hid the body because this looks like a sign-in or password-reset message; sign-in codes and reset links aren't shown to agents.";
  }
  const parts: Array<string> = [];
  if (input.codes > 0)
    parts.push(
      `${input.codes === 1 ? "1 sign-in code" : `${input.codes} sign-in codes`} (${CODE_HIDDEN})`,
    );
  if (input.links > 0)
    parts.push(
      `${input.links === 1 ? "1 sign-in or reset link" : `${input.links} sign-in or reset links`} (${LINK_HIDDEN})`,
    );
  if (parts.length === 0) return undefined;
  return `Hid ${parts.join(" and ")} because sign-in codes and password-reset links aren't shown to agents; the rest of the mail is shown.`;
};

/**
 * Mail subject and text guarded for an agent: sign-in or password-reset mail has its whole body
 * withheld; every other mail passes through with only inline codes and reset/sign-in links hidden,
 * and a one-line explanation whenever anything was hidden.
 */
export const guardMailText = (
  subject: string,
  body: string,
  options?: { readonly alternateSubject?: string },
) => {
  const withheld =
    looksLikeSignInMail(subject, body) ||
    (options?.alternateSubject !== undefined &&
      looksLikeSignInMail(options.alternateSubject, body));
  const safeSubject = redactMailSecrets(subject);
  const subjectHidden = safeSubject.codes > 0 || safeSubject.links > 0;
  if (withheld) {
    return {
      subject: safeSubject.text,
      text: WITHHELD,
      withheld: true as const,
      hidden: hiddenNotice({
        withheld: true,
        codes: safeSubject.codes,
        links: safeSubject.links,
        subjectHidden,
      }),
    };
  }
  const safeBody = redactMailSecrets(body);
  const codes = safeSubject.codes + safeBody.codes;
  const links = safeSubject.links + safeBody.links;
  const hidden = hiddenNotice({ withheld: false, codes, links, subjectHidden });
  return {
    subject: safeSubject.text,
    text: safeBody.text,
    withheld: false as const,
    ...(hidden === undefined ? {} : { hidden }),
  };
};

export const senderVerdictForAddress = (results: MailAuthResults, fromAddress: string | null) => {
  const from = fromAddress?.trim().toLowerCase();
  const domain = from !== undefined && isPlainAddress(from) ? (domainIn(from) ?? null) : null;
  return senderVerdict(results, domain);
};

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

const receiverVerdicts = (auth: MailAuthResults) => {
  if ("receiver" in auth) {
    if (auth.results.length !== 1) return { vouches: false, verdicts: [] };
    const stamp = auth.results[0]!.toLowerCase();
    const header = stamp.replace(MICROSOFT, "");
    const verdicts = parseVerdicts(header);
    // Microsoft stamps inbound mail. A second result makes the receiver's stamp ambiguous.
    const vouches =
      auth.isDraft !== true &&
      STAMP_METHODS.has(METHOD_RESULT.exec(header)?.[1] ?? "") &&
      verdicts.some(({ method, result }) => method === "compauth" && result === "pass");
    return { vouches, verdicts };
  }
  // Gmail puts its own named header above any results carried with the message.
  const header = (auth[0] ?? "").toLowerCase();
  const receiver = GMAIL.exec(header);
  const verdicts = parseVerdicts(receiver === null ? header : header.slice(receiver[0].length));
  return { vouches: receiver !== null, verdicts };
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

/** The receiving server's DMARC pass for exactly this From domain. */
export const dmarcPassedFor = (results: MailAuthResults, domain: string) => {
  const { vouches, verdicts } = receiverVerdicts(results);
  return vouches && !dmarcFailed(verdicts) && dmarcPass(verdicts, domain);
};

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
 * both passed.
 */
export const senderVerdict = (results: MailAuthResults, fromDomain: string | null) => {
  const microsoft = "receiver" in results;
  if (microsoft && results.results.length > 1) {
    return results.results.some(
      (header) => verdictOf(parseVerdicts(header.toLowerCase()), fromDomain) === "failed",
    )
      ? ("failed" as const)
      : ("not checked" as const);
  }
  const { vouches, verdicts } = receiverVerdicts(results);
  const verdict = verdictOf(verdicts, fromDomain);
  if (verdict !== "passed") return verdict;
  return vouches && (!microsoft || (fromDomain !== null && dmarcPass(verdicts, fromDomain)))
    ? ("passed" as const)
    : ("not checked" as const);
};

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
};

const fromBase64Url = (data: string) => Buffer.from(data, "base64url").toString("utf8");

const walk = (part: unknown, out: Array<Part>, depth = 0) => {
  if (depth > 12 || typeof part !== "object" || part === null) return;
  out.push(part as Part);
  const parts = (part as Part).parts;
  if (Array.isArray(parts)) for (const child of parts) walk(child, out, depth + 1);
};

// Gmail gives an attachment a new attachmentId on every read of its message; its partId stays.
const attachmentIdOf = (part: Part) =>
  typeof part.partId === "string" &&
  ((typeof part.body?.attachmentId === "string" && part.body.attachmentId !== "") ||
    typeof part.body?.data === "string")
    ? `part:${part.partId}`
    : undefined;
const isAttachment = (part: Part) => typeof part.filename === "string" && part.filename !== "";
const fileOf = (part: Part) => {
  const attachmentId = attachmentIdOf(part);
  return {
    name: String(part.filename),
    type: typeof part.mimeType === "string" ? part.mimeType : "unknown",
    bytes: typeof part.body?.size === "number" ? part.body.size : null,
    ...(attachmentId === undefined ? {} : { attachmentId }),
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

/** A message payload's text, and the attachments it names (never fetched). */
export const messageBody = (payload: unknown) => {
  const parts: Array<Part> = [];
  walk(payload, parts);
  const data = (part: Part) =>
    typeof part.body?.data === "string" ? fromBase64Url(part.body.data) : undefined;
  const plain = parts.find((part) => part.mimeType === "text/plain" && !isAttachment(part));
  const html = parts.find((part) => part.mimeType === "text/html" && !isAttachment(part));
  const plainText = plain === undefined ? undefined : data(plain);
  const htmlText = html === undefined ? undefined : data(html);
  const text =
    plainText !== undefined && plainText.trim() !== ""
      ? tidy(plainText)
      : htmlText !== undefined
        ? htmlToText(htmlText)
        : "";
  const attachments = parts.filter(isAttachment).map(fileOf);
  return { text, attachments };
};
