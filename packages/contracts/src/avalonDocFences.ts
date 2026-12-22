/**
 * A doc's ```avalon_chart block holds the JSON `avalon_chart` takes; ```avalon_visual <title> a page.
 * Blocks written before the rename say `kin_`: what someone wrote is never rewritten.
 */
const AVALON_DOC_LANGUAGES = {
  avalon_chart: "chart",
  avalon_visual: "visual",
  kin_chart: "chart",
  kin_visual: "visual",
} as const;
/** A chat message's blocks: a doc's, and ```avalon_ui <title>, which a doc never draws. */
const AVALON_MESSAGE_LANGUAGES = {
  ...AVALON_DOC_LANGUAGES,
  avalon_ui: "ui",
  kin_ui: "ui",
} as const;

export interface AvalonDocBlock {
  readonly kind: "chart" | "visual";
  /** The words after the language: a visual's title. */
  readonly info: string;
  readonly content: string;
}

/** A block of a chat message: a doc's kinds and `ui`, the figure id of an agent's `avalon_ui`. */
export interface AvalonMessageBlock {
  readonly kind: AvalonDocBlock["kind"] | "ui";
  readonly info: string;
  readonly content: string;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

interface FoundBlock<B> {
  readonly block: B;
  /** The opening fence's line. */
  readonly from: number;
  /** The closing fence's line. */
  readonly to: number;
}

function scanFences<K extends string>(body: string, languages: Readonly<Record<string, K>>) {
  const found: Array<
    FoundBlock<{ readonly kind: K; readonly info: string; readonly content: string }>
  > = [];
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  let open: { fence: string; kind: K | null; info: string; from: number } | null = null;
  lines.forEach((line, index) => {
    const match = FENCE.exec(line);
    if (open !== null) {
      const fence = match?.[1];
      if (
        fence === undefined ||
        fence[0] !== open.fence[0] ||
        fence.length < open.fence.length ||
        match![2]!.trim() !== ""
      )
        return;
      if (open.kind !== null)
        found.push({
          block: {
            kind: open.kind,
            info: open.info,
            content: lines.slice(open.from + 1, index).join("\n"),
          },
          from: open.from,
          to: index,
        });
      open = null;
      return;
    }
    if (match === null) return;
    const fence = match[1]!;
    const rest = match[2]!.trim();
    // A backtick fence's info string has no backtick, as CommonMark has it.
    if (fence[0] === "`" && rest.includes("`")) return;
    const language = rest.split(/\s+/, 1)[0] ?? "";
    const kind = Object.hasOwn(languages, language) ? languages[language]! : null;
    open = { fence, kind, info: rest.slice(language.length).trim(), from: index };
  });
  return { lines, found };
}

export function scanAvalonDocFences(body: string): {
  readonly lines: ReadonlyArray<string>;
  readonly found: ReadonlyArray<FoundBlock<AvalonDocBlock>>;
} {
  return scanFences(body, AVALON_DOC_LANGUAGES);
}

/** As `scanAvalonDocFences`, for a chat message, whose `avalon_ui` blocks are figures too. */
export function scanAvalonMessageFences(body: string): {
  readonly lines: ReadonlyArray<string>;
  readonly found: ReadonlyArray<FoundBlock<AvalonMessageBlock>>;
} {
  return scanFences(body, AVALON_MESSAGE_LANGUAGES);
}
