import {
  AVALON_TASKS_KEY_REACH_LABELS,
  avalonTasksKeyMade,
} from "@t3tools/client-runtime/avalon/avalonTasksKeys";
import type { AvalonTasksKeysIssueResult } from "@t3tools/contracts/avalonTasksKey";

/**
 * What the coding-agent key sheet shows. A newly minted secret stays visible even when no host
 * address is available.
 */
export function avalonTasksKeySheetView(input: {
  readonly made: AvalonTasksKeysIssueResult | null;
  readonly httpBaseUrl: string | null;
  readonly copiedSecret: boolean;
}) {
  const { made, httpBaseUrl, copiedSecret } = input;
  const addressBase = made === null ? null : (made.origin ?? httpBaseUrl);
  const panel =
    made === null || addressBase === null
      ? null
      : avalonTasksKeyMade({
          key: made.key,
          secret: made.secret,
          origin: made.origin,
          httpBaseUrl: addressBase,
          device: "phone",
        });
  return {
    panel,
    secret: made?.secret ?? null,
    reachLabel:
      made === null ? null : AVALON_TASKS_KEY_REACH_LABELS[made.key.reach ?? "everything"],
    unsavedSecret: made !== null && !copiedSecret,
  };
}
