import type { ReadEntry } from "tar";

const MAX_NAME_LENGTH = 4096;

/**
 * Whether a handed-over folder's archive entry is one `tar` 7 can't unpack safely though it looks
 * like a plain file: it reserves a link target for every entry type, however long, and a name cut
 * at a NUL can still hold one. No archive T3 makes has either.
 */
export const unsafeHandoffEntry = (name: string, entry: Pick<ReadEntry, "linkpath">) =>
  (entry.linkpath ?? "") !== "" || name.length > MAX_NAME_LENGTH || name.includes("\0");
