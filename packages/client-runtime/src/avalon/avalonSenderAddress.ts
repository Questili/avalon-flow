/**
 * The address in pieces that each end after an `@` or a `.`, so a client breaks a long one only
 * there (never inside a domain label, which reads as a different domain) and never cuts it.
 */
export function avalonSenderAddressSegments(
  address: string,
): ReadonlyArray<{ readonly text: string; readonly start: number; readonly domain: boolean }> {
  const at = address.lastIndexOf("@");
  return [...address.matchAll(/[^@.]*[@.]|[^@.]+$/g)].map(({ 0: text, index: start }) => ({
    text,
    start,
    domain: start > at,
  }));
}

/**
 * A sentence with an address in it, in pieces a client lays out one beside the other: each word with
 * its space, and the address cut as `avalonSenderAddressSegments` cuts it. Null with no address.
 */
export function avalonAddressSentencePieces(text: string): ReadonlyArray<string> | null {
  if (!text.includes("@")) return null;
  return (text.match(/\S+\s*/g) ?? []).flatMap((word) => {
    if (!word.includes("@")) return [word];
    const segments = avalonSenderAddressSegments(word).map((segment) => segment.text);
    return segments.length === 0 ? [word] : segments;
  });
}
