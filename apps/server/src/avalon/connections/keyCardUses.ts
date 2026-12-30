import type { AvalonPersonId } from "@t3tools/contracts/avalonChat";

export type KeyUse = {
  readonly kind: "connection_key";
  readonly label: string;
  readonly connectionId: string;
};
type Asked = {
  readonly use: KeyUse;
  readonly person: AvalonPersonId;
  readonly afterReading?: string;
};

// The card is drawn from T3's stream (`AvalonReplyBridge.secretCard`), which knows only its thread
// and label; this says what the value is for, and whose card it is, while `avalon_connection_key`
// waits on it.
const asked = new Map<string, Asked>();
const askedKey = (threadId: string, label: string) => `${threadId}\u0000${label}`;

export const askedFor = (threadId: string, label: string) => asked.get(askedKey(threadId, label));

/** Marks the card `label` on `threadId` as `person`'s, for `use`, until `release` runs, unless marked again since. */
export const markAsked = (
  threadId: string,
  label: string,
  use: KeyUse,
  person: AvalonPersonId,
  afterReading?: string,
) => {
  const key = askedKey(threadId, label);
  const entry: Asked = {
    use,
    person,
    ...(afterReading === undefined ? {} : { afterReading }),
  };
  asked.set(key, entry);
  return () => {
    if (asked.get(key) === entry) asked.delete(key);
  };
};
