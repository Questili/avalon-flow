import { useEffect, useState } from "react";
import { Platform } from "react-native";

import { kinSharedFileHold, kinSharedFileSystemCopy } from "./kinSharedFile";

/** iOS copies a file opened in Kin into an Inbox (tmp/<bundle>-Inbox, once Documents/Inbox). */
export async function systemInboxes(): Promise<ReadonlyArray<string>> {
  if (Platform.OS !== "ios") return [];
  const [{ Paths }, { applicationId }] = await Promise.all([
    import("expo-file-system"),
    import("expo-application"),
  ]);
  const documents = Paths.document.uri.replace(/\/$/, "");
  const tmp = documents.replace(/Documents$/, "tmp");
  return [`${documents}/Inbox`, ...(applicationId ? [`${tmp}/${applicationId}-Inbox`] : [])];
}

/** Removes the system's copy of a shared file once it is saved, staged, imported or left. */
export async function forgetKinSharedFile(uri: string): Promise<void> {
  try {
    if (!kinSharedFileSystemCopy(uri, await systemInboxes())) return;
    const { File } = await import("expo-file-system");
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch (cause) {
    console.warn("Removing a file shared into Kin failed", cause);
  }
}

/** Holds a shared file while a screen has it; the answer marks it handed on to another screen. */
export function useKinSharedFileHold(uri: string | null): () => void {
  const [hold] = useState(() => kinSharedFileHold(uri, forgetKinSharedFile));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the system's copy of a shared file goes when its screen closes without handing it on
  useEffect(() => hold.leave, [hold]);
  return hold.handOn;
}
