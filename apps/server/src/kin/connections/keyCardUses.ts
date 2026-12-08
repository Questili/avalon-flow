export type KeyUse = {
  readonly kind: "connection_key";
  readonly label: string;
  readonly connectionId: string;
};

// The card is drawn from T3's stream (`KinReplyBridge.secretCard`), which knows only its thread
// and label; this says what the value will be used for while `kin_connection_key` waits on it.
const asked = new Map<string, KeyUse>();
const askedKey = (threadId: string, label: string) => `${threadId}\u0000${label}`;

export const askedUse = (threadId: string, label: string) => asked.get(askedKey(threadId, label));

/** Marks the card `label` on `threadId` as for `use` until `release` runs, unless marked again since. */
export const markAsked = (threadId: string, label: string, use: KeyUse) => {
  const key = askedKey(threadId, label);
  const entry = { ...use };
  asked.set(key, entry);
  return () => {
    if (asked.get(key) === entry) asked.delete(key);
  };
};
