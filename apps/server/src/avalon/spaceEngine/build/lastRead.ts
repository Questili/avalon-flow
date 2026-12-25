/** Enough for a company's Spaces and their drafts; a text no longer asked for makes room. */
const MOST = 48;

/**
 * Remembers what was made of the texts asked for last. A draft comes out of the database as a new
 * string each time, and a long one takes longer to read than all else done with it.
 */
export const lastRead = <A>() => {
  const held = new Map<string, A>();
  return (key: string, make: () => A, isKept: (made: A) => boolean = () => true): A => {
    const had = held.get(key);
    const one = had ?? make();
    held.delete(key);
    if (had !== undefined || isKept(one)) held.set(key, one);
    if (held.size > MOST) held.delete(held.keys().next().value!);
    return one;
  };
};
