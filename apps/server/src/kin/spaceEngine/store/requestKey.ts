/** What runs once for the company, whoever's tap it was. */
const ONCE = new Set(["card", "adjust"]);
const written = (parts: ReadonlyArray<string>) => JSON.stringify(parts);

/**
 * What a request is kept under: where it came from, whose it is and the id it was sent with. So an
 * id somebody's app sends is never one the server made, nor another person's.
 */
export const requestKey = (who: string, via: string, id: string) => {
  const [source = ""] = via.split(":");
  return written([source, ONCE.has(source) ? "" : who, id]);
};
