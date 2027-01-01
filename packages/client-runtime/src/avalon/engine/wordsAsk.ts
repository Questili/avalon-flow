import type {
  AvalonEngineAdjustPreview,
  AvalonEngineAdjustRename,
  AvalonEngineAdjustWords,
} from "@t3tools/contracts/avalonEngineAdjust";
import { msg, type M } from "gt-i18n";
import { useState } from "react";

const WHAT = {
  kind: msg({ context: "what the records of a Space are called" })`Name`,
  stage: msg({ context: "a step a record stands at" })`Stage`,
  choice: msg({ context: "one of the options of a field" })`Choice`,
  field: msg({ context: "a detail a record holds" })`Field`,
  button: msg({ context: "what a button says" })`Button`,
} as const;

/** The question before words people read on their records change, said alike on web and phone. */
export const AVALON_WORDS_ASK_COPY = {
  now: msg({ context: "over the word as it is today" })`Now`,
  next: msg({ context: "over the word it changes to" })`New`,
  goOn: msg({ context: "button, changes names that everyone reads" })`Change for everyone`,
  cancel: msg("Cancel"),
  badge: msg("Changes names on your records"),
};

const countSays = (m: M, { records, things, from, to }: AvalonEngineAdjustRename) =>
  records === 0
    ? null
    : m(msg`${{ records }} ${{ things }} will say ${{ to }} instead of ${{ from }}.`);

export const avalonWordsAskSays = (m: M, { renames, moved }: AvalonEngineAdjustWords) => {
  const [only] = renames;
  return {
    title:
      renames.length === 1 && only !== undefined
        ? m(msg`Change “${{ from: only.from }}” to “${{ to: only.to }}”?`)
        : m(msg("Change these names?")),
    /** Each in its own line, since the same word then means another thing. */
    moved: moved.map(({ name, other }) =>
      other === undefined
        ? m(msg`“${{ name }}” was the name of something else until now.`)
        : m(
            msg`“${{ name }}” and “${{ other }}” change places. Each now means what the other did.`,
          ),
    ),
    rows: renames.map((one) => ({
      id: one.id,
      what: m(WHAT[one.what]),
      from: one.from,
      to: one.to,
      says: countSays(m, one),
    })),
  };
};

/**
 * Save, with a question in between where it changes words in use. The yes is for the words shown and
 * the version they were shown on: once another version is live the question is gone, and Save asks anew.
 */
export function useAvalonWordsAsk(input: {
  readonly version: number;
  readonly preview: Pick<AvalonEngineAdjustPreview, "words"> | null;
  readonly send: (renamed: ReadonlyArray<string>) => Promise<boolean>;
  /** Asks the host again what the edits would do, as a refusal can mean more records read a word. */
  readonly again: () => void;
}) {
  const { version, preview, send, again } = input;
  const [asked, setAsked] = useState<{
    readonly version: number;
    readonly words: AvalonEngineAdjustWords;
  } | null>(null);
  const words = asked?.version === version ? asked.words : null;
  return {
    /** What to ask about now, or null. */
    words,
    save: () => {
      const changes = preview?.words;
      if (changes === undefined || changes.renames.length === 0)
        // Refused, a record may have come to show a word since: the next Save then asks.
        void send([]).then((done) => {
          if (!done) again();
        });
      else setAsked({ version, words: changes });
    },
    cancel: () => setAsked(null),
    goOn: async () => {
      if (words === null) return;
      const done = await send(words.renames.map((one) => one.id));
      setAsked(null);
      if (!done) again();
    },
  };
}
