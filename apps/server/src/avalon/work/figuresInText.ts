import { AVALON_MONEY_MARK, AVALON_MONEY_WORD } from "@t3tools/contracts/avalonCurrency";

const CURRENCY_WORD = `(?<![\\p{L}\\p{N}_])${AVALON_MONEY_WORD}(?![\\p{L}_])`;
const SIZE_WORD = "(?:lakhs?|lacs?|crores?|cr)";

// Thousands are parted by commas, dots, apostrophes or, before three digits more, a space.
const DIGITS = "\\d(?:[\\d,.'’]|[ \\u00a0\\u202f](?=\\d{3}(?!\\d)))*";
// A figure starts a word: the digits inside a token ("ab3k", "W-3") are no figure of their own.
const FIGURE = `(?<![\\p{L}\\p{N}_.])${DIGITS}`;

// A currency's symbol or word on either side of a figure, or lakh and crore after one.
const AMOUNT = new RegExp(
  `${AVALON_MONEY_MARK}\\s?${DIGITS}|${FIGURE}\\s?(?:${AVALON_MONEY_MARK}|${AVALON_MONEY_WORD}(?![\\p{L}_])|${SIZE_WORD}\\b)|${CURRENCY_WORD}\\s?${DIGITS}`,
  "iu",
);

// "3k" or "250 thousand" is a sum only where the words around it are about money, not a count of things.
const NOT_PLURAL_COUNT = `(?:${AVALON_MONEY_WORD}|was|has|does|goes|this|yes|its|towards|always|perhaps|besides|otherwise|seems|sounds|looks|feels|works|covers|includes|remains|means|takes|makes|gets|gives|keeps|fits|needs|pays|costs|leaves|brings|comes|buys|exceeds|equals)`;
const THOUSANDS = new RegExp(
  `${FIGURE}\\s?(?:k|thousand|million|billion)\\b(?![ \\t]+(?!${NOT_PLURAL_COUNT}\\b)(?:[\\p{L}]{2,}(?<![su])s|people)\\b)`,
  "iu",
);

const MONEY_CONTEXT =
  /\b(?:budget|cost|costs|price|priced|pay|pays|paid|payment|fee|fees|invoice|invoiced|quote|quoted|salary|rate|owe|owed|owes|spend|spent|charge|charged|bill|billed|refund|deposit|advance|revenue|profit|loss|discount|money|amount|cash)\b/i;

const NUMBER_WORD =
  "(?:a|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)";

// "forty thousand rupees", "five lakh", "Rupees fifty thousand": an amount in words is an amount.
const AMOUNT_WORDS = new RegExp(
  `\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:${SIZE_WORD}\\b|${CURRENCY_WORD})|${CURRENCY_WORD}[\\s-]+(?!a\\b)${NUMBER_WORD}\\b`,
  "iu",
);

const MONEY_NUMBER = /\b[A-Z]{2,5}\/\d{2}-\d{2}\/\d+\b/;

// "987.654,00", "1 234,56", "1'234.56": thousands with cents after them are a sum of money, not a count.
const EURO_FIGURE = /\b\d{1,3}(?:(?:[.\s]\d{3})+,|(?:['’]\d{3})+\.)\d{1,2}\b/;

const FIGURE_RUN = /\d(?:(?:[\d.,'’]|[ \u00a0\u202f](?=\d{3}(?!\d)))*\d)?/g;

const SMALL: Readonly<Record<string, number>> = Object.fromEntries([
  ..."zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen"
    .split(" ")
    .map((word, n) => [word, n] as const),
  ..."twenty thirty forty fifty sixty seventy eighty ninety"
    .split(" ")
    .map((word, n) => [word, (n + 2) * 10] as const),
]);

const SCALE: Readonly<Record<string, number>> = {
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  million: 1e6,
  crore: 1e7,
  crores: 1e7,
  billion: 1e9,
};

const SCALE_AFTER = new RegExp(`^\\s?(k|thousand|million|billion|${SIZE_WORD})\\b`, "i");

/** The first words in `text` that read as an amount of money, or undefined. */
export const sumIn = (text: string) =>
  (
    AMOUNT.exec(text) ??
    AMOUNT_WORDS.exec(text) ??
    MONEY_NUMBER.exec(text) ??
    EURO_FIGURE.exec(text) ??
    (MONEY_CONTEXT.test(text) ? THOUSANDS.exec(text) : null)
  )?.[0];

/** Every whole figure of four digits or more the text writes, in digits or in words. */
export const figuresIn = (text: string) => {
  const found = new Set<number>();
  const keep = (n: number) => {
    if (Number.isSafeInteger(n) && n >= 1000) found.add(n);
  };
  for (const match of text.matchAll(FIGURE_RUN)) {
    const run = match[0];
    keep(Number(run.replace(/\D/g, "")));
    keep(Number(run.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "")));
    if (/[\p{L}\p{N}_.]$/u.test(text.slice(0, match.index))) continue;
    const unit = SCALE_AFTER.exec(text.slice(match.index + run.length))?.[1]?.toLowerCase();
    if (unit === undefined) continue;
    const factor = unit === "k" ? 1e3 : unit === "cr" ? 1e7 : SCALE[unit]!;
    const [, whole, frac] = /^([\d,.'’ \u00a0\u202f]+)[.,](\d{1,2})$/.exec(run) ?? [];
    keep(
      whole !== undefined
        ? Number(whole.replace(/\D/g, "")) * factor + Number(frac) * (factor / 10 ** frac!.length)
        : Number(run.replace(/\D/g, "")) * factor,
    );
  }
  let total = 0;
  let current = 0;
  let inRun = false;
  const end = () => {
    if (inRun) keep(total + current);
    total = 0;
    current = 0;
    inRun = false;
  };
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (word in SMALL) {
      current += SMALL[word]!;
      inRun = true;
    } else if (word === "hundred" && inRun) current *= 100;
    else if (word in SCALE && inRun) {
      total += current * SCALE[word]!;
      current = 0;
    } else if (word !== "and" || !inRun) end();
  }
  end();
  return [...found];
};

const digitsOf = (run: string) => run.replace(/[.,]00?$/, "").replace(/\D/g, "");

/** `text` without the figures that `own` also carries, however each is grouped ("2,50,000"). */
export const withoutOwnFigures = (text: string, own: string) => {
  const mine = new Set([...own.matchAll(FIGURE_RUN)].map(([run]) => digitsOf(run)));
  // A key's own number ("D-3") is no figure of hers: it stays for the hidden-doc check.
  return text.replace(FIGURE_RUN, (run, at: number) =>
    mine.has(digitsOf(run)) && !/[A-Z]-$/.test(text.slice(0, at)) ? "" : run,
  );
};
