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

/** Signal A: sign-in / authentication context by stem, outside warning or info sentences. */
const SIGN_IN_CONTEXT_STEM =
  /(?<![\p{L}\p{M}\p{N}_])(?:sign(?:ing|ed)?[- ]?in|signin|log(?:ging|ged)?[- ]?in|login|verif(?:y(?:ing)?|ied|ication)|authenticat(?:e[ds]?|ing|ion|or)|one[- ]?time|otp|passcodes?|passwords?|passwordless|2fa|mfa|two[- ]factor|multi[- ]factor|magic[- ]?links?|recovery\s+codes?|backup\s+codes?|security\s+codes?|reset\s+(?:your\s+)?password|password\s+reset|connexion|connecter|v[eé]rif(?:ier|ication)|authentifi(?:er|cation)|mot\s+de\s+passe|r[eé]initialis(?:er|ation)|lien\s+magique|usage\s+unique|iniciar\s+sesi[oó]n|inicio\s+de\s+sesi[oó]n|verificaci[oó]n|verificar|autenticaci[oó]n|contrase[nñ]a|restablecer|enlace\s+m[aá]gico|un\s+solo\s+uso|anmeld(?:en|ung|ecode|elink)|einloggen|verifizier(?:en|ung)|best[aä]tigungscode|sicherheitscode|verifizierungscode|zugangscode|authentifizier(?:en|ung)|passwort|einmal(?:code|passwort)|zur[uü]cksetzen|ओटीपी|सत्यापन|पासवर्ड|लॉगिन|साइन\s*इन)(?![\p{L}\p{M}\p{N}_])/iu;

const SIGN_IN_CONTEXT_STEM_ALL = new RegExp(SIGN_IN_CONTEXT_STEM.source, "giu");

/** Rule 2 bare code labels (plus direct non-English equivalents). */
const BARE_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:codes?|pins?|passcodes?|c[oó]digos?|best[aä]tigungscodes?|sicherheitscodes?|verifizierungscodes?|anmeldecodes?|zugangscodes?|einmalcodes?|otp|ओटीपी)(?![\p{L}\p{M}\p{N}_])/giu;

const RECOVERY_LIST_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:recovery|backup)\s+codes?(?![\p{L}\p{M}\p{N}_])/giu;

const TEMP_PASSWORD_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:temporary|temp|one[- ]time)\s+password(?![\p{L}\p{M}\p{N}_])/giu;

/** Non-auth qualifiers directly before "code" that switch Rule 2 off for that label. */
const NON_AUTH_CODE_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:pin|tracking|booking|door|delivery|gate|entry|building|locker|wifi|wi-fi|meeting|conference|room|gift|redeem|offer|deal|campaign|partner|affiliate|invite|school|course|class|flight|seat|zip|postal|post|area|country|sort|branch|routing|tax|promo|coupon|discount|referral|voucher|error|status|exit|http|response|reason|project|client|customer|vendor|product|item|sku|part|order|merchant|currency|color|colour|account|cost|bank|state|city|region|airport|station|dress|source|bar|qr|morse|cheat|binary|machine|byte|clean|dead|legacy|open|review|base|club|dial[- ]?in|dialing|dialling|calling|reference|ref|hsn|sac|ifsc|swift|gstin|pan|tan|utr|tds|bic|iban|micr|bsb|aba|isin|cusip|sedol|lei|ean|upc|isbn|issn|asin|mcc|gl)[\s-]+$/iu;

const NON_AUTH_PIN_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:safety|bowling|hair|lapel|map|push|rolling|hat|tie|brooch|cotter|dowel|bobby|clothes|linch|lynch|king|split|clevis|roll|spring|firing|wrist|piston|postal|post|address|area|delivery|shipping|billing|city|state)[\s-]+$/iu;

const POSSESSIVE_PIN_BEFORE = /(?<![\p{L}\p{M}\p{N}_])(?:your|my|the|votre|ihr|tu|su)\s+$/iu;

const PROMO_AFTER_CODE = /^[ \t]+(?:for\s+\d+%\s+off|off\b|to\s+save\b|at\s+checkout\b)/iu;

const URL_PATTERN =
  /(?:https?:\/\/|[a-z][a-z0-9+.-]{1,19}:\/\/|(?<![\p{L}\p{M}\p{N}_./@:-])(?:[a-z0-9-]+\.)+[a-z]{2,10}(?=\/[^\s<>()"']|\?[^\s<>()"']|#[^\s<>()"']))[^\s<>()"']+/giu;
const TRAILING_URL_PUNCT = /[.,;:!?]+$/;

const EXPLICIT_SIGN_IN_PATH =
  /(?:^|\/)(?:reset[-_]?password|password[-_]?reset|forgot[-_]?password|recover[-_]?password|magic[-_]?(?:link|login|sign[-_]?in)|one[-_]?time[-_]?(?:login|sign[-_]?in|link)|passwordless|email[-_]?login|login[-_]?link|signin[-_]?link)(?:\/|$)/i;

const AUTH_PATH_SEGMENT =
  /(?:^|\/)(?:sign[-_]?in|log[-_]?in|auth(?:enticate)?|magic|verify(?:[-_]?(?:email|account|identity|login))?|confirm(?:[-_]?(?:email|account|login))?|reset|recover(?:y)?|activate|activation|otp|2fa|mfa|sso|oauth|challenge|callback)(?:\/|$)/i;

const TOKEN_PARAM_NAME =
  /^(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|oobcode|auth|magic|verify|reset|passcode|session|t|k|c|u|p)$|\[(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|auth|magic|verify|reset|passcode|session)\]/i;

const STATIC_INFO_PATH =
  /^\/(?:help|faq|faqs|support|settings|security|docs|privacy|terms|about|contact|status|blog)(?:\/[a-z0-9-]+)?\/?$/i;

const CODE_TOKEN_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?:[A-Z]-\d{4,10}|(?:\d[- ]){3,7}\d|\d{2}(?:[- ]\d{2}){1,3}|\d{3}[- ]\d{3}|\d{4}[- ]\d{4}|\d{4,10}|(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])(?:[A-Za-z0-9]{6,12}|[A-Za-z0-9]{3,5}-[A-Za-z0-9]{3,5}))(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}]|%)`;

const CODE_TOKEN_PATTERN = new RegExp(CODE_TOKEN_SOURCE, "gu");

const GROUPED_LETTERS_PATTERN =
  /(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])([A-Z]{3,5}-[A-Z]{3,5})(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}])/gu;

const UPPER_CODE_AFTER_LABEL =
  /^[ \t]*(?:[:=][ \t]*\n?[ \t]*|(?:is|are|est|ist|es|son|lautet)[ \t]+)[*\x60"'([]{0,2}([A-Z]{5,10})(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}])/u;

const UNIT_AFTER_CODE =
  /^[ \t]+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?|ms|kb|mb|gb|px|em|rem|characters?|chars?|digits?|am|pm|a\.m\.|p\.m\.)(?![\p{L}\p{M}\p{N}_])/iu;

const CURRENCY_BEFORE =
  /(?:\p{Sc}[ \t]*|(?<![\p{L}\p{M}\p{N}_])(?:rs\.?|inr|usd|eur|gbp|aud|cad|chf|cny|hkd|jpy|mxn|myr|nzd|sar|sgd|thb|aed|zar|brl|sek|nok|dkk|pln|czk|huf|ils|krw|twd|idr|php|vnd|pkr|bdt|lkr|npr|rupees?|dollars?|euros?|pounds?|yen|francs?|dirhams?)[ \t]*)$/iu;

const CURRENCY_AFTER =
  /^[ \t]*(?:rupees?|dollars?|euros?|pounds?|yen|cents?|paise|paisa|bucks|only\b|\/-)/iu;

const DURATION_TOKEN = /^\d+(?:s|sec|secs|min|mins|hr|hrs|days?)$/i;

const UPPER_NON_CODE_WORD =
  /^(?:NONE|NEEDED|REQUIRED|BELOW|ABOVE|EXPIRED|VALID|INVALID|PLEASE|CLICK|ENTER|NEVER|SHARE|ANYONE|EMAIL|LOGIN|SIGNIN|RESET|HTTPS|CHECK|READY|ACTIVE|PENDING|UPDATE|SUPPORT|CONTACT|DETAILS|MESSAGE|BUTTON|SECURE|SAFETY|FRAUD|ALERT|NOTICE|THANK|THANKS|HELLO|ERROR|STATUS|EMPTY|FALSE|DEBIT|CREDIT|TOTAL|AMOUNT)$/;

const DOC_PREFIX_ID = /^[A-Za-z]{2,}-\d+$/;

const KNOWN_DOC_PREFIX = /^(?:inv|po|ord|ref|txn|pin|id|doc|case|tkt|gst|utr|pan|tan|hsn|sac)-/i;

const MASKED_ACCOUNT_TOKEN = /^x{2,}\d{3,6}$/i;

const DATE_PREFIX_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:on|dated|date|due|from|until|till|before|after|by|since|expires?|valid\s+(?:until|till|through))\s*[:-]?\s*$/iu;

const YEAR_CONTEXT_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|in|of|since|from|fy|cy|copyright|©|conduct)\s+$/iu;

const NON_CODE_PREFIX =
  /(?<![\p{L}\p{M}\p{N}_])(?:ending|ends|ending\s+in|account|a\/c|acct|card|ref(?:\.?\s*no\.?)?|reference|utr|order|invoice|inv|po|ticket|case|call|dial|phone|tel|mob(?:ile)?|toll[- ]?free|helpline|sms|ext|extension|balance|bal|amount|amt|total|paid|debited|credited|port|line|page|year|since|conduct|meeting\s+id|webinar\s+id|gstin|pan|tan|ifsc|hsn|sac|swift|tds)\s*(?:no\.?|num\.?|number|#|:|-)?\s*$/iu;

const WARNING_OR_INFO_SENTENCE =
  /(?:(?:never|don['’]?t|do\s+not|not\s+to|should\s+not|must\s+not|please\s+avoid|avoid)\b[^.!?\n]{0,80}\b(?:shar(?:e[ds]?|ing)|disclos(?:e[ds]?|ing)|tell(?:ing)?|giv(?:e|ing)|forward(?:ing)?|reveal(?:ing)?|send(?:ing)?|provid(?:e|ing)|divulg(?:e|ing)|pass(?:ing)?\s+on|ask(?:s|ed|ing)?(?:\s+you)?\s+for|request(?:s|ed|ing)?)\b|(?:bank|we|our\s+(?:staff|team|employees|representatives)|support|customer\s+care)\b[^.!?\n]{0,50}\b(?:will\s+)?(?:never|not|do\s+not|don['’]?t)\b[^.!?\n]{0,40}\b(?:ask|call|email|request|seek)\b|\bshar(?:e[ds]?|ing)\b[^.!?\n]{0,40}\bwith\s+anyone\b|\bkeep\s+(?:your\s+)?(?:otp|pin|password|code|details|credentials)\s+(?:confidential|secret|safe|private)\b|\bfor\s+your\s+(?:own\s+)?(?:security|safety|protection)\b[^.!?\n]{0,80}\b(?:never|do\s+not|don['’]?t|avoid|keep)\b|\b(?:beware|watch\s+out|protect\s+yourself|stay\s+safe)\b[^.!?\n]{0,60}\b(?:fraud|scam|phishing|sharing)\b|\b(?:help|faq|faqs|documentation|docs|guide|learn\s+more|read\s+more|support\s+article)\b|\b(?:in\s+(?:your\s+)?(?:account\s+)?settings|security\s+settings|account\s+settings|preferences)\b|\b(?:enable|turn\s+on|set\s+up|configure|manage|recommend(?:s|ed)?\s+(?:enabling|using|turning\s+on))\b[^.!?\n]{0,50}\b(?:2fa|two[- ]factor|otp|authentication|security)\b|साझा\s*न|शेयर\s*न|किसी\s+(?:को|से)\s+(?:भी\s+)?(?:साझा|शेयर|बताएं|बतायें|दें|भेजें)\s*न|किसी\s+(?:को|से)\s+(?:भी\s+)?न\s*(?:बताएं|बतायें|दें|भेजें)|niemals\s+(?:weitergeben|teilen)|ne\s+partagez\s+jamais|nunca\s+compartas?)/iu;

const SENTENCE_BREAK = /(?:\r?\n)+|[.!?।](?=\s|$)/gu;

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

type UrlMatch = {
  readonly start: number;
  readonly end: number;
  readonly url: string;
  readonly isSignIn: boolean;
  readonly hasToken: boolean;
};

type CodeToken = {
  readonly start: number;
  readonly end: number;
  readonly token: string;
};

type SentenceChunk = {
  readonly start: number;
  readonly end: number;
  readonly lineEnd: number;
  readonly nextLineEnd: number;
  readonly text: string;
  readonly isWarning: boolean;
  readonly hasWarningCode: boolean;
  readonly hasContextA: boolean;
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

/** Lower bound in sorted spans: first index with `item.end > pos`. */
const lowerBoundEnd = (sorted: ReadonlyArray<{ readonly end: number }>, pos: number) => {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]!.end <= pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

const parseUrl = (raw: string) => {
  const normalized = /^[a-z][a-z0-9+.-]{1,19}:\/\//i.test(raw) ? raw : `https://${raw}`;
  return URL.parse(normalized);
};

const effectivePath = (parsed: URL) =>
  parsed.protocol === "http:" || parsed.protocol === "https:"
    ? parsed.pathname
    : `/${parsed.hostname}${parsed.pathname}`;

const isTokenValue = (value: string) =>
  /^\d{4,}$/.test(value) ||
  (value.length >= 6 &&
    /[A-Za-z]/.test(value) &&
    /\d/.test(value) &&
    /^[A-Za-z0-9._~%+-]+$/.test(value)) ||
  (value.length >= 20 && /^[A-Za-z0-9._~%+-]+$/.test(value));

const hasTokenInParams = (params: URLSearchParams) => {
  for (const [name, value] of params.entries()) {
    if (TOKEN_PARAM_NAME.test(name) && value.length >= 4) return true;
    if (isTokenValue(value)) return true;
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

const hasTokenPathSegment = (pathname: string) =>
  pathname
    .split("/")
    .filter((segment) => segment !== "")
    .some(
      (segment) =>
        /^\d{4,}$/.test(segment) ||
        (segment.length >= 6 &&
          /[A-Za-z]/.test(segment) &&
          /\d/.test(segment) &&
          /^[A-Za-z0-9._~-]+$/.test(segment)) ||
        (segment.length >= 20 && /^[A-Za-z0-9._~-]+$/.test(segment)),
    );

const isSignInUrl = (parsed: URL) => {
  const lowerPath = effectivePath(parsed).toLowerCase();
  if (EXPLICIT_SIGN_IN_PATH.test(lowerPath)) return true;
  return (
    AUTH_PATH_SEGMENT.test(lowerPath) &&
    (hasTokenQuery(parsed) || hasTokenPathSegment(effectivePath(parsed)))
  );
};

const isTokenShapedUrl = (parsed: URL) => {
  if (isSignInUrl(parsed)) return true;
  if (hasTokenQuery(parsed)) return true;
  if (
    STATIC_INFO_PATH.test(parsed.pathname) &&
    parsed.search.length <= 1 &&
    parsed.hash.length <= 1
  )
    return false;
  return hasTokenPathSegment(effectivePath(parsed));
};

const findUrls = (text: string): Array<UrlMatch> => {
  const urls: Array<UrlMatch> = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    const raw = trimRawUrl(match[0]);
    if (raw.length === 0) continue;
    const parsed = parseUrl(raw);
    if (parsed === null) continue;
    urls.push({
      start,
      end: start + raw.length,
      url: raw,
      isSignIn: isSignInUrl(parsed),
      hasToken: isTokenShapedUrl(parsed),
    });
  }
  return urls;
};

const isOwnLine = (text: string, start: number, end: number) => {
  let left = start;
  while (left > 0 && (text[left - 1] === " " || text[left - 1] === "\t")) left -= 1;
  if (left > 0 && text[left - 1] !== "\n") return false;
  let right = end;
  while (right < text.length && (text[right] === " " || text[right] === "\t")) right += 1;
  return right === text.length || text[right] === "\n";
};

const isDateLikeToken = (token: string, before: string) => {
  if (/^(?:19|20)\d{2}-\d{2}-\d{2}$/.test(token)) return true;
  if (/^\d{2}-\d{2}-(?:19|20)\d{2}$/.test(token)) return true;
  if (/^\d{2}-\d{2}-\d{2}$/.test(token)) {
    const [a, b] = token.split("-").map(Number);
    const validCalendar =
      a !== undefined &&
      b !== undefined &&
      ((a >= 1 && a <= 31 && b >= 1 && b <= 12) || (a >= 1 && a <= 12 && b >= 1 && b <= 31));
    if (validCalendar && DATE_PREFIX_BEFORE.test(before)) return true;
  }
  if (/^(?:19|20)\d{2}$/.test(token) && YEAR_CONTEXT_BEFORE.test(before)) return true;
  return false;
};

const isSecretCodeCandidate = (text: string, start: number, end: number, token: string) => {
  if (DURATION_TOKEN.test(token) || MASKED_ACCOUNT_TOKEN.test(token)) return false;
  const ownLine = isOwnLine(text, start, end);
  const before = text.slice(Math.max(0, start - 40), start);
  const after = text.slice(end, end + 28);
  if (DOC_PREFIX_ID.test(token)) {
    // Allow standalone grouped codes like `ABCD-1234` on their own line or after `:` (not `INV-482913`).
    const afterColon = /[:=][ \t]*$/.test(before) && !KNOWN_DOC_PREFIX.test(token);
    if (!ownLine && !afterColon) return false;
    if (KNOWN_DOC_PREFIX.test(token)) return false;
  }
  if (isDateLikeToken(token, before)) return false;
  if (CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(after)) return false;
  if (NON_CODE_PREFIX.test(before)) return false;
  if (UNIT_AFTER_CODE.test(after) || PROMO_AFTER_CODE.test(after)) return false;
  // Reject phone numbers and multi-group numeric IDs such as `+91 98765 43210` or `842 9137 4821`.
  if (/(?:\+\d{1,3}[ \t-]*|\b\d{1,4}[ \t-])$/.test(before)) return false;
  if (/^[ \t-]\d{3,4}(?![\p{N}])/u.test(after)) return false;
  return true;
};

/** Signal B code scanner: O(n log U) over normalized text. */
const findSecretCodeTokens = (text: string, urls: ReadonlyArray<UrlMatch>): Array<CodeToken> => {
  const tokens: Array<CodeToken> = [];
  for (const match of text.matchAll(CODE_TOKEN_PATTERN)) {
    const start = match.index;
    const token = match[0];
    const end = start + token.length;
    if (overlapsSorted(start, end, urls)) continue;
    if (!isSecretCodeCandidate(text, start, end, token)) continue;
    tokens.push({ start, end, token });
  }
  for (const match of text.matchAll(GROUPED_LETTERS_PATTERN)) {
    const start = match.index;
    const token = match[1]!;
    const end = start + token.length;
    if (overlapsSorted(start, end, urls)) continue;
    const before = text.slice(Math.max(0, start - 16), start);
    if (!isOwnLine(text, start, end) && !/[:=][ \t]*$/.test(before)) continue;
    if (overlapsSorted(start, end, tokens)) continue;
    tokens.push({ start, end, token });
  }
  if (tokens.length > 1) tokens.sort((a, b) => a.start - b.start);
  return tokens;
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
  if ((lower === "code" || lower === "codes") && /^\s+(?:of\s+conduct|review|base)\b/i.test(after))
    return true;
  if ((lower === "pin" || lower === "pins") && NON_AUTH_PIN_BEFORE.test(before)) return true;
  // Don't treat hyphenated identifiers such as PIN-2041 or CODE-1234 as a code label.
  if ((lower === "pin" || lower === "code") && /^-\d/.test(after)) return true;
  // Bare "PIN" without possessive or colon/verb context is usually a postal code ("PIN 560001").
  if (lower === "pin" || lower === "pins") {
    const hasPossessive = POSSESSIVE_PIN_BEFORE.test(before);
    const hasColon = /^[ \t]*[:=]/.test(after);
    const hasBeforeLink = /\b(?:is|are|est|ist|es)\s+(?:the\s+|your\s+)?$/i.test(before);
    if (!hasPossessive && !hasBeforeLink && (!subjectMode || !hasColon)) return true;
  }
  return false;
};

const hasAdjacentCodeInWarning = (
  fullText: string,
  sentenceStart: number,
  sentenceEnd: number,
  codeTokens: ReadonlyArray<CodeToken>,
  urls: ReadonlyArray<UrlMatch>,
) => {
  const firstIdx = lowerBoundEnd(codeTokens, sentenceStart);
  if (firstIdx >= codeTokens.length || codeTokens[firstIdx]!.start >= sentenceEnd) return false;
  const slice = fullText.slice(sentenceStart, sentenceEnd);
  const anchors: Array<{ readonly start: number; readonly end: number }> = [];
  for (const m of slice.matchAll(SIGN_IN_CONTEXT_STEM_ALL)) {
    const s = sentenceStart + m.index;
    const e = s + m[0].length;
    if (!overlapsSorted(s, e, urls)) anchors.push({ start: s, end: e });
  }
  for (const m of slice.matchAll(BARE_CODE_LABEL)) {
    const s = sentenceStart + m.index;
    const e = s + m[0].length;
    if (!overlapsSorted(s, e, urls) && !isSkippedBareLabel(fullText, s, e, m[0], false))
      anchors.push({ start: s, end: e });
  }
  if (anchors.length === 0) return false;
  for (let i = firstIdx; i < codeTokens.length; i += 1) {
    const tok = codeTokens[i]!;
    if (tok.start >= sentenceEnd) break;
    for (const anchor of anchors) {
      const gap = Math.max(tok.start - anchor.end, anchor.start - tok.end);
      if (gap <= 28) return true;
    }
  }
  return false;
};

const LINE_LOOKAHEAD_CHARS = 200;

const lineBoundsAfter = (text: string, pos: number) => {
  const nl1 = text.indexOf("\n", pos);
  if (nl1 === -1) {
    const capped = Math.min(text.length, pos + LINE_LOOKAHEAD_CHARS);
    return { lineEnd: capped, nextLineEnd: capped };
  }
  const lineEnd = Math.min(nl1, pos + LINE_LOOKAHEAD_CHARS);
  if (nl1 - pos > LINE_LOOKAHEAD_CHARS) return { lineEnd, nextLineEnd: lineEnd };
  let cursor = nl1 + 1;
  // Allow one blank line between a label line and a standalone code line (e.g. `Code\n\n482913`).
  if (cursor < text.length && text[cursor] === "\n") cursor += 1;
  const nl2 = text.indexOf("\n", cursor);
  const rawNext = nl2 === -1 ? text.length : nl2;
  return { lineEnd: nl1, nextLineEnd: Math.min(rawNext, cursor + LINE_LOOKAHEAD_CHARS) };
};

const splitSentences = (
  text: string,
  codeTokens: ReadonlyArray<CodeToken>,
  urls: ReadonlyArray<UrlMatch>,
): Array<SentenceChunk> => {
  const chunks: Array<SentenceChunk> = [];
  let cursor = 0;
  const push = (rawStart: number, rawEnd: number) => {
    const segment = text.slice(rawStart, rawEnd);
    const trimmed = segment.trim();
    if (trimmed === "") return;
    const leading = segment.length - segment.trimStart().length;
    const start = rawStart + leading;
    const end = start + trimmed.length;
    const { lineEnd, nextLineEnd } = lineBoundsAfter(text, end);
    const isWarnMatch = WARNING_OR_INFO_SENTENCE.test(trimmed);
    const hasWarningCode =
      isWarnMatch && hasAdjacentCodeInWarning(text, start, end, codeTokens, urls);
    const isWarning = isWarnMatch && !hasWarningCode;
    const hasContextA = !isWarning && SIGN_IN_CONTEXT_STEM.test(trimmed);
    chunks.push({
      start,
      end,
      lineEnd,
      nextLineEnd,
      text: trimmed,
      isWarning,
      hasWarningCode,
      hasContextA,
    });
  };
  for (const match of text.matchAll(SENTENCE_BREAK)) {
    const end = match.index + match[0].length;
    push(cursor, end);
    cursor = end;
  }
  if (cursor < text.length) push(cursor, text.length);
  return chunks;
};

const RECOVERY_LIST_ITEM = new RegExp(
  `^[ \\t]*(?:[-*•][ \\t]+)?(${CODE_TOKEN_SOURCE}|[A-Z]{3,5}-[A-Z]{3,5})`,
  "u",
);

const scanRecoveryLists = (
  text: string,
  urls: ReadonlyArray<UrlMatch>,
  spans: Array<RedactSpan>,
) => {
  for (const label of text.matchAll(RECOVERY_LIST_LABEL)) {
    let cursor = label.index + label[0].length;
    const limit = Math.min(text.length, cursor + 500);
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
      const codeStart = cursor + item[0].lastIndexOf(token);
      const codeEnd = codeStart + token.length;
      if (
        !overlapsSorted(codeStart, codeEnd, urls) &&
        isSecretCodeCandidate(text, codeStart, codeEnd, token)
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

const scanTempPasswords = (
  text: string,
  urls: ReadonlyArray<UrlMatch>,
  spans: Array<RedactSpan>,
) => {
  for (const label of text.matchAll(TEMP_PASSWORD_LABEL)) {
    const start = label.index + label[0].length;
    const after = text.slice(start, start + 60);
    const match = /^[ \t]*(?:[:=][ \t]*|(?:is|are)[ \t]+)[*\x60"'([]{0,2}([^\s"'<>()]{6,24})/i.exec(
      after,
    );
    if (match === null) continue;
    const raw = match[1]!.replace(/[.,;:!?]+$/, "");
    if (!/[A-Za-z]/.test(raw) || !/\d/.test(raw)) continue;
    const codeStart = start + match[0].indexOf(raw);
    const codeEnd = codeStart + raw.length;
    if (!overlapsSorted(codeStart, codeEnd, urls))
      spans.push({ start: codeStart, end: codeEnd, kind: "code" });
  }
};

const scanUpperCodeAfterLabel = (
  text: string,
  labelEnd: number,
  urls: ReadonlyArray<UrlMatch>,
  spans: Array<RedactSpan>,
) => {
  const after = text.slice(labelEnd, labelEnd + 32);
  const match = UPPER_CODE_AFTER_LABEL.exec(after);
  if (match === null) return false;
  const word = match[1]!;
  if (UPPER_NON_CODE_WORD.test(word)) return false;
  const codeStart = labelEnd + match[0].lastIndexOf(word);
  const codeEnd = codeStart + word.length;
  if (overlapsSorted(codeStart, codeEnd, urls)) return false;
  spans.push({ start: codeStart, end: codeEnd, kind: "code" });
  return true;
};

const collectInlineRedactions = (
  text: string,
  urls: ReadonlyArray<UrlMatch>,
  codeTokens: ReadonlyArray<CodeToken>,
  sentences: ReadonlyArray<SentenceChunk>,
  subjectMode: boolean,
) => {
  const linkSpans: Array<RedactSpan> = [];
  const codeSpans: Array<RedactSpan> = [];

  for (const url of urls) {
    if (url.isSignIn) linkSpans.push({ start: url.start, end: url.end, kind: "link" });
  }

  let nextCodeIdx = 0;
  let nextUrlIdx = 0;
  for (const sentence of sentences) {
    if (sentence.isWarning) continue;
    // Rule 2: non-skipped bare code/PIN/passcode label hides every code-shaped token in the same
    // sentence/line and the next line, before or after the label.
    let hasActiveLabel = false;
    for (const label of sentence.text.matchAll(BARE_CODE_LABEL)) {
      const labelStart = sentence.start + label.index;
      const labelEnd = labelStart + label[0].length;
      if (overlapsSorted(labelStart, labelEnd, urls)) continue;
      if (isSkippedBareLabel(text, labelStart, labelEnd, label[0], subjectMode)) continue;
      hasActiveLabel = true;
      scanUpperCodeAfterLabel(text, labelEnd, urls, codeSpans);
    }

    const windowEnd = Math.max(sentence.end, sentence.nextLineEnd);
    if (hasActiveLabel || sentence.hasContextA || sentence.hasWarningCode) {
      let i = Math.max(nextCodeIdx, lowerBoundEnd(codeTokens, sentence.start));
      while (i < codeTokens.length) {
        const tok = codeTokens[i]!;
        if (tok.start >= windowEnd) break;
        if (tok.end > sentence.start) {
          codeSpans.push({ start: tok.start, end: tok.end, kind: "code" });
        }
        i += 1;
      }
      nextCodeIdx = i;
    }

    if (sentence.hasContextA) {
      let i = Math.max(nextUrlIdx, lowerBoundEnd(urls, sentence.start));
      while (i < urls.length) {
        const url = urls[i]!;
        if (url.start >= windowEnd) break;
        if (url.end > sentence.start && url.hasToken) {
          linkSpans.push({ start: url.start, end: url.end, kind: "link" });
        }
        i += 1;
      }
      nextUrlIdx = i;
    }
  }

  scanRecoveryLists(text, urls, codeSpans);
  scanTempPasswords(text, urls, codeSpans);
  return mergeSpans(linkSpans, codeSpans);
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

const analyzeNormalized = (text: string) => {
  const urls = findUrls(text);
  const codeTokens = findSecretCodeTokens(text, urls);
  const sentences = splitSentences(text, codeTokens, urls);
  return { urls, codeTokens, sentences };
};

const hasUpperCodeInText = (text: string, urls: ReadonlyArray<UrlMatch>) => {
  const probe: Array<RedactSpan> = [];
  for (const label of text.matchAll(BARE_CODE_LABEL)) {
    const labelStart = label.index;
    const labelEnd = labelStart + label[0].length;
    if (overlapsSorted(labelStart, labelEnd, urls)) continue;
    if (isSkippedBareLabel(text, labelStart, labelEnd, label[0], false)) continue;
    if (scanUpperCodeAfterLabel(text, labelEnd, urls, probe)) return true;
  }
  return false;
};

const hasRule1SecretB = (
  text: string,
  urls: ReadonlyArray<UrlMatch>,
  codeTokens: ReadonlyArray<CodeToken>,
) => {
  if (codeTokens.length > 0) return true;
  if (urls.some((url) => url.hasToken)) return true;
  if (hasUpperCodeInText(text, urls)) return true;
  const tempProbe: Array<RedactSpan> = [];
  scanTempPasswords(text, urls, tempProbe);
  return tempProbe.length > 0;
};

/**
 * Redacts code-like tokens and sign-in/reset links across the full text, returning the sanitized
 * text and counts.
 */
export const redactMailSecrets = (text: string, options?: { readonly subjectMode?: boolean }) => {
  if (text === "") return { text, codes: 0, links: 0 };
  const norm = normalizeWithMap(text);
  const { urls, codeTokens, sentences } = analyzeNormalized(norm.text);
  const spans = collectInlineRedactions(
    norm.text,
    urls,
    codeTokens,
    sentences,
    options?.subjectMode === true,
  );
  return applyRedactions(text, norm, spans);
};

const evaluateRule1 = (
  normSubject: string,
  subjectAnalysis: ReturnType<typeof analyzeNormalized>,
  subjectInlineSpans: ReadonlyArray<RedactSpan>,
  normHead: string,
  headAnalysis: ReturnType<typeof analyzeNormalized> | null,
  alternateSubject?: string,
) => {
  const subjectWarning = subjectAnalysis.sentences.every((s) => s.isWarning);
  const explicitSubject =
    (!subjectWarning && SIGN_IN_SUBJECT.test(normSubject)) ||
    subjectInlineSpans.length > 0 ||
    subjectAnalysis.sentences.some((s) => s.hasWarningCode);
  if (explicitSubject) return true;

  let altHasA = false;
  if (alternateSubject !== undefined) {
    const normAlt = normalizeForMatch(alternateSubject);
    const alt = analyzeNormalized(normAlt);
    const altInline = collectInlineRedactions(
      normAlt,
      alt.urls,
      alt.codeTokens,
      alt.sentences,
      true,
    );
    if (
      (!alt.sentences.every((s) => s.isWarning) && SIGN_IN_SUBJECT.test(normAlt)) ||
      altInline.length > 0 ||
      alt.sentences.some((s) => s.hasWarningCode)
    )
      return true;
    altHasA = alt.sentences.some((s) => s.hasContextA);
  }

  if (headAnalysis !== null && headAnalysis.sentences.some((s) => s.hasWarningCode)) return true;

  // Rule 1: Signal A (sign-in context stem outside warning/info sentences) AND Signal B
  // (any secret-shaped code token or token-shaped link/bare host-path) anywhere in subject or head.
  const hasA =
    altHasA ||
    subjectAnalysis.sentences.some((s) => s.hasContextA) ||
    (headAnalysis !== null && headAnalysis.sentences.some((s) => s.hasContextA));
  if (!hasA) return false;

  const hasB =
    hasRule1SecretB(normSubject, subjectAnalysis.urls, subjectAnalysis.codeTokens) ||
    (headAnalysis !== null &&
      hasRule1SecretB(normHead, headAnalysis.urls, headAnalysis.codeTokens));
  return hasB;
};

/**
 * Sign-in codes and reset links: an agent that reads them could be talked into using them.
 * Withholds the whole body when subject or the first 2,000 characters carry both sign-in context
 * (outside warning/info sentences) and a secret-shaped code or link, or an explicit sign-in subject.
 */
export const looksLikeSignInMail = (subject: string, body: string) => {
  const normSubject = normalizeForMatch(subject);
  const subjectAnalysis = analyzeNormalized(normSubject);
  const subjectInline = collectInlineRedactions(
    normSubject,
    subjectAnalysis.urls,
    subjectAnalysis.codeTokens,
    subjectAnalysis.sentences,
    true,
  );
  const normHead = body === "" ? "" : normalizeForMatch(body.slice(0, BODY_INSPECT_CHARS));
  const headAnalysis = normHead === "" ? null : analyzeNormalized(normHead);
  return evaluateRule1(normSubject, subjectAnalysis, subjectInline, normHead, headAnalysis);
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
  const subjectAnalysis = analyzeNormalized(normSubject.text);
  const subjectInlineSpans = collectInlineRedactions(
    normSubject.text,
    subjectAnalysis.urls,
    subjectAnalysis.codeTokens,
    subjectAnalysis.sentences,
    true,
  );

  const normBody = body === "" ? null : normalizeWithMap(body);
  const normHead = normBody === null ? "" : normBody.text.slice(0, BODY_INSPECT_CHARS);
  const bodyAnalysis = normBody === null ? null : analyzeNormalized(normBody.text);
  const headAnalysis =
    normBody === null
      ? null
      : normBody.text.length <= BODY_INSPECT_CHARS
        ? bodyAnalysis
        : analyzeNormalized(normHead);

  const withheld = evaluateRule1(
    normSubject.text,
    subjectAnalysis,
    subjectInlineSpans,
    normHead,
    headAnalysis,
    options?.alternateSubject,
  );

  if (withheld) {
    // On withheld sign-in mail, also hide any Signal B code or token-shaped link in the subject.
    const extraSubjectLinks: Array<RedactSpan> = subjectAnalysis.urls
      .filter((u) => u.hasToken)
      .map((u) => ({ start: u.start, end: u.end, kind: "link" }));
    const extraSubjectCodes: Array<RedactSpan> = subjectAnalysis.codeTokens.map((c) => ({
      start: c.start,
      end: c.end,
      kind: "code",
    }));
    const subjectSpans = mergeSpans(
      [...subjectInlineSpans.filter((s) => s.kind === "link"), ...extraSubjectLinks],
      [...subjectInlineSpans.filter((s) => s.kind === "code"), ...extraSubjectCodes],
    );
    const safeSubject = applyRedactions(subject, normSubject, subjectSpans);
    const subjectHidden = safeSubject.codes > 0 || safeSubject.links > 0;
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

  const safeSubject = applyRedactions(subject, normSubject, subjectInlineSpans);
  const subjectHidden = safeSubject.codes > 0 || safeSubject.links > 0;
  const safeBody =
    normBody === null || bodyAnalysis === null
      ? { text: body, codes: 0, links: 0 }
      : applyRedactions(
          body,
          normBody,
          collectInlineRedactions(
            normBody.text,
            bodyAnalysis.urls,
            bodyAnalysis.codeTokens,
            bodyAnalysis.sentences,
            false,
          ),
        );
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
