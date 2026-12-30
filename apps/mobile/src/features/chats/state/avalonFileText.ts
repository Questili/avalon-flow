import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { File } from "expo-file-system";

import { avalonFilesFetchLocal } from "./useAvalonFiles";

/** How a file reads on its page: Markdown as a doc reads, other text as written, else not as words. */
export function avalonFileReadsAs(file: {
  readonly name: string;
  readonly mimeType: string;
}): "markdown" | "text" | null {
  const kind = filePreviewKind(file, { richDocuments: false });
  return kind === "markdown" || kind === "text" ? kind : null;
}

/** A file's words, read from a copy fetched to this phone; null when it couldn't be fetched. */
export async function avalonFileTextOf(
  environmentId: EnvironmentId,
  path: string,
  signal: AbortSignal,
): Promise<string | null> {
  const local = await avalonFilesFetchLocal(environmentId, path, signal);
  if (local === null) return null;
  try {
    return await new File(local.uri).text();
  } catch {
    return null;
  } finally {
    local.dispose();
  }
}
