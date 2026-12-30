import {
  avalonComposerDraftKey,
  avalonDraftKey as sharedAvalonDraftKey,
} from "@t3tools/client-runtime/avalon/avalonDraft";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

/** Every Avalon host uses the same org id, so the environment keeps two hosts' drafts apart. */
export const avalonDraftKey = (environmentId: EnvironmentId, orgId: string, chatId: string) =>
  avalonComposerDraftKey(sharedAvalonDraftKey(environmentId, orgId, chatId));
