/** What the last send took from the chat's box, and when. */
export interface KinSentWords {
  readonly text: string;
  readonly at: number;
}

/** How soon after a send Android's field still reports the words whose clearing it dropped. */
export const KIN_SENT_CLEAR_MS = 500;

/**
 * What the chat's field holds past a send whose clearing it dropped: the words typed after it.
 * Only Android's field drops a clearing, and only in the next key just after the send; later, or
 * on iOS, text that starts with the sent words (a pasted or suggested word) is typing anew.
 */
export function kinUnsentText(
  text: string,
  sent: KinSentWords | null,
  now: number,
  android: boolean,
): string {
  if (!android || sent === null || now - sent.at >= KIN_SENT_CLEAR_MS) return text;
  return text.length > sent.text.length && text.startsWith(sent.text)
    ? text.slice(sent.text.length)
    : text;
}

/** The words a send just took from the box, stamped now. */
export const kinSentWords = (text: string): KinSentWords => ({ text, at: performance.now() });

/** `kinUnsentText` as of now. */
export const kinUnsentTextNow = (text: string, sent: KinSentWords | null, android: boolean) =>
  kinUnsentText(text, sent, performance.now(), android);
