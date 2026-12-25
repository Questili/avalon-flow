import type { AvalonGate } from "@t3tools/client-runtime/avalon/avalonAccess";
import {
  avalonBillFileRefusal,
  type AvalonBillReaderState,
} from "@t3tools/client-runtime/avalon/avalonBills";
import { msg } from "gt-react-native";

import type { AvalonSharedFile } from "./avalonSharedFile";

/** Why bills can't be scanned, wherever the phone would offer it. */
export const AVALON_BILL_SCAN = {
  refused: msg("Only an owner can scan bills."),
  offline: msg("You're offline. Bills can be scanned once you're back."),
  none: msg("Bills can't be scanned yet: there's no agent to read them."),
  failed: msg("Couldn't check who reads your bills"),
};

export type AvalonBillScanState<Lead> =
  | { readonly _tag: "loading" | "refused" | "offline" | "none" }
  | {
      readonly _tag: "failed";
      readonly cause: unknown;
      /** Which read to try again: whether this person may, or who reads bills. */
      readonly read: "access" | "reader";
      readonly retrying: boolean;
    }
  | { readonly _tag: "ready"; readonly reader: Lead };

/** Whether bills can be scanned here: this person may add them, and an agent is there to read them. */
export function avalonBillScanState<Lead>(input: {
  readonly gate: AvalonGate;
  readonly offline: boolean;
  readonly reader: AvalonBillReaderState<Lead>;
}): AvalonBillScanState<Lead> {
  const { gate, reader } = input;
  if (gate === "failed") return { _tag: "failed", cause: null, read: "access", retrying: false };
  if (gate !== null) return { _tag: gate };
  if (reader._tag === "failed") return { ...reader, read: "reader" };
  // Nothing is on its way while the host can't be reached.
  if (reader._tag === "loading" && input.offline) return { _tag: "offline" };
  return reader;
}

/**
 * What a share's choices say of Scan bills: nothing for a file that can't be a bill; for a photo or
 * PDF, why it isn't offered.
 */
export function avalonSharedScan<Scan extends AvalonBillScanState<unknown>>(
  files: ReadonlyArray<AvalonSharedFile>,
  scan: Scan,
): Scan | null {
  const bills = files.length > 0 && files.every((file) => avalonBillFileRefusal(file) === null);
  return bills ? scan : null;
}
