import {
  AuthKinChatScope,
  AuthOrchestrationOperateScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts";

/**
 * Whether a session may upload attachments: one that operates threads, or a Kin teammate's
 * chat-only session, which its host lets ask for upload URLs.
 */
export const mayUploadAttachments = (hasScope: (scope: AuthEnvironmentScope) => boolean) =>
  hasScope(AuthOrchestrationOperateScope) || hasScope(AuthKinChatScope);

/**
 * Whether a background upload queue should try a connected host's attachments now: once the
 * host has answered for the session. A refusal then fails the upload, so the composer says
 * "Retry or remove" instead of holding Send grey with no word.
 */
export const attachmentUploadDecided = (
  hasScope: (scope: AuthEnvironmentScope) => boolean,
  deniesScope: (scope: AuthEnvironmentScope) => boolean,
) =>
  mayUploadAttachments(hasScope) ||
  (deniesScope(AuthOrchestrationOperateScope) && deniesScope(AuthKinChatScope));
