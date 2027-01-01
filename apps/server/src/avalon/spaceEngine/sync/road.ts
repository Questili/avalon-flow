/** How the log names what a connected service said: when it took a kind over, and ever since. */
type Road = "sync" | "sync-first" | "sync-away" | "sync-back";
export const syncVia = (road: Road, syncId: string, label: string) => `${road}:${syncId}:${label}`;

/** What the service was called then. Undefined for any other road. */
export const syncLabel = (via: string) =>
  /^sync(?:-first|-away|-back)?:[^:]*:(.*)$/s.exec(via)?.[1];
/** A record its service lists again, or one that was put away for it: it may change no field. */
export const isSyncBack = (via: string) => via.startsWith("sync-back:");
