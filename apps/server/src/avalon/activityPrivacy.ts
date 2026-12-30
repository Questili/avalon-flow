import { isAvalonLeadProjectId } from "@t3tools/contracts/avalonLead";
import { STORED_ID } from "@t3tools/contracts/avalonStoredIds";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2AppThreadLineage } from "@t3tools/contracts/orchestrationV2";
import * as Effect from "effect/Effect";
import { AvalonEnabled } from "./AvalonEnabled.ts";

export const isPrivateId = (id: ThreadId) =>
  id.startsWith(STORED_ID.prefix) ||
  id.startsWith(STORED_ID.shared) ||
  id.startsWith(STORED_ID.dream);

const isPrivateAvalonActivity = (
  id: ThreadId,
  thread?: { readonly projectId: ProjectId; readonly lineage: OrchestrationV2AppThreadLineage },
) =>
  isPrivateId(id) ||
  (thread !== undefined &&
    (isAvalonLeadProjectId(thread.projectId) ||
      thread.projectId.startsWith(STORED_ID.dream) ||
      isPrivateId(thread.lineage.rootThreadId) ||
      (thread.lineage.parentThreadId !== null && isPrivateId(thread.lineage.parentThreadId))));

export const activityPrivacy = Effect.map(AvalonEnabled, ({ enabled }) => ({
  hideUnknown: enabled,
  isPrivateThread: enabled ? isPrivateAvalonActivity : () => false,
}));
