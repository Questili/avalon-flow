import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";

import { normalizeAttachmentRelativePath } from "../../attachmentPaths.ts";

export const AVALON_ATTACHMENT_ID_PREFIX = STORED_ID.attachmentDash;

/** Kept files (`keptFiles.ts`) are stored and matched by this key, whatever case an id comes in. */
export const keptFileId = (id: string) => id.toLowerCase();

/** Matched on the name the file is found by, so case and `./` tricks name the same file. */
export function isAvalonAttachmentId(attachmentId: string): boolean {
  const normalized = normalizeAttachmentRelativePath(attachmentId)?.toLowerCase();
  return normalized?.startsWith(AVALON_ATTACHMENT_ID_PREFIX) ?? false;
}

export const checkReservedAttachments = Effect.fn("AttachmentClaims.refuseAvalonAttachments")(
  function* <E>(attachments: readonly ChatAttachment[], refuse: () => Effect.Effect<never, E>) {
    if (attachments.some(({ id }) => isAvalonAttachmentId(id))) return yield* refuse();
  },
);

export const commandAttachments = (command: OrchestrationV2Command) => [
  ...("attachments" in command ? (command.attachments ?? []) : []),
  ...("attachmentsByQuestionId" in command
    ? Object.values(command.attachmentsByQuestionId ?? {}).flat()
    : []),
];
