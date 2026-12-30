import { avalonFailureText } from "@t3tools/client-runtime/avalon/avalonAnswers";
import { AVALON_COMPANY } from "@t3tools/client-runtime/avalon/avalonCompanyProfile";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { AvalonExportLink } from "@t3tools/contracts/avalonFinance";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { MessageResolver } from "../../../i18n/messages";

/**
 * Download everything: ask the host for the export link, then hand the zip on to be saved.
 * Null when it was handed on, else what to say: the host's refusal, or the web's own failure.
 */
export async function avalonCompanyExportSave(input: {
  readonly ask: () => Promise<AsyncResult.AsyncResult<AvalonExportLink, unknown>>;
  readonly save: (link: AvalonExportLink) => Promise<string | null>;
  readonly resolve?: MessageResolver;
}): Promise<string | null> {
  const answer = await input.ask();
  if (!AsyncResult.isSuccess(answer))
    return avalonFailureText(
      AsyncResult.isFailure(answer) ? squashAtomCommandFailure(answer) : null,
      AVALON_COMPANY.export.failed,
      undefined,
      input.resolve,
    );
  return (await input.save(answer.value)) === null ? null : AVALON_COMPANY.export.failed;
}

/** The zip to the share sheet, as Files saves a file; loaded on use, as only a tap needs it. */
export async function avalonCompanyExportShare(
  environmentId: EnvironmentId,
  link: AvalonExportLink,
  signal: AbortSignal,
) {
  const { avalonFilesShare } = await import("./useAvalonFiles");
  return avalonFilesShare({
    environmentId,
    path: link.url,
    file: { name: link.fileName, mimeType: "application/zip" },
    signal,
  });
}
