import { kinFailureText } from "@t3tools/client-runtime/kin/kinAnswers";
import { KIN_COMPANY } from "@t3tools/client-runtime/kin/kinCompanyProfile";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, KinExportLink } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import type { MessageResolver } from "../../../i18n/messages";

/**
 * Download everything: ask the host for the export link, then hand the zip on to be saved.
 * Null when it was handed on, else what to say: the host's refusal, or the web's own failure.
 */
export async function kinCompanyExportSave(input: {
  readonly ask: () => Promise<AsyncResult.AsyncResult<KinExportLink, unknown>>;
  readonly save: (link: KinExportLink) => Promise<string | null>;
  readonly resolve?: MessageResolver;
}): Promise<string | null> {
  const answer = await input.ask();
  if (!AsyncResult.isSuccess(answer))
    return kinFailureText(
      AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
      KIN_COMPANY.export.failed,
      undefined,
      input.resolve,
    );
  return (await input.save(answer.value)) === null ? null : KIN_COMPANY.export.failed;
}

/** The zip to the share sheet, as Files saves a file; loaded on use, as only a tap needs it. */
export async function kinCompanyExportShare(
  environmentId: EnvironmentId,
  link: KinExportLink,
  signal: AbortSignal,
) {
  const { kinFilesShare } = await import("./useKinFiles");
  return kinFilesShare({
    environmentId,
    path: link.url,
    file: { name: link.fileName, mimeType: "application/zip" },
    signal,
  });
}
