// look.ts: how a company has one of its pages look. Options the page's own template reads, never words of theirs.
import * as Schema from "effect/Schema";

/** What every host draws: Typst's own, and the ones Avalon fetches (`gendocs/toolchain.ts`). */
const PAGE_FONTS = [
  "Libertinus Serif",
  "New Computer Modern",
  "Poppins",
  "Mukta",
  "DejaVu Sans Mono",
];

const option = <S extends Schema.Top>(schema: S, description: string) =>
  Schema.optional(schema).annotate({ description });

/** What a look may set. What it leaves out is as on the page without one. */
export const PrintLook = Schema.Struct({
  page: option(Schema.String, "Colours: #rrggbb."),
  text: Schema.optional(Schema.String),
  soft: option(Schema.String, "Labels."),
  accent: option(Schema.String, "Band and rules."),
  onAccent: option(Schema.String, "Text on it."),
  heading: option(Schema.String, "Font."),
  body: option(Schema.String, "Font."),
  top: option(Schema.Literals(["company", "heading"]), "heading: its name first, very large."),
  logoHeight: option(Schema.Int.check(Schema.isBetween({ minimum: 6, maximum: 40 })), "In mm."),
  logoRound: Schema.optional(Schema.Boolean),
  table: option(Schema.Literals(["line", "band"]), "Its head."),
  rowLines: Schema.optional(Schema.Boolean),
  foot: option(
    Schema.Literals(["table", "page"]),
    "Where totals go; page: at its foot, by how to pay.",
  ),
  bigTotal: Schema.optional(Schema.Boolean),
  footer: option(Schema.Literals(["lines", "logo"]), "logo: with a small one."),
  whole: option(Schema.Boolean, "Hide .00."),
});
export type PrintLook = typeof PrintLook.Type;

const PLAIN_FONT = "Libertinus Serif";
/** The doc a page's PDFs are filed as: `print:<n>:<record>:<page>`, `n` counting its deleted docs. */
export const PRINT_DOC = /^print:\d+:([^:]+:[^:]+):(.+)$/s;
/** What a filed page says of itself when its look couldn't be drawn; a mail's card asks for it. */
export const PLAIN_PAGE =
  "The plain page: its own look couldn't be drawn. Ask your agent to fix the look.";

const COLOURS = ["page", "text", "soft", "accent", "onAccent"] as const;
const WHITE = "#ffffff";
const INK = "#1f2933";
const SOFT = "#6b7280";
const RED = "#dc2626";

const channels = (hex: string) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
const lightness = (hex: string) => {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** How far apart two colours read, 1 to 21, as WCAG measures it. */
export const contrast = (a: string, b: string) => {
  const [dark, light] = [lightness(a), lightness(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
/** `share` of one colour over the other. */
const mix = (over: string, under: string, share: number) => {
  const from = channels(under);
  return `#${channels(over)
    .map((value, at) => Math.round(value * share + from[at]! * (1 - share)))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
};
/** The least of `over` that still reads this well on `under`. */
const faint = (over: string, under: string, ratio: number) => {
  for (let share = 0.04; share < 1; share += 0.02) {
    const made = mix(over, under, share);
    if (contrast(made, under) >= ratio) return made;
  }
  return over;
};
const readable = (first: ReadonlyArray<string>, on: string, ratio: number) =>
  first.find((one) => contrast(one, on) >= ratio) ??
  (contrast(WHITE, on) > contrast("#000000", on) ? WHITE : "#000000");

const isColour = (text: string | null | undefined): text is string =>
  /^#[0-9a-f]{6}$/i.test(text ?? "");
/** The colours a page is drawn in, with what the look leaves out worked out from what it sets. */
const coloursOf = (look: PrintLook, brand: string | null) => {
  const page = look.page ?? WHITE;
  const text = look.text ?? INK;
  const accent = look.accent ?? (isColour(brand) ? brand : text);
  return {
    page,
    text,
    accent,
    soft: look.soft ?? readable([SOFT, mix(text, page, 0.7)], page, 4),
    // The company's own colour can change after the look was agreed to, so this is asked again.
    onAccent: readable([look.onAccent ?? page, page, text], accent, 4.5),
  };
};

/** Why these options can't be used, for the agent that chose them. */
export const lookRefusal = (look: PrintLook, brand: string | null): string | undefined => {
  const odd = COLOURS.find((name) => look[name] !== undefined && !isColour(look[name]));
  if (odd !== undefined) return `${odd} is ${look[odd]}, and a colour is written like #1f2933`;
  const strange = [look.heading, look.body].find(
    (font) => font !== undefined && !PAGE_FONTS.includes(font),
  );
  if (strange !== undefined)
    return `there is no font ${strange} here. There is: ${PAGE_FONTS.join(", ")}`;
  const { page, text, soft, accent } = coloursOf(look, brand);
  const pairs = [
    ["text", text, "page", page, 4.5],
    ["onAccent", look.onAccent ?? null, "accent", accent, 4.5],
    ["soft", soft, "page", page, 3],
  ] as const;
  for (const [name, over, on, under, least] of pairs) {
    if (over === null || contrast(over, under) >= least) continue;
    return `${name} ${over} can't be read on ${on} ${under}: their contrast is ${contrast(over, under).toFixed(1)} to 1, and it takes ${least}. Set one of them further from the other`;
  }
  return undefined;
};

/** Every option the template reads, none left out. */
export const styleOf = (look: PrintLook, brand: string | null) => {
  const colours = coloursOf(look, brand);
  const { page, text, accent } = colours;
  return {
    ...colours,
    /** Rules between rows, and the accent where it is words or a thin line on the page. */
    line: faint(text, page, 1.35),
    mark: readable([accent, text], page, 3),
    warn: readable([RED, "#f87171", "#fecaca", text], page, 4.5),
    stamp: readable([faint(RED, page, 1.3), faint("#ff9d9d", page, 1.3)], page, 1.3),
    heading: look.heading ?? look.body ?? PLAIN_FONT,
    body: look.body ?? PLAIN_FONT,
    top: look.top ?? "company",
    logoHeight: look.logoHeight ?? (look.top === "heading" ? 22 : 14),
    logoRound: look.logoRound ?? false,
    table: look.table ?? "line",
    rowLines: look.rowLines ?? true,
    foot: look.foot ?? "table",
    bigTotal: look.bigTotal ?? false,
    footer: look.footer ?? "lines",
  };
};
export type PrintStyle = ReturnType<typeof styleOf>;
