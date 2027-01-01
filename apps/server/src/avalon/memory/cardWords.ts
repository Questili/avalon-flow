/**
 * Whose words a card's decision holds. The note carries the owner's trust for the option they
 * tapped and nothing else: the title says an agent asked, and what the agent argued on the card
 * is `asker_wrote`, apart from the note's own words, so no list, search or shared copy shows it.
 */

/** Opens the title of a card's decision: the question is the agent's, not the owner's. */
const ASKED = "An agent asked: ";
export const askedTitle = (question: string) => `${ASKED}${question}`;

interface CardNote {
  readonly kind: string;
  readonly title: string;
  readonly trust?: string | undefined;
  readonly links?: ReadonlyArray<string> | undefined;
  readonly asker_wrote?: string | undefined;
}

/** A decision saved by code from an owner's answer on a card: a single card link and their trust. */
export const isCardDecision = (head: Pick<CardNote, "kind" | "trust" | "links">) =>
  head.kind === "decision" &&
  head.trust === "owner" &&
  head.links?.length === 1 &&
  (head.links[0]?.startsWith("card:") ?? false);

const CHOICE = /^Chose “.*”\.(?=\r?\n|$)/u;

/**
 * A card's decision as it reads now. One saved before January 2027 kept the card's explanation in
 * its body and its question unlabelled; read, its choice stays the owner's and the rest goes to
 * the asker. Its stored file is left as it is.
 */
export const separateCardWords = <H extends CardNote>(note: {
  readonly frontMatter: H;
  readonly body: string;
}): { readonly frontMatter: H; readonly body: string } => {
  const { frontMatter: head, body } = note;
  if (!isCardDecision(head) || head.title.startsWith(ASKED)) return note;
  const choice = CHOICE.exec(body)?.[0];
  if (choice === undefined) return note;
  const rest = body.slice(choice.length).trim();
  return {
    frontMatter: {
      ...head,
      title: askedTitle(head.title),
      ...(rest === "" ? {} : { asker_wrote: rest }),
    },
    body: `${choice}\n`,
  };
};

/**
 * The same decision in the words it was first saved with. An owner who let the team know it then
 * authorised those, and the note as it reads now says less, so that still stands.
 */
export const asFirstSaved = <H extends CardNote>(item: {
  readonly head: H;
  readonly body: string;
}): { readonly head: H; readonly body: string } | undefined =>
  item.head.kind === "decision" && item.head.title.startsWith(ASKED)
    ? {
        head: { ...item.head, title: item.head.title.slice(ASKED.length) },
        body:
          item.head.asker_wrote === undefined
            ? item.body
            : `${item.body.trimEnd()}\n\n${item.head.asker_wrote}\n`,
      }
    : undefined;
