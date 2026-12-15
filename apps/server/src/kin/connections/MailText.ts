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
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|links?|pins?|passcodes?|passwords?|tokens?)|temporary\s+passwords?|password\s+reset|reset\s+(?:your\s+)?password|magic\s+links?|passcodes?|2fa|otp|verify\s+your\s+(?:email|account|identity)|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad|acceso|confirmaci[oó]n|inicio\s+de\s+sesi[oó]n)|contrase[nñ]a\s+temporal|restablecer\s+(?:tu|su|la)\s+contrase[nñ]a|enlace\s+(?:m[aá]gico|de\s+inicio)|code\s+de\s+(?:v[eé]rification|s[eé]curit[eé]|connexion|confirmation|validation)|mot\s+de\s+passe\s+temporaire|r[eé]initialiser\s+(?:votre|le)\s+mot\s+de\s+passe|lien\s+(?:magique|de\s+connexion)|(?:best[aä]tigungs|sicherheits|verifizierungs|anmelde|zugangs)codes?|einmalpasswort|tempor[aä]res\s+passwort|passwort\s+zur[uü]cksetzen|anmeldelink)(?![\p{L}\p{M}\p{N}_])/iu;

const FAIL_CLOSED_AUTH =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|links?|pins?|passcodes?|passwords?|tokens?)|temporary\s+passwords?|password\s+reset|reset\s+(?:your\s+)?password|magic\s+links?|2fa|otp|verify\s+your\s+(?:email|account|identity)|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad|acceso|confirmaci[oó]n|inicio\s+de\s+sesi[oó]n)|contrase[nñ]a\s+temporal|restablecer\s+(?:tu|su|la)\s+contrase[nñ]a|enlace\s+(?:m[aá]gico|de\s+inicio)|code\s+de\s+(?:v[eé]rification|s[eé]curit[eé]|connexion|confirmation|validation)|mot\s+de\s+passe\s+temporaire|r[eé]initialiser\s+(?:votre|le)\s+mot\s+de\s+passe|lien\s+(?:magique|de\s+connexion)|(?:best[aä]tigungs|sicherheits|verifizierungs|anmelde|zugangs)codes?|einmalpasswort|tempor[aä]res\s+passwort|passwort\s+zur[uü]cksetzen|anmeldelink)(?![\p{L}\p{M}\p{N}_])/iu;

const AUTH_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|pins?|passcodes?|passwords?|tokens?)|temporary\s+passwords?|otp|2fa|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad|acceso|confirmaci[oó]n|inicio\s+de\s+sesi[oó]n)|contrase[nñ]a\s+temporal|code\s+de\s+(?:v[eé]rification|s[eé]curit[eé]|connexion|confirmation|validation)|mot\s+de\s+passe\s+temporaire|(?:best[aä]tigungs|sicherheits|verifizierungs|anmelde|zugangs)codes?|einmalpasswort|tempor[aä]res\s+passwort)(?![\p{L}\p{M}\p{N}_])/giu;

const INLINE_AUTH_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|2fa|two[- ]factor|recovery|backup)\s+(?:codes?|pins?|passcodes?|passwords?|tokens?)|temporary\s+passwords?|passcodes?|otp|2fa|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad|acceso|confirmaci[oó]n|inicio\s+de\s+sesi[oó]n)|contrase[nñ]a\s+temporal|code\s+de\s+(?:v[eé]rification|s[eé]curit[eé]|connexion|confirmation|validation)|mot\s+de\s+passe\s+temporaire|(?:best[aä]tigungs|sicherheits|verifizierungs|anmelde|zugangs)codes?|einmalpasswort|tempor[aä]res\s+passwort)(?![\p{L}\p{M}\p{N}_])/giu;

const BARE_CODE_LABEL = /(?<![\p{L}\p{M}\p{N}_])(?:pins?|codes?)(?![\p{L}\p{M}\p{N}_])/giu;

const SIGN_IN_CONTEXT =
  /(?<![\p{L}\p{M}\p{N}_])(?:sign[- ]?in|log[- ]?in|login|password|passcode|verif(?:y|ication)|authenticat(?:e|ion)|2fa|two[- ]factor|otp|one[- ]time|magic\s+link|reset\s+(?:your\s+)?password|account\s+security|v[eé]rification|verificaci[oó]n|best[aä]tigung|sicherheit|connexion|anmeld)(?![\p{L}\p{M}\p{N}_])/iu;

const RECOVERY_LIST_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:recovery|backup)\s+codes?(?![\p{L}\p{M}\p{N}_])/giu;

const NON_AUTH_CODE_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:pin|tracking|booking|door|delivery|gate|entry|building|locker|wifi|wi-fi|meeting|conference|room|gift|redeem|offer|deal|campaign|partner|affiliate|invite|school|course|class|flight|seat|zip|postal|post|area|country|sort|branch|routing|tax|promo|coupon|discount|referral|voucher|error|status|exit|http|response|reason|project|client|customer|vendor|product|item|sku|part|order|merchant|currency|color|colour|account|cost|bank|state|city|region|airport|station|dress|source|bar|qr|morse|cheat|binary|machine|byte|clean|dead|legacy|open|review|base|club|dialing|dialling|calling|swift|bic|iban|micr|bsb|aba|isin|cusip|sedol|lei|ean|upc|isbn|issn|asin|hsn|sac|mcc|gl)[\s-]+$/iu;

const NON_AUTH_PIN_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:safety|bowling|hair|lapel|map|push|rolling|hat|tie|brooch|cotter|dowel|bobby|clothes|linch|lynch|king|split|clevis|roll|spring|firing|wrist|piston|postal|post|address|area|delivery|shipping|billing|city|state)[\s-]+$/iu;

const POSSESSIVE_PIN_BEFORE = /(?<![\p{L}\p{M}\p{N}_])(?:your|my|the|votre|ihr|tu|su)\s+$/iu;

const PROMO_AFTER_CODE = /^[ \t]+(?:for\s+\d+%\s+off|off\b|to\s+save\b|at\s+checkout\b)/iu;

const SIGN_IN_LINK_PHRASE =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]time|sign[- ]?in|log[- ]?in|login|access|auth(?:entication)?|magic|recovery|password\s+reset)\s+links?|(?:tap|click|open|follow)(?:\s+[a-z]+){0,3}\s+to\s+(?:sign[- ]?in|log[- ]?in|login)|password\s+reset|reset\s+(?:your\s+)?password|verify\s+your\s+(?:email|account|identity)|confirm\s+your\s+(?:email|account)|passwort\s+zur[uü]cksetzen|r[eé]initialiser\s+(?:votre|le)\s+mot\s+de\s+passe|restablecer\s+(?:tu|su|la)\s+contrase[nñ]a|lien\s+(?:magique|de\s+connexion)|enlace\s+(?:m[aá]gico|de\s+inicio)|anmeldelink)(?![\p{L}\p{M}\p{N}_])/iu;

const URL_PATTERN =
  /(?:https?:\/\/|(?<![\p{L}\p{M}\p{N}_./-])www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?=\/|\?|#|\s|$|[.,;:!?)>])|[a-z][a-z0-9+.-]{1,19}:\/\/)[^\s<>()"']+/giu;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

const EXPLICIT_SIGN_IN_PATH =
  /(?:^|\/)(?:reset[-_]?password|password[-_]?reset|forgot[-_]?password|recover[-_]?password|magic[-_]?(?:link|login|sign[-_]?in)|one[-_]?time[-_]?(?:login|sign[-_]?in|link)|passwordless|email[-_]?login|login[-_]?link|signin[-_]?link)(?:\/|$)/i;

const AUTH_PATH_SEGMENT =
  /(?:^|\/)(?:sign[-_]?in|log[-_]?in|auth(?:enticate)?|magic|verify(?:[-_]?(?:email|account|identity|login))?|confirm(?:[-_]?(?:email|account|login))?|reset|recover(?:y)?|activate|activation|otp|2fa|mfa|sso|oauth|challenge|callback)(?:\/|$)/i;

const TOKEN_PARAM_NAME =
  /^(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|oobcode|auth|magic|verify|reset|passcode|session|t|k|c|u|p)$|\[(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|auth|magic|verify|reset|passcode|session)\]/i;

const STATIC_INFO_PATH =
  /^\/(?:help|faq|faqs|support|settings|security|docs|privacy|terms|about|contact|status|blog)(?:\/[a-z0-9-]+)?\/?$/i;

const NUMERIC_CODE_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?:[A-Z]-\d{4,10}|(?:\d ){3,7}\d|\d{2} \d{2} \d{2}(?: \d{2})?|(?:\d{3}[- ]\d{3}|\d{4}[- ]\d{4})(?! \d{3,4}(?![\p{N}]))|\d{4,10})(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}]|%)`;

const ALNUM_CODE_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?:(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])(?:[A-Za-z0-9]{5,12}|[A-Za-z0-9]{3,5}-[A-Za-z0-9]{3,5})|[A-Z]{5,10})(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}])`;

const LINKING_VERB = String.raw`(?:is|are|est|ist|es|son|lautet)`;

const CODE_AFTER_NEAR = new RegExp(
  `^(?:[ \\t]*(?:[:=]|[\\u2013\\u2014-][ \\t]+)[ \\t]*\\n{0,2}[ \\t]*|[ \\t]*\\n{1,2}[ \\t]*|(?:[ \\t]+[\\p{L}\\p{M}'\\u2019-]+){0,2}(?:[ \\t]*[:=][ \\t]*\\n{0,2}[ \\t]*|[ \\t]*\\n{1,2}[ \\t]*|[ \\t]+))[*\\x60"'(\\[]{0,2}(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})`,
  "u",
);

const CODE_AFTER_SENTENCE = new RegExp(
  `(?:\\b${LINKING_VERB}\\b(?:[ \\t]*\\n{1,2}[ \\t]*|[ \\t]+)|[:=][ \\t]*\\n{0,2}[ \\t]*)[*\\x60"'(\\[]{0,2}(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})`,
  "giu",
);

const CODE_BEFORE_MATCH = new RegExp(
  `(${NUMERIC_CODE_SOURCE})[*\\x60"')\\]]{0,2}(?:[ \\t]+(?:${LINKING_VERB}|[\\u2013\\u2014-])[ \\t]+(?:(?:the|your|a|an|le|la|votre|der|die|das|ihr|el|tu|su)[ \\t]+)?(?:[\\p{L}\\p{M}'\\u2019-]+[ \\t]+){0,2}|(?:[ \\t]+[\\p{L}\\p{M}'\\u2019-]+){0,2}[ \\t]+|[ \\t]*\\([ \\t]*)$`,
  "iu",
);

const ENTER_TO_SIGN_IN = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}_])(?:enter|use|type|input|submit)[ \\t]+[*\\x60"'(\\[]{0,2}(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})[*\\x60"')\\]]{0,2}[ \\t]+to[ \\t]+(?:sign[- ]?in|log[- ]?in|login|verify|confirm|authenticate|complete[ \\t]+(?:your[ \\t]+)?(?:sign[- ]?in|log[- ]?in|login|verification))(?![\\p{L}\\p{M}\\p{N}_])`,
  "giu",
);

const UNIT_AFTER_CODE =
  /^[ \t]+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|ms|kb|mb|gb|px|em|rem)(?![\p{L}\p{M}\p{N}_])/iu;

const DURATION_TOKEN = /^\d+(?:s|sec|secs|min|mins|hr|hrs|days?)$/i;

const UPPER_NON_CODE_WORD =
  /^(?:NONE|NEEDED|REQUIRED|BELOW|ABOVE|EXPIRED|VALID|INVALID|PLEASE|CLICK|ENTER|NEVER|SHARE|ANYONE|EMAIL|LOGIN|SIGNIN|RESET|HTTPS|CHECK|READY|ACTIVE|PENDING|UPDATE|SUPPORT|CONTACT|DETAILS|MESSAGE|BUTTON|SECURE|SAFETY|FRAUD|ALERT|NOTICE|THANK|THANKS|HELLO|ERROR|STATUS|EMPTY|FALSE|DEBIT|CREDIT|TOTAL|AMOUNT)$/;

const NON_CODE_PREFIX =
  /(?<![\p{L}\p{M}\p{N}_])(?:ending|ends|ending\s+in|account|a\/c|acct|card|ref|reference|order|invoice|inv|ticket|case|call|dial|phone|tel|toll[- ]?free|sms|ext|extension|balance|amount|total|paid|debited|credited|port|line|page|year|since|conduct)\s*(?:no\.?|num\.?|number|#|:|-)?\s*$/iu;

const ISO_CODE_PREFIX = /(?<![\p{L}\p{M}\p{N}_])[A-Z]{3}[ \t]+$/u;

const WARNING_OR_INFO_SENTENCE =
  /(?:(?:never|don['’]?t|do\s+not|not\s+to|should\s+not|must\s+not|please\s+avoid|avoid)\b[^.!?\n]{0,80}\b(?:shar(?:e[ds]?|ing)|disclos(?:e[ds]?|ing)|tell(?:ing)?|giv(?:e|ing)|forward(?:ing)?|reveal(?:ing)?|send(?:ing)?|provid(?:e|ing)|divulg(?:e|ing)|pass(?:ing)?\s+on|ask(?:s|ed|ing)?(?:\s+you)?\s+for|request(?:s|ed|ing)?)\b|(?:bank|we|our\s+(?:staff|team|employees|representatives)|support|customer\s+care)\b[^.!?\n]{0,50}\b(?:will\s+)?(?:never|not|do\s+not|don['’]?t)\b[^.!?\n]{0,40}\b(?:ask|call|email|request|seek)\b|\bshar(?:e[ds]?|ing)\b[^.!?\n]{0,40}\bwith\s+anyone\b|\bkeep\s+(?:your\s+)?(?:otp|pin|password|code|details|credentials)\s+(?:confidential|secret|safe|private)\b|\bfor\s+your\s+(?:own\s+)?(?:security|safety|protection)\b[^.!?\n]{0,80}\b(?:never|do\s+not|don['’]?t|avoid|keep)\b|\b(?:beware|watch\s+out|protect\s+yourself|stay\s+safe)\b[^.!?\n]{0,60}\b(?:fraud|scam|phishing|sharing)\b|\b(?:help|faq|faqs|documentation|docs|guide|learn\s+more|read\s+more|support\s+article)\b|\b(?:in\s+(?:your\s+)?(?:account\s+)?settings|security\s+settings|account\s+settings|preferences)\b|\b(?:enable|turn\s+on|set\s+up|configure|manage|recommend(?:s|ed)?\s+(?:enabling|using|turning\s+on))\b[^.!?\n]{0,50}\b(?:2fa|two[- ]factor|otp|authentication|security)\b|साझा\s*न|शेयर\s*न|किसी\s+को\s+(?:भी\s+)?न\s*(?:बताएं|बतायें|दें|भेजें)|niemals\s+(?:weitergeben|teilen)|ne\s+partagez\s+jamais|nunca\s+compartas?)/iu;

const SENTENCE_SPLIT = /(?:\r?\n)+|[.!?।](?:\s|$)/u;

const STRIPPED_INVISIBLE = /^[\u00AD\u200B-\u200D\u2060\uFEFF]$/u;
const UNICODE_SPACE = /^\p{Zs}$/u;
const UNICODE_DIGIT = /^\p{Nd}$/u;
const NEEDS_NORMALIZATION = /[^\x00-\x7F]/;

const BODY_INSPECT_CHARS = 2000;

export const CODE_HIDDEN = "[code hidden]";
export const LINK_HIDDEN = "[link hidden]";
export const WITHHELD =
  "[body withheld: this looks like a sign-in or password-reset message; codes and reset links aren't shown to agents; the person can open the mail in their own mail app]";

type RedactSpan = {
  readonly start: number;
  readonly end: number;
  readonly kind: "code" | "link";
};

type NormalizedText = {
  readonly text: string;
  readonly startMap: Int32Array | null;
  readonly endMap: Int32Array | null;
};

const digitCache = new Map<number, string>();
const toAsciiDigit = (cp: number) => {
  const cached = digitCache.get(cp);
  if (cached !== undefined) return cached;
  let start = cp;
  while (start > 0 && UNICODE_DIGIT.test(String.fromCodePoint(start - 1))) start -= 1;
  const digit = String((cp - start) % 10);
  digitCache.set(cp, digit);
  return digit;
};

const normalizeChar = (ch: string, cp: number) => {
  if (STRIPPED_INVISIBLE.test(ch)) return "";
  if (UNICODE_SPACE.test(ch)) return " ";
  if (cp >= 0x80) {
    const folded = ch.normalize("NFKC");
    if (folded.length === 1) {
      const foldedCp = folded.codePointAt(0)!;
      if (foldedCp >= 0x30 && foldedCp <= 0x39) return folded;
      if (UNICODE_SPACE.test(folded)) return " ";
      if (UNICODE_DIGIT.test(folded)) return toAsciiDigit(foldedCp);
    }
    if (folded.length > 1) {
      let out = "";
      for (const piece of folded) {
        const pieceCp = piece.codePointAt(0)!;
        if (UNICODE_SPACE.test(piece)) out += " ";
        else if (pieceCp >= 0x80 && UNICODE_DIGIT.test(piece)) out += toAsciiDigit(pieceCp);
        else out += piece;
      }
      return out;
    }
    return folded;
  }
  return ch;
};

const normalizeWithMap = (original: string): NormalizedText => {
  if (!NEEDS_NORMALIZATION.test(original)) {
    return { text: original, startMap: null, endMap: null };
  }
  const chunks: Array<string> = [];
  const starts: Array<number> = [];
  const ends: Array<number> = [];
  let index = 0;
  while (index < original.length) {
    const cp = original.codePointAt(index)!;
    const width = cp > 0xffff ? 2 : 1;
    const ch = original.slice(index, index + width);
    const replacement = normalizeChar(ch, cp);
    if (replacement !== "") {
      chunks.push(replacement);
      for (let k = 0; k < replacement.length; k += 1) {
        starts.push(index);
        ends.push(index + width);
      }
    }
    index += width;
  }
  return {
    text: chunks.join(""),
    startMap: Int32Array.from(starts),
    endMap: Int32Array.from(ends),
  };
};

const normalizeForMatch = (original: string) =>
  NEEDS_NORMALIZATION.test(original) ? normalizeWithMap(original).text : original;

const trimRawUrl = (matched: string) => {
  let raw = matched.replace(TRAILING_URL_PUNCT, "");
  // Keep balanced `[key]` query brackets inside URLs, but drop an enclosing `]`.
  while (raw.endsWith("]")) {
    const opens = raw.split("[").length - 1;
    const closes = raw.split("]").length - 1;
    if (closes > opens) raw = raw.slice(0, -1).replace(TRAILING_URL_PUNCT, "");
    else break;
  }
  return raw;
};

const findUrls = (text: string) => {
  const urls: Array<{ readonly start: number; readonly end: number; readonly url: string }> = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    const raw = trimRawUrl(match[0]);
    if (raw.length === 0) continue;
    urls.push({ start, end: start + raw.length, url: raw });
  }
  return urls;
};

/** Binary search over sorted non-overlapping spans: O(log n). */
const overlapsSorted = (
  start: number,
  end: number,
  sorted: ReadonlyArray<{ readonly start: number; readonly end: number }>,
) => {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const item = sorted[mid]!;
    if (end <= item.start) hi = mid - 1;
    else if (start >= item.end) lo = mid + 1;
    else return true;
  }
  return false;
};

const parseUrl = (raw: string) => {
  const normalized = /^www\./i.test(raw) ? `https://${raw}` : raw;
  return URL.parse(normalized);
};

const effectivePath = (parsed: URL) =>
  parsed.protocol === "http:" || parsed.protocol === "https:"
    ? parsed.pathname.toLowerCase()
    : `/${parsed.hostname.toLowerCase()}${parsed.pathname.toLowerCase()}`;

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
  const path = effectivePath(parsed);
  if (EXPLICIT_SIGN_IN_PATH.test(path)) return true;
  return AUTH_PATH_SEGMENT.test(path) && (hasTokenQuery(parsed) || hasTokenPathAfterAuth(path));
};

const isActionOrSignInUrl = (parsed: URL) => {
  if (isSignInUrl(parsed)) return true;
  if (parsed.search.length > 1 || parsed.hash.length > 1) return true;
  if (STATIC_INFO_PATH.test(parsed.pathname)) return false;
  return effectivePath(parsed)
    .split("/")
    .filter((segment) => segment !== "")
    .some((segment) => /\d/.test(segment) || segment.length >= 12);
};

const hasLinkPhraseBefore = (text: string, urlStart: number) => {
  const raw = text.slice(Math.max(0, urlStart - 220), urlStart);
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
    const parsed = parseUrl(item.url);
    if (parsed === null) continue;
    const byUrl = isSignInUrl(parsed);
    const byPhrase = hasLinkPhraseBefore(text, item.start) && isActionOrSignInUrl(parsed);
    if (mode === "auth" ? byPhrase : byUrl || byPhrase)
      spans.push({ start: item.start, end: item.end, kind: "link" });
  }
  return spans;
};

const isSkippedBareLabel = (
  text: string,
  start: number,
  end: number,
  raw: string,
  subjectMode: boolean,
) => {
  const lower = raw.toLowerCase();
  const before = text.slice(Math.max(0, start - 32), start);
  const after = text.slice(end, end + 24);
  if ((lower === "code" || lower === "codes") && NON_AUTH_CODE_BEFORE.test(before)) return true;
  if ((lower === "code" || lower === "codes") && /^\s+of\s+conduct\b/i.test(after)) return true;
  if ((lower === "pin" || lower === "pins") && NON_AUTH_PIN_BEFORE.test(before)) return true;
  // Don't treat hyphenated identifiers such as PIN-2041 or CODE-1234 as a code label.
  if ((lower === "pin" || lower === "code") && /^-\d/.test(after)) return true;
  // Bare "PIN 560001" is commonly a postal code; require possessive or explicit delimiter/is-your.
  if (lower === "pin" || lower === "pins") {
    const hasPossessive = POSSESSIVE_PIN_BEFORE.test(before);
    const hasColon = /^[ \t]*[:=]/.test(after);
    const hasBeforeLink = /\b(?:is|are|est|ist|es)\s+(?:the\s+|your\s+)?$/i.test(before);
    if (!hasPossessive && !hasBeforeLink && (!subjectMode || !hasColon)) return true;
  }
  return false;
};

const isValidCodeMatch = (
  text: string,
  codeStart: number,
  codeEnd: number,
  token: string,
  allowAlnum: boolean,
  rejectIsoBefore: boolean,
) => {
  const hasLetter = /[A-Za-z]/.test(token);
  const isSingleLetterPrefix = /^[A-Z]-\d{4,10}$/.test(token);
  if (hasLetter && !isSingleLetterPrefix) {
    if (!allowAlnum || DURATION_TOKEN.test(token) || UPPER_NON_CODE_WORD.test(token)) return false;
  }
  const before = text.slice(Math.max(0, codeStart - 40), codeStart);
  if (NON_CODE_PREFIX.test(before)) return false;
  if (rejectIsoBefore && ISO_CODE_PREFIX.test(before)) return false;
  const after = text.slice(codeEnd, codeEnd + 28);
  if (UNIT_AFTER_CODE.test(after)) return false;
  if (PROMO_AFTER_CODE.test(after)) return false;
  return true;
};

const scanLabelMatches = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  pattern: RegExp,
  options: {
    readonly bare: boolean;
    readonly allowLongSentence: boolean;
    readonly allowAlnum: boolean;
    readonly subjectMode: boolean;
  },
  spans: Array<RedactSpan>,
) => {
  for (const label of text.matchAll(pattern)) {
    const labelStart = label.index;
    const labelEnd = labelStart + label[0].length;
    if (overlapsSorted(labelStart, labelEnd, urls)) continue;
    if (
      options.bare &&
      isSkippedBareLabel(text, labelStart, labelEnd, label[0], options.subjectMode)
    )
      continue;

    // 1. Immediately after the code label (0-2 words, delimiter, or up to two newlines).
    const afterFull = text.slice(labelEnd, labelEnd + 120);
    const stopIdx = afterFull.search(/[.!?।](?:\s|$)|;|\n\n\n/u);
    const afterSentence = stopIdx >= 0 ? afterFull.slice(0, stopIdx) : afterFull;
    const near = CODE_AFTER_NEAR.exec(afterSentence);
    let matchedAfter = false;
    if (near !== null) {
      const token = near[1]!;
      const tokenOffset = near[0].lastIndexOf(token);
      const codeStart = labelEnd + tokenOffset;
      const codeEnd = codeStart + token.length;
      const explicitDelim = new RegExp(`[:=\\n]|\\b${LINKING_VERB}\\b`, "i").test(
        near[0].slice(0, tokenOffset),
      );
      if (
        !overlapsSorted(codeStart, codeEnd, urls) &&
        isValidCodeMatch(
          text,
          codeStart,
          codeEnd,
          token,
          options.allowAlnum && explicitDelim,
          false,
        )
      ) {
        spans.push({ start: codeStart, end: codeEnd, kind: "code" });
        matchedAfter = true;
      }
    }

    // 2. Later in the same sentence after a linking verb / colon / equals for auth labels.
    if (!matchedAfter && options.allowLongSentence) {
      for (const found of afterSentence.matchAll(CODE_AFTER_SENTENCE)) {
        const token = found[1]!;
        const tokenOffset = found[0].lastIndexOf(token);
        const codeStart = labelEnd + found.index + tokenOffset;
        const codeEnd = codeStart + token.length;
        if (
          !overlapsSorted(codeStart, codeEnd, urls) &&
          isValidCodeMatch(text, codeStart, codeEnd, token, options.allowAlnum, true)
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
      beforeRaw.lastIndexOf("।"),
    );
    const beforeClause = clauseBreak >= 0 ? beforeRaw.slice(clauseBreak + 1) : beforeRaw;
    const beforeStart = labelStart - beforeClause.length;
    const before = CODE_BEFORE_MATCH.exec(beforeClause);
    if (before !== null) {
      const token = before[1]!;
      const codeStart = beforeStart + before.index;
      const codeEnd = codeStart + token.length;
      if (
        !overlapsSorted(codeStart, codeEnd, urls) &&
        isValidCodeMatch(text, codeStart, codeEnd, token, false, true)
      )
        spans.push({ start: codeStart, end: codeEnd, kind: "code" });
    }
  }
};

const RECOVERY_LIST_ITEM = new RegExp(
  `^[ \\t]*(?:[-*•][ \\t]+)?(${NUMERIC_CODE_SOURCE}|${ALNUM_CODE_SOURCE})`,
  "u",
);

const scanRecoveryLists = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  spans: Array<RedactSpan>,
) => {
  for (const label of text.matchAll(RECOVERY_LIST_LABEL)) {
    const start = label.index + label[0].length;
    let cursor = start;
    const limit = Math.min(text.length, start + 500);
    const intro = text.slice(cursor, Math.min(limit, cursor + 80));
    const introMatch = /^(?:[^.\n]{0,60}?[:=][ \t]*\n?|\s*\n)/.exec(intro);
    if (introMatch === null) continue;
    cursor += introMatch[0].length;
    let count = 0;
    while (cursor < limit && count < 20) {
      const slice = text.slice(cursor, Math.min(limit, cursor + 40));
      const item = RECOVERY_LIST_ITEM.exec(slice);
      if (item === null) break;
      const token = item[1]!;
      const tokenOffset = item[0].lastIndexOf(token);
      const codeStart = cursor + tokenOffset;
      const codeEnd = codeStart + token.length;
      if (
        !overlapsSorted(codeStart, codeEnd, urls) &&
        isValidCodeMatch(text, codeStart, codeEnd, token, true, false)
      ) {
        spans.push({ start: codeStart, end: codeEnd, kind: "code" });
        count += 1;
      }
      cursor = codeEnd;
      const sep = /^[ \t]*(?:[,;][ \t]*|\n[ \t]*)/.exec(text.slice(cursor, cursor + 16));
      if (sep === null) break;
      cursor += sep[0].length;
    }
  }
};

const scanEnterToSignIn = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  spans: Array<RedactSpan>,
) => {
  for (const match of text.matchAll(ENTER_TO_SIGN_IN)) {
    const token = match[1]!;
    const offset = match[0].indexOf(token);
    const codeStart = match.index + offset;
    const codeEnd = codeStart + token.length;
    if (
      !overlapsSorted(codeStart, codeEnd, urls) &&
      isValidCodeMatch(text, codeStart, codeEnd, token, true, false)
    )
      spans.push({ start: codeStart, end: codeEnd, kind: "code" });
  }
};

const findCodeSpans = (
  text: string,
  urls: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  mode: "auth" | "inline" | "subject",
): Array<RedactSpan> => {
  const spans: Array<RedactSpan> = [];
  scanEnterToSignIn(text, urls, spans);
  if (mode === "auth") {
    scanLabelMatches(
      text,
      urls,
      AUTH_CODE_LABEL,
      { bare: false, allowLongSentence: true, allowAlnum: true, subjectMode: false },
      spans,
    );
    return spans;
  }
  scanLabelMatches(
    text,
    urls,
    INLINE_AUTH_CODE_LABEL,
    { bare: false, allowLongSentence: true, allowAlnum: true, subjectMode: mode === "subject" },
    spans,
  );
  scanRecoveryLists(text, urls, spans);
  // Bare "code" / "PIN" only redacts in subjects or when the mail carries sign-in context.
  if (mode === "subject" || SIGN_IN_CONTEXT.test(text)) {
    scanLabelMatches(
      text,
      urls,
      BARE_CODE_LABEL,
      { bare: true, allowLongSentence: false, allowAlnum: false, subjectMode: mode === "subject" },
      spans,
    );
  }
  return spans;
};

const mergeSpans = (links: ReadonlyArray<RedactSpan>, codes: ReadonlyArray<RedactSpan>) => {
  const sortedLinks = [...links].toSorted((a, b) => a.start - b.start || b.end - a.end);
  const cleanLinks: Array<RedactSpan> = [];
  for (const link of sortedLinks) {
    const prev = cleanLinks.at(-1);
    if (prev !== undefined && link.start < prev.end) continue;
    cleanLinks.push(link);
  }
  const ordered = [
    ...cleanLinks,
    ...codes.filter((code) => !overlapsSorted(code.start, code.end, cleanLinks)),
  ].toSorted((a, b) => a.start - b.start || b.end - a.end);
  const kept: Array<RedactSpan> = [];
  for (const span of ordered) {
    const prev = kept.at(-1);
    if (prev !== undefined && span.start < prev.end) continue;
    kept.push(span);
  }
  return kept;
};

const applyRedactions = (
  original: string,
  norm: NormalizedText,
  spans: ReadonlyArray<RedactSpan>,
) => {
  if (spans.length === 0) return { text: original, codes: 0, links: 0 };
  const mapped: Array<RedactSpan> = [];
  for (const span of spans) {
    const start = norm.startMap === null ? span.start : norm.startMap[span.start]!;
    const end = norm.endMap === null ? span.end : norm.endMap[span.end - 1]!;
    const prev = mapped.at(-1);
    if (prev !== undefined && start < prev.end) continue;
    mapped.push({ start, end, kind: span.kind });
  }
  let out = "";
  let cursor = 0;
  let codes = 0;
  let links = 0;
  for (const span of mapped) {
    out += original.slice(cursor, span.start);
    if (span.kind === "link") {
      out += LINK_HIDDEN;
      links += 1;
    } else {
      out += CODE_HIDDEN;
      codes += 1;
    }
    cursor = span.end;
  }
  out += original.slice(cursor);
  return { text: out, codes, links };
};

/**
 * Redacts code-like tokens adjacent to auth labels (or bare code/PIN in sign-in context) and
 * sign-in or password-reset links across the full text, returning the sanitized text and counts.
 */
export const redactMailSecrets = (text: string, options?: { readonly subjectMode?: boolean }) => {
  if (text === "") return { text, codes: 0, links: 0 };
  const norm = normalizeWithMap(text);
  const urls = findUrls(norm.text);
  const linkSpans = findLinkSpans(norm.text, urls, "any");
  const codeSpans = findCodeSpans(norm.text, urls, options?.subjectMode ? "subject" : "inline");
  const spans = mergeSpans(linkSpans, codeSpans);
  return applyRedactions(text, norm, spans);
};

const isSignInNormalizedSubject = (normSubject: string) => {
  if (SIGN_IN_SUBJECT.test(normSubject)) return true;
  const urls = findUrls(normSubject);
  return (
    findCodeSpans(normSubject, urls, "subject").length > 0 ||
    findLinkSpans(normSubject, urls, "any").length > 0
  );
};

const hasFailClosedAuthSentence = (normHead: string) => {
  for (const sentence of normHead.split(SENTENCE_SPLIT)) {
    const trimmed = sentence.trim();
    if (trimmed === "") continue;
    if (FAIL_CLOSED_AUTH.test(trimmed) && !WARNING_OR_INFO_SENTENCE.test(trimmed)) return true;
  }
  return false;
};

const isSignInNormalizedBody = (normHead: string) => {
  if (normHead === "") return false;
  const urls = findUrls(normHead);
  if (
    findCodeSpans(normHead, urls, "auth").length > 0 ||
    findLinkSpans(normHead, urls, "auth").length > 0
  )
    return true;
  // Fail closed: any auth word in a non-warning sentence withholds the body even if its code or
  // link uses an unfamiliar layout.
  return hasFailClosedAuthSentence(normHead);
};

/**
 * Sign-in codes and reset links: an agent that reads them could be talked into using them.
 * Hides the whole body when the subject names sign-in/reset mail, or when the first 2,000
 * characters of the body contain a code/reset link or an auth phrase in a non-warning sentence.
 */
export const looksLikeSignInMail = (subject: string, body: string) => {
  if (isSignInNormalizedSubject(normalizeForMatch(subject))) return true;
  if (body === "") return false;
  return isSignInNormalizedBody(normalizeForMatch(body.slice(0, BODY_INSPECT_CHARS)));
};

const hiddenNotice = (input: {
  readonly withheld: boolean;
  readonly codes: number;
  readonly links: number;
  readonly subjectHidden: boolean;
}) => {
  if (input.withheld) {
    return input.subjectHidden
      ? "Hid the body and sign-in details in the subject because codes and password-reset links aren't shown to agents; the person can open the mail in their own mail app."
      : "Hid the body because this looks like a sign-in or password-reset message; codes and reset links aren't shown to agents, and the person can open the mail in their own mail app.";
  }
  const parts: Array<string> = [];
  if (input.codes > 0)
    parts.push(
      input.codes === 1
        ? `a code that may be a sign-in code (${CODE_HIDDEN})`
        : `${input.codes} codes that may be sign-in codes (${CODE_HIDDEN})`,
    );
  if (input.links > 0)
    parts.push(
      input.links === 1
        ? `a link that may be a sign-in or reset link (${LINK_HIDDEN})`
        : `${input.links} links that may be sign-in or reset links (${LINK_HIDDEN})`,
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
  const normSubject = normalizeWithMap(subject);
  const subjectUrls = findUrls(normSubject.text);
  const subjectLinkSpans = findLinkSpans(normSubject.text, subjectUrls, "any");
  const subjectCodeSpans = findCodeSpans(normSubject.text, subjectUrls, "subject");
  const subjectSpans = mergeSpans(subjectLinkSpans, subjectCodeSpans);
  const safeSubject = applyRedactions(subject, normSubject, subjectSpans);
  const subjectHidden = safeSubject.codes > 0 || safeSubject.links > 0;
  const subjectSignIn =
    SIGN_IN_SUBJECT.test(normSubject.text) ||
    subjectSpans.length > 0 ||
    (options?.alternateSubject !== undefined &&
      isSignInNormalizedSubject(normalizeForMatch(options.alternateSubject)));

  if (subjectSignIn) {
    return {
      subject: safeSubject.text,
      text: WITHHELD,
      withheld: true as const,
      bodyCodes: 0,
      bodyLinks: 0,
      hidden: hiddenNotice({
        withheld: true,
        codes: safeSubject.codes,
        links: safeSubject.links,
        subjectHidden,
      }),
    };
  }

  const normBody = body === "" ? null : normalizeWithMap(body);
  const bodyHead = normBody === null ? "" : normBody.text.slice(0, BODY_INSPECT_CHARS);
  if (isSignInNormalizedBody(bodyHead)) {
    return {
      subject: safeSubject.text,
      text: WITHHELD,
      withheld: true as const,
      bodyCodes: 0,
      bodyLinks: 0,
      hidden: hiddenNotice({
        withheld: true,
        codes: safeSubject.codes,
        links: safeSubject.links,
        subjectHidden,
      }),
    };
  }

  const safeBody =
    normBody === null
      ? { text: body, codes: 0, links: 0 }
      : (() => {
          const urls = findUrls(normBody.text);
          const linkSpans = findLinkSpans(normBody.text, urls, "any");
          const codeSpans = findCodeSpans(normBody.text, urls, "inline");
          return applyRedactions(body, normBody, mergeSpans(linkSpans, codeSpans));
        })();
  const codes = safeSubject.codes + safeBody.codes;
  const links = safeSubject.links + safeBody.links;
  const hidden = hiddenNotice({ withheld: false, codes, links, subjectHidden });
  return {
    subject: safeSubject.text,
    text: safeBody.text,
    withheld: false as const,
    bodyCodes: safeBody.codes,
    bodyLinks: safeBody.links,
    ...(hidden === undefined ? {} : { hidden }),
  };
};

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
