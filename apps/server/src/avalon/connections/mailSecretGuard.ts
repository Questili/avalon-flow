/**
 * Precision-first mail guard: withholds a whole body only when strong auth context sits near a
 * secret token or link (or in the subject of a short body); bare verbs/labels hide inline only.
 */

/** Strong context: an auth word bound to a secret noun (plus supported translations). */
const STRONG_CONTEXT =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:verification|security|confirmation|one[- ]?time|sign[- ]?in|log[- ]?in|login|auth(?:entication|enticator)?|2fa|two[- ]factor|mfa|multi[- ]factor|recovery|backup|reset|setup|secret|temporary(?:\s+[\p{L}\p{N}-]+){0,2}|temp(?:\s+[\p{L}\p{N}-]+){0,2})\s+(?:codes?|links?|pins?|passcodes?|passwords?|tokens?|keys?)|otp|magic[- ]?links?|c[oó]digo\s+de\s+(?:verificaci[oó]n|seguridad|acceso|confirmaci[oó]n|inicio\s+de\s+sesi[oó]n|un\s+solo\s+uso)|contrase[nñ]a\s+temporal|enlace\s+(?:m[aá]gico|de\s+inicio)|clave\s+(?:de\s+configuraci[oó]n|secreta)|code\s+de\s+(?:v[eé]rification|s[eé]curit[eé]|connexion|confirmation|validation)|code\s+[aà]\s+usage\s+unique|mot\s+de\s+passe\s+temporaire|lien\s+(?:magique|de\s+connexion)|cl[eé]\s+(?:de\s+configuration|secr[eè]te)|(?:best[aä]tigungs|sicherheits|verifizierungs|anmelde|zugangs|einmal)codes?|einmalpasswort|tempor[aä]res\s+passwort|anmeldelink|einrichtungsschl[uü]ssel|geheimer\s+schl[uü]ssel|ओटीपी|सत्यापन\s+कोड|अस्थायी\s+पासवर्ड)(?![\p{L}\p{M}\p{N}_])/iu;

const PASSWORD_RESET_CONTEXT =
  /(?<![\p{L}\p{M}\p{N}_])(?:password\s+reset|(?:reset|change)\s+(?:your\s+)?(?:[\p{L}\p{N}-]+\s+){0,3}password|(?:set|choose|create)\s+(?:a\s+)?new\s+(?:[\p{L}\p{N}-]+\s+){0,2}password|restablecer\s+(?:tu|su|la)\s+contrase[nñ]a|r[eé]initialiser\s+(?:votre|le)\s+mot\s+de\s+passe|passwort\s+zur[uü]cksetzen|पासवर्ड\s+रीसेट)(?![\p{L}\p{M}\p{N}_])/iu;

const STRONG_CONTEXT_ALL = new RegExp(STRONG_CONTEXT.source, "giu");

const STRONG_BIND_WORD =
  /(?<![\p{L}\p{M}\p{N}_])(?:one[- ]?time|log(?:ging|ged)?[- ]?in|login|sign(?:ing|ed)?[- ]?in|signin|verif(?:y(?:ing)?|ied|ication)|authenticat(?:e[ds]?|ing|ion)|otp|account|2fa|two[- ]factor|mfa|multi[- ]factor)(?![\p{L}\p{M}\p{N}_])/iu;

const BOUND_WEAK_NOUN =
  /(?<![\p{L}\p{M}\p{N}_])(?:passcodes?|access\s+codes?|pins?)(?![\p{L}\p{M}\p{N}_])/iu;

const MEETING_MAIL =
  /(?<![\p{L}\p{M}\p{N}_])(?:meeting\s+id|webinar\s+id|dial[- ]?in|conference\s+(?:bridge|call|line|room|number)|(?:audio|call)\s+bridge|join\s+(?:[\p{L}\p{N}-]+\s+){0,3}meeting|(?:zoom|teams|webex)\s+meeting|google\s+meet|meetup-join)(?![\p{L}\p{M}\p{N}_])/iu;

const MEETING_URL_PATH =
  /(?:^|\/)(?:j\/\d{8,}|meetup-join\/|meet\/[a-z0-9-]+|webinar\/|join\/\d+)/i;

/** Bare auth verbs/nouns: inline-only inside their own sentence (or short body under subject). */
const BARE_AUTH_VERB =
  /(?<![\p{L}\p{M}\p{N}_])(?:sign(?:ing|ed)?[- ]?in|signin|log(?:ging|ged)?[- ]?in|login|verif(?:y(?:ing)?|ied|ication)|authenticat(?:e[ds]?|ing|ion)|connexion|connecter|v[eé]rif(?:ier|ication)|iniciar\s+sesi[oó]n|inicio\s+de\s+sesi[oó]n|verificaci[oó]n|verificar|anmeld(?:en|ung)|einloggen|verifizier(?:en|ung)|सत्यापन|लॉगिन|साइन\s*इन)(?![\p{L}\p{M}\p{N}_])/iu;

/** Bare "code" label: requires a second signal (expiry/secrecy/enter) in body mode. */
const BARE_CODE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:codes?|c[oó]digos?|best[aä]tigungscodes?|sicherheitscodes?|verifizierungscodes?|anmeldecodes?|zugangscodes?|einmalcodes?|otp|ओटीपी)(?![\p{L}\p{M}\p{N}_])/giu;

const SUBJECT_POSSESSIVE_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:your|votre|ihr|tu|su)[ \t]+(?:codes?|pins?|passcodes?|c[oó]digos?)(?![\p{L}\p{M}\p{N}_])/giu;

const BARE_CODE_SECOND_SIGNAL =
  /(?:\b(?:expir(?:es?|ing)|valid(?:\s+only)?|good|works?|active)\b[^.!?\n]{0,30}\b(?:\d+\s*(?:min(?:ute)?s?|hrs?|hours?|secs?|seconds?)|(?:an?|one|the\s+next)\s+(?:hour|minute))|\bwithin\s+(?:the\s+next\s+)?(?:\d+\s*(?:min(?:ute)?s?|hrs?|hours?)|(?:an?|one)\s+hour)\b|\b(?:don['’]?t|do\s+not|never|not\s+to)\s+(?:shar(?:e|ing)|disclos(?:e|ing)|giv(?:e|ing)|tell(?:ing)?|forward(?:ing)?|pass(?:\s+on)?)\b|\bshar(?:e|ing)\b[^.!?\n]{0,30}\bwith\s+anyone\b|\bkeep\s+(?:this|it)\s+(?:secret|private|confidential|safe)\b|\b(?:enter|type|input|paste)\s+(?:this|the|it)\b|\b(?:enter|type|input)\s+(?:the\s+)?code\b|\bverify\s+your\s+(?:phone|email|account|identity|number|login)\b|kisi\s+ko\s+na\s+batay|साझा\s*न|शेयर\s*न|ne\s+partagez|nunca\s+compart|niemals\s+(?:teilen|weitergeben))/iu;

const RECOVERY_LIST_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:recovery|backup)\s+codes?(?![\p{L}\p{M}\p{N}_])/giu;

const TEMP_PASSWORD_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:temporary|temp|one[- ]time)\s+password(?![\p{L}\p{M}\p{N}_])/giu;

const SETUP_KEY_LABEL =
  /(?<![\p{L}\p{M}\p{N}_])(?:(?:authenticator|totp|2fa|mfa|recovery)\s+)?(?:setup|secret|authenticator)\s+key(?![\p{L}\p{M}\p{N}_])/giu;

/** Non-auth qualifiers directly before "code" that switch the bare label rule off. */
const NON_AUTH_CODE_BEFORE =
  /(?<![\p{L}\p{M}\p{N}_])(?:access|pin|pickup|pick[- ]?up|tracking|booking|door|delivery|gate|entry|building|locker|wifi|wi-fi|meeting|conference|room|gift|card|redeem|offer|deal|campaign|partner|affiliate|invite|school|course|class|flight|seat|zip|postal|post|area|country|sort|branch|routing|tax|promo|coupon|discount|referral|voucher|error|status|exit|http|response|reason|project|client|customer|vendor|product|item|sku|part|order|merchant|currency|color|colour|account|cost|budget|bank|state|city|region|airport|station|dress|source|bar|qr|morse|cheat|binary|machine|byte|clean|dead|legacy|open|review|base|club|dial[- ]?in|dialing|dialling|calling|reference|ref|hsn|sac|ifsc|swift|gstin|pan|tan|utr|tds|bic|iban|micr|bsb|aba|isin|cusip|sedol|lei|ean|upc|isbn|issn|asin|mcc|gl)[\s-]+$/iu;

const POSSESSIVE_PIN_BEFORE = /(?<![\p{L}\p{M}\p{N}_])(?:your|my|the|votre|ihr|tu|su)\s+$/iu;

const PROMO_AFTER_CODE = /^[ \t]+(?:for\s+\d+%\s+off|off\b|to\s+save\b|at\s+checkout\b)/iu;

const URL_PATTERN =
  /(?:https?:\/\/|[a-z][a-z0-9+.-]{1,19}:\/\/|(?<![\p{L}\p{M}\p{N}_./@:-])(?:[a-z0-9-]+\.)+[a-z]{2,10}(?=\/[^\s<>()"']|\?[^\s<>()"']|#[^\s<>()"']))[^\s<>()"']+/giu;

const EXPLICIT_SIGN_IN_PATH =
  /(?:^|\/)(?:reset[-_]?password|password[-_]?reset|forgot[-_]?password|recover[-_]?password|magic[-_]?(?:link|login|sign[-_]?in)|one[-_]?time[-_]?(?:login|sign[-_]?in|link)|passwordless|email[-_]?login|login[-_]?link|signin[-_]?link)(?:\/|$)/i;

const AUTH_PATH_SEGMENT =
  /(?:^|\/)(?:sign[-_]?in|log[-_]?in|auth(?:enticate)?|magic|verify(?:[-_]?(?:email|account|identity|login))?|confirm(?:[-_]?(?:email|account|login))?|reset|recover(?:y)?|activate|activation|otp|2fa|mfa|sso|oauth|challenge|callback)(?:\/|$)/i;

const NON_AUTH_RESOURCE_SEGMENT =
  /^(?:invoices?|orders?|tickets?|bookings?|commits?|pulls?|issues?|bills?|statements?|appointments?|shipments?|flights?|receipts?|quotes?|contracts?|projects?|documents?|docs|files?|payments?|policies|policy|accounts?|users?|profiles?|products?|items?|articles?|posts?|help|kb|support|customers?|clients?)$/i;

const TOKEN_PARAM_NAME =
  /^(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|oobcode|auth|magic|verify|reset|passcode|session|t|k|c|u|p)$|\[(?:token|code|otp|pin|key|secret|sig|signature|ticket|hash|nonce|auth|magic|verify|reset|passcode|session)\]/i;

const STATIC_INFO_PATH =
  /^\/(?:help|faq|faqs|support|settings|security|docs|privacy|terms|about|contact|status|blog)(?:\/[a-z0-9-]+)?\/?$/i;

const CODE_TOKEN_SOURCE = String.raw`(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])(?:[A-Z]-\d{4,10}|(?:\d[- ]){3,7}\d|\d{2}(?:[- ]\d{2}){1,3}|\d{3}[- ]\d{3}|\d{4}[- ]\d{4}|\d{4,10}|(?=[A-Za-z0-9-]*\d)(?=[A-Za-z0-9-]*[A-Za-z])(?:[A-Za-z0-9]{6,12}|[A-Za-z0-9]{3,5}-[A-Za-z0-9]{3,5}))(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}]|%)`;

const CODE_TOKEN_PATTERN = new RegExp(CODE_TOKEN_SOURCE, "gu");

const GROUPED_LETTERS_PATTERN =
  /(?<![\p{L}\p{M}\p{N}_./,#\p{Sc}-])([A-Z]{3,5}-[A-Z]{3,5})(?![\p{L}\p{M}\p{N}_/-]|[.,][\p{L}\p{N}])/gu;

const LOWER_GROUPED_LINE = /^[ \t]*([a-z0-9]{2,6}(?:-[a-z0-9]{2,6}){1,3})[ \t]*$/u;

const SHORT_STANDALONE_LINE = /^[ \t]*((?:(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{4,8}|[A-Z]{4,8}))[ \t]*$/u;

const BASE32_KEY_AFTER =
  /^[ \t]*(?:[:=][ \t]*\n?[ \t]*|(?:is|are)[ \t]+)[*\x60"'([]{0,2}((?:[A-Z2-7]{4}(?:[ -][A-Z2-7]{4}){2,15}|[A-Z2-7]{16,64}))(?![\p{L}\p{M}\p{N}_-])/u;

const IMPERATIVE_ENTER_CODE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}_])(?:enter(?:ing)?|type|typing|input(?:ting)?)[ \\t]+[*\\x60"'([]{0,2}(${CODE_TOKEN_SOURCE})`,
  "giu",
);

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

/** ID nouns and ordinary numeric prefixes that mark a following token as non-secret. */
const NON_CODE_PREFIX =
  /(?<![\p{L}\p{M}\p{N}_])(?:ending|ends|ending\s+in|account|a\/c|acct|card|ref(?:\.?\s*no\.?)?|reference|utr|order|booking|pnr|commit|invoice|inv|po|ticket|trip|roll|locker|pickup|pick[- ]?up|tracking|shipment|flight(?:\s+[a-z0-9]{2})?|consumer|appointment|policy|registration|reg(?:\.?\s*no\.?)?|pr|issue|pull\s+request|budget|coupon|promo|voucher|discount|referral|gate|door|delivery|postal|zip|pin\s+code|dial[- ]?in|case|call|dial|phone|tel|mob(?:ile)?|toll[- ]?free|helpline|sms|ext|extension|balance|bal|amount|amt|total|paid|debited|credited|port|line|page|year|since|conduct|meeting|webinar|gstin|pan|tan|ifsc|hsn|sac|swift|tds|awb|docket|consignment|challan|folio|receipt|bill|quote|contract|member|customer|client|patient|employee|seat|serial|sku|model)(?:\s+(?:id|no\.?|num\.?|number|code))?\s*(?:(?:is|are)\s+)?(?:[:#-]\s*)?$/iu;

const POSTAL_PIN_BEFORE = /(?<![\p{L}\p{M}\p{N}_])pin[ \t]*[:=-]?[ \t]*$/iu;

const WARNING_OR_INFO_SENTENCE =
  /(?:(?:never|don['’]?t|do\s+not|not\s+to|should\s+not|must\s+not|please\s+avoid|avoid)\b[^.!?\n]{0,80}\b(?:shar(?:e[ds]?|ing)|disclos(?:e[ds]?|ing)|tell(?:ing)?|giv(?:e|ing)|forward(?:ing)?|reveal(?:ing)?|send(?:ing)?|provid(?:e|ing)|divulg(?:e|ing)|pass(?:ing)?\s+on|ask(?:s|ed|ing)?(?:\s+you)?\s+for|request(?:s|ed|ing)?)\b|(?:bank|we|our\s+(?:staff|team|employees|representatives)|support|customer\s+care)\b[^.!?\n]{0,50}\b(?:will\s+)?(?:never|not|do\s+not|don['’]?t)\b[^.!?\n]{0,40}\b(?:ask|call|email|request|seek)\b|\bshar(?:e[ds]?|ing)\b[^.!?\n]{0,40}\bwith\s+anyone\b|\bkeep\s+(?:your\s+)?(?:otp|pin|password|code|details|credentials)\s+(?:confidential|secret|safe|private)\b|\bfor\s+your\s+(?:own\s+)?(?:security|safety|protection)\b[^.!?\n]{0,80}\b(?:never|do\s+not|don['’]?t|avoid|keep)\b|\b(?:beware|watch\s+out|protect\s+yourself|stay\s+safe)\b[^.!?\n]{0,60}\b(?:fraud|scam|phishing|sharing)\b|\b(?:help|faq|faqs|documentation|docs|guide|learn\s+more|read\s+more|support\s+article)\b|\b(?:in\s+(?:your\s+)?(?:account\s+)?settings|security\s+settings|account\s+settings|preferences)\b|\b(?:enable|turn\s+on|set\s+up|configure|manage|recommend(?:s|ed)?\s+(?:enabling|using|turning\s+on))\b[^.!?\n]{0,50}\b(?:2fa|two[- ]factor|otp|authentication|security)\b|साझा\s*न|शेयर\s*न|किसी\s+(?:को|से)\s+(?:भी\s+)?(?:साझा|शेयर|बताएं|बतायें|दें|भेजें)\s*न|किसी\s+(?:को|से)\s+(?:भी\s+)?न\s*(?:बताएं|बतायें|दें|भेजें)|niemals\s+(?:weitergeben|teilen)|ne\s+partagez\s+jamais|nunca\s+compartas?)/iu;

const SENTENCE_BREAK = /(?:\r?\n)+|[.!?।](?=\s|$)/gu;

const STRIPPED_INVISIBLE = /^[\u00AD\u200B-\u200D\u2060\uFEFF]$/u;
const UNICODE_SPACE = /^\p{Zs}$/u;
const UNICODE_DIGIT = /^\p{Nd}$/u;
const NEEDS_NORMALIZATION = /[^\x00-\x7F]/;

const BODY_INSPECT_CHARS = 2000;
const SHORT_BODY_CHARS = 300;
const LINE_LOOKAHEAD_CHARS = 200;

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
  readonly hasResetToken: boolean;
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
  readonly hasStrong: boolean;
  readonly hasResetContext: boolean;
  readonly hasBareVerb: boolean;
};

type LineSpan = {
  readonly start: number;
  readonly end: number;
  readonly text: string;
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
  let opens = 0;
  let closes = 0;
  for (const ch of matched) {
    if (ch === "[") opens += 1;
    else if (ch === "]") closes += 1;
  }
  let end = matched.length;
  while (end > 0) {
    while (end > 0 && ".,;:!?".includes(matched[end - 1]!)) end -= 1;
    if (end > 0 && matched[end - 1] === "]" && closes > opens) {
      closes -= 1;
      end -= 1;
      continue;
    }
    break;
  }
  return matched.slice(0, end);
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

const dedupeSortedSpans = <T extends { readonly start: number; readonly end: number }>(
  items: ReadonlyArray<T>,
) => {
  const ordered =
    items.length > 1 ? [...items].toSorted((a, b) => a.start - b.start || b.end - a.end) : items;
  const kept: Array<T> = [];
  for (const item of ordered) {
    const prev = kept.at(-1);
    if (prev !== undefined && item.start < prev.end) continue;
    kept.push(item);
  }
  return kept;
};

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

const isTokenShape = (value: string, allowed: RegExp) =>
  /^\d{4,}$/.test(value) ||
  (allowed.test(value) &&
    (value.length >= 20 || (value.length >= 6 && /[A-Za-z]/.test(value) && /\d/.test(value))));

const hasTokenInParams = (params: URLSearchParams, isMeeting: boolean) => {
  for (const [name, value] of params.entries()) {
    if (isMeeting && /^pwd$/i.test(name)) continue;
    if (TOKEN_PARAM_NAME.test(name) && value.length >= 4) return true;
    if (isTokenShape(value, /^[A-Za-z0-9._~%+-]+$/)) return true;
  }
  return false;
};

const hasTokenQuery = (parsed: URL, isMeeting: boolean) => {
  if (hasTokenInParams(parsed.searchParams, isMeeting)) return true;
  if (parsed.hash.length <= 1) return false;
  const fragment = parsed.hash.slice(1);
  const queryAt = fragment.indexOf("?");
  return hasTokenInParams(
    new URLSearchParams(queryAt >= 0 ? fragment.slice(queryAt + 1) : fragment),
    isMeeting,
  );
};

const hasTokenPathSegment = (pathname: string, skipResourceIds: boolean) => {
  const segments = pathname.split("/").filter((segment) => segment !== "");
  for (let i = 0; i < segments.length; i += 1) {
    if (!isTokenShape(segments[i]!, /^[A-Za-z0-9._~-]+$/)) continue;
    if (skipResourceIds && i > 0 && NON_AUTH_RESOURCE_SEGMENT.test(segments[i - 1]!)) continue;
    return true;
  }
  return false;
};

const isSignInUrl = (parsed: URL, isMeeting: boolean) => {
  const path = effectivePath(parsed);
  if (isMeeting && MEETING_URL_PATH.test(path)) return false;
  const lowerPath = path.toLowerCase();
  if (EXPLICIT_SIGN_IN_PATH.test(lowerPath)) return true;
  return (
    AUTH_PATH_SEGMENT.test(lowerPath) &&
    (hasTokenQuery(parsed, isMeeting) || hasTokenPathSegment(path, false))
  );
};

const isTokenShapedUrl = (parsed: URL, isMeeting: boolean) => {
  const path = effectivePath(parsed);
  if (MEETING_URL_PATH.test(path)) return false;
  if (isSignInUrl(parsed, isMeeting)) return true;
  if (hasTokenQuery(parsed, isMeeting)) return true;
  if (
    STATIC_INFO_PATH.test(parsed.pathname) &&
    parsed.search.length <= 1 &&
    parsed.hash.length <= 1
  )
    return false;
  return hasTokenPathSegment(path, true);
};

const isResetTokenValue = (value: string, allowed: RegExp) =>
  value.length >= 10 && allowed.test(value) && /[A-Za-z]/.test(value) && /\d/.test(value);

const hasResetTokenInParams = (params: URLSearchParams, isMeeting: boolean) => {
  for (const [name, value] of params.entries()) {
    if (isMeeting && /^pwd$/i.test(name)) continue;
    if (isResetTokenValue(value, /^[A-Za-z0-9._~%+-]+$/)) return true;
  }
  return false;
};

const hasResetTokenUrl = (parsed: URL, isMeeting: boolean) => {
  const path = effectivePath(parsed);
  if (MEETING_URL_PATH.test(path)) return false;
  if (isSignInUrl(parsed, isMeeting)) return true;
  if (hasResetTokenInParams(parsed.searchParams, isMeeting)) return true;
  if (parsed.hash.length > 1) {
    const fragment = parsed.hash.slice(1);
    const queryAt = fragment.indexOf("?");
    if (
      hasResetTokenInParams(
        new URLSearchParams(queryAt >= 0 ? fragment.slice(queryAt + 1) : fragment),
        isMeeting,
      )
    )
      return true;
  }
  const segments = path.split("/").filter((segment) => segment !== "");
  for (let i = 0; i < segments.length; i += 1) {
    if (!isResetTokenValue(segments[i]!, /^[A-Za-z0-9._~-]+$/)) continue;
    if (i > 0 && NON_AUTH_RESOURCE_SEGMENT.test(segments[i - 1]!)) continue;
    return true;
  }
  return false;
};

const findUrls = (text: string, isMeeting: boolean): Array<UrlMatch> => {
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
      isSignIn: isSignInUrl(parsed, isMeeting),
      hasToken: isTokenShapedUrl(parsed, isMeeting),
      hasResetToken: hasResetTokenUrl(parsed, isMeeting),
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

const GROUPED_CODE_BEFORE =
  /(?:[:=][ \t]*$|(?<![\p{L}\p{M}\p{N}_])(?:use|enter(?:ing)?|type|typing|input(?:ting)?|with|is|are|est|ist|es|son|lautet)[ \t]+)$/iu;

const GROUPED_CODE_AFTER = /^[ \t]+(?:is|are|est|ist|es|son|lautet|to)(?![\p{L}\p{M}\p{N}_])/iu;

const isSecretCodeCandidate = (text: string, start: number, end: number, token: string) => {
  if (DURATION_TOKEN.test(token) || MASKED_ACCOUNT_TOKEN.test(token)) return false;
  const ownLine = isOwnLine(text, start, end);
  const before = text.slice(Math.max(0, start - 40), start);
  const after = text.slice(end, end + 28);
  if (DOC_PREFIX_ID.test(token)) {
    if (KNOWN_DOC_PREFIX.test(token)) return false;
    if (!ownLine && !GROUPED_CODE_BEFORE.test(before) && !GROUPED_CODE_AFTER.test(after)) {
      return false;
    }
  }
  if (isDateLikeToken(token, before)) return false;
  if (CURRENCY_BEFORE.test(before) || CURRENCY_AFTER.test(after)) return false;
  if (NON_CODE_PREFIX.test(before)) return false;
  if (
    /^[1-9]\d{5}$/.test(token) &&
    POSTAL_PIN_BEFORE.test(before) &&
    !POSSESSIVE_PIN_BEFORE.test(before.replace(POSTAL_PIN_BEFORE, ""))
  ) {
    return false;
  }
  if (UNIT_AFTER_CODE.test(after) || PROMO_AFTER_CODE.test(after)) return false;
  // Reject phone numbers and multi-group numeric IDs such as `+91 98765 43210` or `842 9137 4821`.
  if (/(?:\+\d{1,3}[ \t-]*|\b\d{1,4}[ \t-])$/.test(before)) return false;
  if (/^[ \t-]\d{3,4}(?![\p{N}])/u.test(after)) return false;
  return true;
};

/** Secret code token scanner: O(n log U) over normalized text. */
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
    const before = text.slice(Math.max(0, start - 24), start);
    const after = text.slice(end, end + 16);
    if (
      !isOwnLine(text, start, end) &&
      !GROUPED_CODE_BEFORE.test(before) &&
      !GROUPED_CODE_AFTER.test(after)
    )
      continue;
    if (NON_CODE_PREFIX.test(before)) continue;
    if (overlapsSorted(start, end, tokens)) continue;
    tokens.push({ start, end, token });
  }
  // Base32 setup/secret keys such as `JBSW Y3DP EHPK 3PXP`.
  for (const label of text.matchAll(SETUP_KEY_LABEL)) {
    const labelEnd = label.index + label[0].length;
    if (overlapsSorted(label.index, labelEnd, urls)) continue;
    const after = text.slice(labelEnd, labelEnd + 96);
    const keyMatch = BASE32_KEY_AFTER.exec(after);
    if (keyMatch === null) continue;
    const token = keyMatch[1]!;
    const start = labelEnd + keyMatch[0].lastIndexOf(token);
    const end = start + token.length;
    if (!overlapsSorted(start, end, urls)) tokens.push({ start, end, token });
  }
  return dedupeSortedSpans(tokens);
};

const isSkippedBareLabel = (text: string, start: number, end: number, raw: string) => {
  const lower = raw.toLowerCase();
  const before = text.slice(Math.max(0, start - 32), start);
  const after = text.slice(end, end + 24);
  if ((lower === "code" || lower === "codes") && NON_AUTH_CODE_BEFORE.test(before)) return true;
  if ((lower === "code" || lower === "codes") && /^\s+(?:of\s+conduct|review|base)\b/i.test(after))
    return true;
  return lower === "code" && /^-\d/.test(after);
};

const hasStrongContextText = (
  segment: string,
  fullText: string,
  segmentStart: number,
  urls: ReadonlyArray<UrlMatch>,
  isMeeting: boolean,
) => {
  if (STRONG_CONTEXT.test(segment)) return true;
  if (isMeeting || (!STRONG_BIND_WORD.test(segment) && !PASSWORD_RESET_CONTEXT.test(segment)))
    return false;
  if (BOUND_WEAK_NOUN.test(segment)) return true;
  for (const m of segment.matchAll(BARE_CODE_LABEL)) {
    const s = segmentStart + m.index;
    const e = s + m[0].length;
    if (!overlapsSorted(s, e, urls) && !isSkippedBareLabel(fullText, s, e, m[0])) return true;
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
  for (const m of slice.matchAll(STRONG_CONTEXT_ALL)) {
    const s = sentenceStart + m.index;
    const e = s + m[0].length;
    if (!overlapsSorted(s, e, urls)) anchors.push({ start: s, end: e });
  }
  for (const m of slice.matchAll(BARE_CODE_LABEL)) {
    const s = sentenceStart + m.index;
    const e = s + m[0].length;
    if (!overlapsSorted(s, e, urls) && !isSkippedBareLabel(fullText, s, e, m[0]))
      anchors.push({ start: s, end: e });
  }
  if (anchors.length === 0) return false;
  const sortedAnchors = dedupeSortedSpans(anchors);
  let anchorIdx = 0;
  for (let i = firstIdx; i < codeTokens.length; i += 1) {
    const tok = codeTokens[i]!;
    if (tok.start >= sentenceEnd) break;
    while (anchorIdx < sortedAnchors.length && sortedAnchors[anchorIdx]!.end + 28 < tok.start)
      anchorIdx += 1;
    if (anchorIdx < sortedAnchors.length && sortedAnchors[anchorIdx]!.start <= tok.end + 28)
      return true;
  }
  return false;
};

const lineBoundsAfter = (text: string, pos: number) => {
  const nl1Rel = text.slice(pos, pos + LINE_LOOKAHEAD_CHARS + 1).indexOf("\n");
  if (nl1Rel === -1) {
    const capped = Math.min(text.length, pos + LINE_LOOKAHEAD_CHARS);
    return { lineEnd: capped, nextLineEnd: capped };
  }
  const nl1 = pos + nl1Rel;
  let cursor = nl1 + 1;
  // Allow one blank line between a label line and a standalone code line (e.g. `Code\n\n482913`).
  if (cursor < text.length && text[cursor] === "\n") cursor += 1;
  const nl2Rel = text.slice(cursor, cursor + LINE_LOOKAHEAD_CHARS + 1).indexOf("\n");
  const nextLineEnd =
    nl2Rel === -1 ? Math.min(text.length, cursor + LINE_LOOKAHEAD_CHARS) : cursor + nl2Rel;
  return { lineEnd: nl1, nextLineEnd };
};

const splitNonEmptyLines = (text: string): Array<LineSpan> => {
  const lines: Array<LineSpan> = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf("\n", start);
    const end = nl === -1 ? text.length : nl;
    const raw = text.slice(start, end);
    const trimmed = raw.trim();
    if (trimmed !== "") {
      const lead = raw.length - raw.trimStart().length;
      lines.push({ start: start + lead, end: start + lead + trimmed.length, text: trimmed });
    }
    if (nl === -1) break;
    start = nl + 1;
  }
  return lines;
};

const splitSentences = (
  text: string,
  codeTokens: ReadonlyArray<CodeToken>,
  urls: ReadonlyArray<UrlMatch>,
  isMeeting: boolean,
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
    const hasStrong = !isWarning && hasStrongContextText(trimmed, text, start, urls, isMeeting);
    const hasResetContext = !isWarning && !hasStrong && PASSWORD_RESET_CONTEXT.test(trimmed);
    const hasBareVerb =
      !isWarning && !hasStrong && !hasResetContext && BARE_AUTH_VERB.test(trimmed);
    chunks.push({
      start,
      end,
      lineEnd,
      nextLineEnd,
      text: trimmed,
      isWarning,
      hasWarningCode,
      hasStrong,
      hasResetContext,
      hasBareVerb,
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

const isStandaloneSecretLine = (lineText: string) => {
  const lowerGrouped = LOWER_GROUPED_LINE.exec(lineText);
  if (lowerGrouped !== null && lowerGrouped[1]!.length >= 6) return true;
  const shortTok = SHORT_STANDALONE_LINE.exec(lineText);
  if (shortTok === null) return false;
  const token = shortTok[1]!;
  return (
    !UPPER_NON_CODE_WORD.test(token) &&
    !DURATION_TOKEN.test(token) &&
    !MASKED_ACCOUNT_TOKEN.test(token)
  );
};

const lineHasStrongSentence = (line: LineSpan, sentences: ReadonlyArray<SentenceChunk>) => {
  for (let i = lowerBoundEnd(sentences, line.start); i < sentences.length; i += 1) {
    const s = sentences[i]!;
    if (s.start >= line.end) break;
    if (s.hasStrong) return true;
  }
  return false;
};

/** Standalone short codes (`K7QXP`) and grouped tokens (`qmx-tkp-rbz`) after a strong-context line. */
const scanStandaloneAfterStrong = (
  lines: ReadonlyArray<LineSpan>,
  sentences: ReadonlyArray<SentenceChunk>,
  urls: ReadonlyArray<UrlMatch>,
  spans: Array<RedactSpan>,
) => {
  for (let i = 0; i < lines.length; i += 1) {
    if (!lineHasStrongSentence(lines[i]!, sentences)) continue;
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j += 1) {
      const next = lines[j]!;
      if (isStandaloneSecretLine(next.text) && !overlapsSorted(next.start, next.end, urls))
        spans.push({ start: next.start, end: next.end, kind: "code" });
    }
  }
};

const hasRangeOverlap = (
  sorted: ReadonlyArray<{ readonly start: number; readonly end: number }>,
  rangeStart: number,
  rangeEnd: number,
) => {
  const idx = lowerBoundEnd(sorted, rangeStart);
  return idx < sorted.length && sorted[idx]!.start < rangeEnd;
};

const hasTokenUrlInRange = (
  urls: ReadonlyArray<UrlMatch>,
  rangeStart: number,
  rangeEnd: number,
  resetOnly = false,
) => {
  const idx = lowerBoundEnd(urls, rangeStart);
  for (let i = idx; i < urls.length; i += 1) {
    const url = urls[i]!;
    if (url.start >= rangeEnd) break;
    if (resetOnly ? url.hasResetToken : url.hasToken) return true;
  }
  return false;
};

const hasUpperCodeInRange = (
  text: string,
  rangeStart: number,
  rangeEnd: number,
  urls: ReadonlyArray<UrlMatch>,
) => {
  const slice = text.slice(rangeStart, rangeEnd);
  const probe: Array<RedactSpan> = [];
  for (const label of slice.matchAll(BARE_CODE_LABEL)) {
    const s = rangeStart + label.index;
    const e = s + label[0].length;
    if (overlapsSorted(s, e, urls)) continue;
    if (isSkippedBareLabel(text, s, e, label[0])) continue;
    if (scanUpperCodeAfterLabel(text, e, urls, probe)) return true;
  }
  return false;
};

const collectInlineRedactions = (
  text: string,
  analysis: ReturnType<typeof analyzeNormalized>,
  subjectMode: boolean,
  isMeeting: boolean,
) => {
  const { urls, codeTokens, sentences, lines } = analysis;
  const linkSpans: Array<RedactSpan> = urls
    .filter((url) => url.isSignIn)
    .map((url) => ({ start: url.start, end: url.end, kind: "link" }));
  const codeSpans: Array<RedactSpan> = [];

  for (const match of text.matchAll(IMPERATIVE_ENTER_CODE)) {
    const token = match[1]!;
    const codeStart = match.index + match[0].lastIndexOf(token);
    const codeEnd = codeStart + token.length;
    if (
      !overlapsSorted(codeStart, codeEnd, urls) &&
      isSecretCodeCandidate(text, codeStart, codeEnd, token)
    )
      codeSpans.push({ start: codeStart, end: codeEnd, kind: "code" });
  }

  let nextCodeIdx = 0;
  let nextUrlIdx = 0;
  for (let idx = 0; idx < sentences.length; idx += 1) {
    const sentence = sentences[idx]!;
    if (sentence.isWarning) continue;

    const nextSentence = sentences[idx + 1];
    const hasSecondSignal =
      subjectMode ||
      BARE_CODE_SECOND_SIGNAL.test(sentence.text) ||
      (nextSentence !== undefined && BARE_CODE_SECOND_SIGNAL.test(nextSentence.text));
    let hasActiveLabel = false;
    if (subjectMode && !isMeeting) {
      for (const label of sentence.text.matchAll(SUBJECT_POSSESSIVE_LABEL)) {
        const labelStart = sentence.start + label.index;
        const labelEnd = labelStart + label[0].length;
        if (overlapsSorted(labelStart, labelEnd, urls)) continue;
        hasActiveLabel = true;
        scanUpperCodeAfterLabel(text, labelEnd, urls, codeSpans);
      }
    }
    if (sentence.hasStrong || (hasSecondSignal && !isMeeting)) {
      for (const label of sentence.text.matchAll(BARE_CODE_LABEL)) {
        const labelStart = sentence.start + label.index;
        const labelEnd = labelStart + label[0].length;
        if (overlapsSorted(labelStart, labelEnd, urls)) continue;
        if (isSkippedBareLabel(text, labelStart, labelEnd, label[0])) continue;
        if (
          subjectMode &&
          !sentence.hasStrong &&
          !hasActiveLabel &&
          !SUBJECT_POSSESSIVE_LABEL.test(sentence.text)
        )
          continue;
        hasActiveLabel = true;
        scanUpperCodeAfterLabel(text, labelEnd, urls, codeSpans);
      }
    }

    if (hasActiveLabel || sentence.hasStrong || sentence.hasWarningCode || sentence.hasBareVerb) {
      const expand = hasActiveLabel || sentence.hasStrong || sentence.hasWarningCode;
      const windowEnd = expand ? Math.max(sentence.end, sentence.nextLineEnd) : sentence.end;
      let i = expand
        ? Math.max(nextCodeIdx, lowerBoundEnd(codeTokens, sentence.start))
        : lowerBoundEnd(codeTokens, sentence.start);
      while (i < codeTokens.length && codeTokens[i]!.start < windowEnd) {
        const tok = codeTokens[i]!;
        if (tok.end > sentence.start)
          codeSpans.push({ start: tok.start, end: tok.end, kind: "code" });
        i += 1;
      }
      if (expand) nextCodeIdx = i;
    }

    if (sentence.hasStrong || sentence.hasResetContext || sentence.hasBareVerb) {
      const expandUrl = sentence.hasStrong || sentence.hasResetContext;
      const urlWindowEnd = expandUrl ? Math.max(sentence.end, sentence.nextLineEnd) : sentence.end;
      let i = Math.max(nextUrlIdx, lowerBoundEnd(urls, sentence.start));
      while (i < urls.length && urls[i]!.start < urlWindowEnd) {
        const url = urls[i]!;
        const matchesUrl = sentence.hasResetContext ? url.hasResetToken : url.hasToken;
        if (url.end > sentence.start && matchesUrl)
          linkSpans.push({ start: url.start, end: url.end, kind: "link" });
        i += 1;
      }
      if (expandUrl) nextUrlIdx = i;
    }
  }

  if (subjectMode && linkSpans.length > 0) {
    for (const tok of codeTokens) codeSpans.push({ start: tok.start, end: tok.end, kind: "code" });
  }
  scanStandaloneAfterStrong(lines, sentences, urls, codeSpans);
  scanRecoveryLists(text, urls, codeSpans);
  scanTempPasswords(text, urls, codeSpans);
  return mergeSpans(linkSpans, codeSpans);
};

const mergeSpans = (links: ReadonlyArray<RedactSpan>, codes: ReadonlyArray<RedactSpan>) => {
  const cleanLinks = dedupeSortedSpans(links);
  return dedupeSortedSpans([
    ...cleanLinks,
    ...codes.filter((code) => !overlapsSorted(code.start, code.end, cleanLinks)),
  ]);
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

const analyzeNormalized = (text: string, isMeeting: boolean) => {
  const urls = findUrls(text, isMeeting);
  const codeTokens = findSecretCodeTokens(text, urls);
  const sentences = splitSentences(text, codeTokens, urls, isMeeting);
  const lines = splitNonEmptyLines(text);
  return { urls, codeTokens, sentences, lines };
};

const hasStandaloneCodeOnLine = (line: LineSpan, codeTokens: ReadonlyArray<CodeToken>) => {
  const idx = lowerBoundEnd(codeTokens, line.start);
  if (idx >= codeTokens.length) return false;
  const tok = codeTokens[idx]!;
  return tok.start === line.start && tok.end === line.end;
};

const lineHasResetSentence = (line: LineSpan, sentences: ReadonlyArray<SentenceChunk>) => {
  for (let i = lowerBoundEnd(sentences, line.start); i < sentences.length; i += 1) {
    const s = sentences[i]!;
    if (s.start >= line.end) break;
    if (s.hasResetContext) return true;
  }
  return false;
};

const hasStrongNearSecret = (text: string, analysis: ReturnType<typeof analyzeNormalized>) => {
  if (analysis.sentences.some((s) => s.hasWarningCode)) return true;

  for (const sentence of analysis.sentences) {
    if (sentence.hasResetContext) {
      if (hasTokenUrlInRange(analysis.urls, sentence.start, sentence.end, true)) return true;
      continue;
    }
    if (!sentence.hasStrong) continue;
    if (
      hasRangeOverlap(analysis.codeTokens, sentence.start, sentence.end) ||
      hasTokenUrlInRange(analysis.urls, sentence.start, sentence.end) ||
      hasUpperCodeInRange(text, sentence.start, sentence.end, analysis.urls)
    )
      return true;
  }

  const tempProbe: Array<RedactSpan> = [];
  scanTempPasswords(text, analysis.urls, tempProbe);
  if (tempProbe.length > 0) return true;

  const { lines, sentences, codeTokens, urls } = analysis;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const isStrong = lineHasStrongSentence(line, sentences);
    const isReset = !isStrong && lineHasResetSentence(line, sentences);
    if (!isStrong && !isReset) continue;
    if (isReset) {
      if (hasTokenUrlInRange(urls, line.start, line.end, true)) return true;
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j += 1) {
        const next = lines[j]!;
        if (hasTokenUrlInRange(urls, next.start, next.end, true)) return true;
      }
      continue;
    }
    if (
      hasRangeOverlap(codeTokens, line.start, line.end) ||
      hasTokenUrlInRange(urls, line.start, line.end)
    )
      return true;
    if (i > 0 && hasStandaloneCodeOnLine(lines[i - 1]!, codeTokens)) return true;
    for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j += 1) {
      const next = lines[j]!;
      if (
        hasRangeOverlap(codeTokens, next.start, next.end) ||
        hasTokenUrlInRange(urls, next.start, next.end) ||
        isStandaloneSecretLine(next.text)
      )
        return true;
    }
  }
  return false;
};

const subjectHasContext = (
  normSubject: string,
  analysis: ReturnType<typeof analyzeNormalized>,
  isMeeting: boolean,
) => {
  if (analysis.sentences.length > 0 && analysis.sentences.every((s) => s.isWarning))
    return { strong: false, reset: false, bare: false };
  const strong = hasStrongContextText(normSubject, normSubject, 0, analysis.urls, isMeeting);
  const reset = !strong && PASSWORD_RESET_CONTEXT.test(normSubject);
  const bare = !strong && !reset && BARE_AUTH_VERB.test(normSubject);
  return { strong, reset, bare };
};

const evaluateSubject = (
  normSubject: string,
  analysis: ReturnType<typeof analyzeNormalized>,
  inlineSpans: ReadonlyArray<RedactSpan>,
  isMeeting: boolean,
) => {
  const ctx = subjectHasContext(normSubject, analysis, isMeeting);
  const triggers =
    ctx.strong || inlineSpans.length > 0 || analysis.sentences.some((s) => s.hasWarningCode);
  return { triggers, reset: ctx.reset, bare: ctx.bare };
};

const assessWithhold = (
  normSubject: string,
  subjectAnalysis: ReturnType<typeof analyzeNormalized>,
  subjectInlineSpans: ReadonlyArray<RedactSpan>,
  normHead: string,
  headAnalysis: ReturnType<typeof analyzeNormalized> | null,
  isMeeting: boolean,
  alternateSubject?: string,
) => {
  const subj = evaluateSubject(normSubject, subjectAnalysis, subjectInlineSpans, isMeeting);
  if (subj.triggers) return { withheld: true, bareSubject: false };

  let altReset = false;
  let altBare = false;
  if (alternateSubject !== undefined) {
    const normAlt = normalizeForMatch(alternateSubject);
    const altMeeting = isMeeting || MEETING_MAIL.test(normAlt);
    const altAnalysis = analyzeNormalized(normAlt, altMeeting);
    const alt = evaluateSubject(
      normAlt,
      altAnalysis,
      collectInlineRedactions(normAlt, altAnalysis, true, altMeeting),
      altMeeting,
    );
    if (alt.triggers) return { withheld: true, bareSubject: false };
    altReset = alt.reset;
    altBare = alt.bare;
  }

  if (
    (subj.reset || altReset) &&
    (headAnalysis === null || headAnalysis.urls.some((u) => u.hasResetToken))
  )
    return { withheld: true, bareSubject: false };
  if (headAnalysis === null) return { withheld: false, bareSubject: subj.bare || altBare };
  return {
    withheld: hasStrongNearSecret(normHead, headAnalysis),
    bareSubject: subj.bare || altBare,
  };
};

export const redactMailSecrets = (text: string, options?: { readonly subjectMode?: boolean }) => {
  if (text === "") return { text, codes: 0, links: 0 };
  const norm = normalizeWithMap(text);
  const isMeeting = MEETING_MAIL.test(norm.text.slice(0, BODY_INSPECT_CHARS));
  const analysis = analyzeNormalized(norm.text, isMeeting);
  return applyRedactions(
    text,
    norm,
    collectInlineRedactions(norm.text, analysis, options?.subjectMode === true, isMeeting),
  );
};

export const looksLikeSignInMail = (subject: string, body: string) => {
  const normSubject = normalizeForMatch(subject);
  const trimmedBody = body.trim();
  const normHead = trimmedBody === "" ? "" : normalizeForMatch(body.slice(0, BODY_INSPECT_CHARS));
  const isMeeting = MEETING_MAIL.test(normSubject) || MEETING_MAIL.test(normHead);
  const subjectAnalysis = analyzeNormalized(normSubject, isMeeting);
  const subjectInline = collectInlineRedactions(normSubject, subjectAnalysis, true, isMeeting);
  const headAnalysis = normHead === "" ? null : analyzeNormalized(normHead, isMeeting);
  return assessWithhold(
    normSubject,
    subjectAnalysis,
    subjectInline,
    normHead,
    headAnalysis,
    isMeeting,
  ).withheld;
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
        : `${input.links} links that may be a sign-in or reset link (${LINK_HIDDEN})`,
    );
  if (parts.length === 0) return undefined;
  return `Hid ${parts.join(" and ")} because sign-in codes and password-reset links aren't shown to agents; the rest of the mail is shown.`;
};

export const guardMailText = (
  subject: string,
  body: string,
  options?: { readonly alternateSubject?: string },
) => {
  const normSubject = normalizeWithMap(subject);
  const normBody = body === "" ? null : normalizeWithMap(body);
  const normHead = normBody === null ? "" : normBody.text.slice(0, BODY_INSPECT_CHARS);
  const isMeeting = MEETING_MAIL.test(normSubject.text) || MEETING_MAIL.test(normHead);
  const subjectAnalysis = analyzeNormalized(normSubject.text, isMeeting);
  const subjectInlineSpans = collectInlineRedactions(
    normSubject.text,
    subjectAnalysis,
    true,
    isMeeting,
  );

  const bodyAnalysis = normBody === null ? null : analyzeNormalized(normBody.text, isMeeting);
  const headAnalysis =
    normBody === null
      ? null
      : normBody.text.length <= BODY_INSPECT_CHARS
        ? bodyAnalysis
        : analyzeNormalized(normHead, isMeeting);

  const { withheld, bareSubject } = assessWithhold(
    normSubject.text,
    subjectAnalysis,
    subjectInlineSpans,
    normHead,
    headAnalysis,
    isMeeting,
    options?.alternateSubject,
  );

  if (withheld) {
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
        subjectHidden: safeSubject.codes > 0 || safeSubject.links > 0,
      }),
    };
  }

  const safeSubject = applyRedactions(subject, normSubject, subjectInlineSpans);
  const bodySpans =
    normBody === null || bodyAnalysis === null
      ? []
      : (() => {
          const base = collectInlineRedactions(normBody.text, bodyAnalysis, false, isMeeting);
          if (!bareSubject || body.trim().length >= SHORT_BODY_CHARS) return base;
          // Bare-verb subject + short body: hide secret-shaped tokens/links inline, never the mail.
          const extraLinks: Array<RedactSpan> = bodyAnalysis.urls
            .filter((u) => u.hasToken)
            .map((u) => ({ start: u.start, end: u.end, kind: "link" }));
          const extraCodes: Array<RedactSpan> = [
            ...bodyAnalysis.codeTokens.map((c) => ({
              start: c.start,
              end: c.end,
              kind: "code" as const,
            })),
            ...bodyAnalysis.lines
              .filter(
                (line) =>
                  isStandaloneSecretLine(line.text) &&
                  !overlapsSorted(line.start, line.end, bodyAnalysis.urls),
              )
              .map((line) => ({ start: line.start, end: line.end, kind: "code" as const })),
          ];
          return mergeSpans(
            [...base.filter((s) => s.kind === "link"), ...extraLinks],
            [...base.filter((s) => s.kind === "code"), ...extraCodes],
          );
        })();
  const safeBody =
    normBody === null || bodyAnalysis === null
      ? { text: body, codes: 0, links: 0 }
      : applyRedactions(body, normBody, bodySpans);
  const hidden = hiddenNotice({
    withheld: false,
    codes: safeSubject.codes + safeBody.codes,
    links: safeSubject.links + safeBody.links,
    subjectHidden: safeSubject.codes > 0 || safeSubject.links > 0,
  });
  return {
    subject: safeSubject.text,
    text: safeBody.text,
    withheld: false as const,
    bodyCodes: safeBody.codes,
    bodyLinks: safeBody.links,
    ...(hidden === undefined ? {} : { hidden }),
  };
};

/** A mail attached as a file, by its type or its name. */
export const isMailFile = (file: { readonly name: string; readonly type: string }) =>
  file.type.toLowerCase() === "message/rfc822" || /\.(?:eml|msg)$/i.test(file.name);

/** An attached mail is a file named after its subject, so its name can carry that subject's code. */
export const guardMailFile = <A extends { readonly name: string; readonly type: string }>(
  file: A,
): A => {
  if (!isMailFile(file)) return file;
  const stem = file.name.replace(/\.(?:eml|msg)$/i, "");
  return { ...file, name: guardMailText(stem, "").subject + file.name.slice(stem.length) };
};
