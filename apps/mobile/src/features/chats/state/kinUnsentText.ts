/**
 * What the chat's field holds past a send whose clearing it dropped (Android drops a value set
 * while it holds newer keys): the words typed after it. The sent words alone are typing anew.
 */
export function kinUnsentText(text: string, sent: string | null): string {
  return sent !== null && text.length > sent.length && text.startsWith(sent)
    ? text.slice(sent.length)
    : text;
}
