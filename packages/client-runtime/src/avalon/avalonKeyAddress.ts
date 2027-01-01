import { msg } from "gt-i18n";

/** The server a form's key goes with, and whether the key was cleared and Connect hasn't said so. */
export interface AvalonKeyAddress {
  readonly server: string | null;
  readonly cleared: boolean;
}

export const AVALON_KEY_CLEARED = msg(
  "The key was cleared because the address changed. If this address needs a key, enter it now.",
);

/**
 * An address's scheme, host and port, or null while it isn't an address. Without a scheme it is
 * read as `https://`: `localhost:11434` would otherwise parse as a scheme of its own.
 */
function serverOf(url: string): string | null {
  const typed = url.trim();
  const text = /^(https?:|[a-z][a-z\d+.-]*:\/\/)/i.test(typed) ? typed : `https://${typed}`;
  if (!URL.canParse(text)) return null;
  const { protocol, host } = new URL(text);
  return host === "" ? null : `${protocol}//${host}`;
}

export const avalonKeyAddress = (url = ""): AvalonKeyAddress => ({
  server: serverOf(url),
  cleared: false,
});

/**
 * Once the person leaves the address or presses Connect, never per letter: an address typed by
 * hand passes through other servers on the way. `cleared` with a key still there means clear it.
 */
export function avalonKeyAddressLeft(
  at: AvalonKeyAddress,
  url: string,
  hasKey: boolean,
): AvalonKeyAddress {
  const server = serverOf(url);
  if (server === null || server === at.server)
    return at.cleared && hasKey ? { ...at, cleared: false } : at;
  return { server, cleared: hasKey ? at.server !== null : at.cleared };
}
