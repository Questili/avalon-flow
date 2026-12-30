import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";

/**
 * Whether a session may upload attachments: one that operates threads, or an Avalon teammate's
 * chat-only session, which its host lets ask for upload URLs.
 */
export const mayUploadAttachments = (hasScope: (scope: AuthEnvironmentScope) => boolean) =>
  hasScope(AuthOrchestrationOperateScope) || hasScope(AuthAvalonChatScope);

/**
 * Whether the host lets this session look up an upload by its id. An Avalon teammate's chat-only
 * session may not, so its client keeps its own finished upload, as the web's Avalon composer does,
 * and the host's claim at send checks it is still this session's.
 */
export const mayCheckUploads = (hasScope: (scope: AuthEnvironmentScope) => boolean) =>
  hasScope(AuthOrchestrationReadScope);
