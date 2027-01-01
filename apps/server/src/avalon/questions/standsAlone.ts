import { decodeAvalonAskBlocks } from "@t3tools/contracts/avalonAsk";
import type { AvalonChoiceCardState } from "@t3tools/contracts/avalonChat";

/** The longest question a row on Home and a lock screen both show whole, with its answers. */
const QUESTION_MAX = 200;

/**
 * What a card may hold and still be only its question. A field not listed here, one added later
 * too, is something to read, so its card is answered where that is shown.
 */
const QUESTION_ALONE: ReadonlySet<string> = new Set<keyof AvalonChoiceCardState>([
  "question",
  "detail",
  "blocks",
  "askId",
  "addressedTo",
  "options",
  "untilAnswered",
  "toldTo",
  "answer",
]);

/**
 * Whether an open card is a question on its own, so an answer may stand where only the question is
 * shown: a row on Home, a notification, the lock screen. The one rule for all of them
 * (`avalon.asks.get` carries it to the clients). Nobody may approve what they weren't shown, so a
 * card with anything more to read, or whose answer does something, is answered on the whole card.
 */
export function avalonAskStandsAlone(
  card: AvalonChoiceCardState,
  beside: {
    /** Files on the card's message, which are not in the card. */
    readonly files: number;
    /** Whether a tap runs a sealed action: pays, sends, changes a record. */
    readonly acts: boolean;
  },
): boolean {
  if (beside.files > 0 || beside.acts || card.answer !== null) return false;
  if (card.question.length > QUESTION_MAX || (card.detail ?? "").trim() !== "") return false;
  if (Object.entries(card).some(([key, held]) => held !== undefined && !QUESTION_ALONE.has(key)))
    return false;
  if (card.options.some((option) => option.action !== undefined)) return false;
  if (card.blocks === undefined) return true;
  const blocks = decodeAvalonAskBlocks(card.blocks);
  return (
    blocks !== null &&
    blocks.show.length === 0 &&
    // "Something else" beside the answers hides nothing; a value to check or fill in does.
    blocks.ask.every((input) => input.type === "words") &&
    blocks.buttons.some((button) => button.does === "answer") &&
    blocks.buttons.every(
      (button) =>
        typeof button.does === "string" && button.line === undefined && button.protected !== true,
    )
  );
}
