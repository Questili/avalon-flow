const CURRENCY_WORD = "(?:rupees?|dollars?|euros?|pounds?|bucks|rs\\.?|inr|usd|eur|gbp)";

// A figure starts a word: the digits inside a token ("ab3k", "W-3") are no figure of their own.
const FIGURE = "(?<![\\p{L}\\p{N}_.])\\d[\\d,.]*";

// A currency's symbol or word on either side of a figure, or lakh and crore after one.
const AMOUNT = new RegExp(
  `[₹$€£]\\s?\\d[\\d,.]*|${FIGURE}\\s?[₹$€£]|\\b${CURRENCY_WORD}\\s?\\d[\\d,.]*|${FIGURE}\\s?(?:lakhs?|lacs?|crores?|cr|${CURRENCY_WORD})\\b`,
  "iu",
);

// "3k" is a sum only where the words around it are about money: "3k followers" is a count.
const THOUSANDS = new RegExp(`${FIGURE}\\s?k\\b`, "iu");

const MONEY_CONTEXT =
  /\b(?:rupees?|dollars?|euros?|pounds?|bucks|inr|usd|eur|gbp|budget|cost|costs|price|priced|pay|pays|paid|payment|fee|fees|invoice|invoiced|quote|quoted|salary|rate|owe|owed|owes|spend|spent|charge|charged|bill|billed|refund|deposit|advance|revenue|profit|loss|discount|money|amount|cash)\b/i;

const NUMBER_WORD =
  "(?:a|half|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)";

// "forty thousand rupees", "five lakh", "Rupees fifty thousand": an amount in words is an amount.
const AMOUNT_WORDS = new RegExp(
  `\\b${NUMBER_WORD}(?:[\\s-]+(?:and[\\s-]+)?${NUMBER_WORD})*[\\s-]+(?:lakhs?|lacs?|crores?|${CURRENCY_WORD})\\b|\\b${CURRENCY_WORD}[\\s-]+(?!a\\b)${NUMBER_WORD}\\b`,
  "i",
);

const MONEY_NUMBER = /\b[A-Z]{2,5}\/\d{2}-\d{2}\/\d+\b/;

// "987.654,00": thousands by dots and a decimal comma is a sum of money, not a count.
const EURO_FIGURE = /\b\d{1,3}(?:\.\d{3})+,\d{1,2}\b/;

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
  for (const [run] of text.matchAll(/\d(?:[\d.,'’]*\d)?/g)) {
    keep(Number(run.replace(/\D/g, "")));
    keep(Number(run.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "")));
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

const FIGURE_RUN = /\d(?:[\d.,'’]*\d)?/g;

const digitsOf = (run: string) => run.replace(/[.,]00?$/, "").replace(/\D/g, "");

/** `text` without the figures that `own` also carries, however each is grouped ("2,50,000"). */
export const withoutOwnFigures = (text: string, own: string) => {
  const mine = new Set([...own.matchAll(FIGURE_RUN)].map(([run]) => digitsOf(run)));
  // A key's own number ("D-3") is no figure of hers: it stays for the hidden-doc check.
  return text.replace(FIGURE_RUN, (run, at: number) =>
    mine.has(digitsOf(run)) && !/[A-Z]-$/.test(text.slice(0, at)) ? "" : run,
  );
};
