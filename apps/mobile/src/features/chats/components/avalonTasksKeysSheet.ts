import {
  AVALON_TASKS_KEY_REACH_LABELS,
  avalonTasksKeyMade,
} from "@t3tools/client-runtime/avalon/avalonTasksKeys";
import type { AvalonTasksKeysIssueResult } from "@t3tools/contracts/avalonTasksKey";

/**
 * Pure presentation and dismissal state for the coding-agent key creation sheet.
 * Always keeps a newly minted secret visible even when no host address is available,
 * and blocks dismissal until the secret has been copied or explicitly confirmed.
 */
export function avalonTasksKeySheetView(input: {
  readonly made: AvalonTasksKeysIssueResult | null;
  readonly httpBaseUrl: string | null;
  readonly copiedSecret: boolean;
  readonly busy: boolean;
}) {
  const { made, httpBaseUrl, copiedSecret, busy } = input;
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
  const unsavedSecret = made !== null && !copiedSecret;
  return {
    panel,
    secret: made?.secret ?? null,
    reachLabel:
      made === null ? null : AVALON_TASKS_KEY_REACH_LABELS[made.key.reach ?? "everything"],
    unsavedSecret,
    dismissDisabled: busy || unsavedSecret,
    confirmClose: unsavedSecret,
  };
}
