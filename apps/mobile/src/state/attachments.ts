import { mayUploadAttachments } from "@t3tools/client-runtime/avalon/avalonAttachmentAccess";
import { createAttachmentEnvironmentAtoms } from "@t3tools/client-runtime/state/attachments";
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type AuthEnvironmentScope,
  EnvironmentAuthorizationError,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import { msg } from "gt-react-native";
import { withI18nMessage } from "@t3tools/client-runtime/errors";

import { connectionAtomRuntime } from "../connection/runtime";
import { readEnvironmentScope } from "./session";

const denial = msg("This connection cannot change attachments.");

function requireAttachmentWriteAccess<W extends { readonly environmentId: EnvironmentId }, A, E>(
  command: AtomCommand<W, A, E>,
  allowAvalonChat = false,
): AtomCommand<W, A, E | EnvironmentAuthorizationError> {
  return {
    ...command,
    run: (registry, input) =>
      Effect.suspend((): Effect.Effect<A, E | EnvironmentAuthorizationError> => {
        const hasScope = (scope: AuthEnvironmentScope) =>
          readEnvironmentScope(input.environmentId, scope);
        return (
          allowAvalonChat ? mayUploadAttachments(hasScope) : hasScope(AuthOrchestrationOperateScope)
        )
          ? command.run(registry, input)
          : Effect.fail(
              withI18nMessage(
                new EnvironmentAuthorizationError({
                  message: denial,
                  requiredScope: AuthOrchestrationOperateScope,
                }),
                denial,
              ),
            );
      }),
  };
}

const commands = createAttachmentEnvironmentAtoms(connectionAtomRuntime);
export const attachmentEnvironment = {
  // An Avalon teammate's chat-only session may upload and drop its own pending uploads, as its host allows.
  createUploadUrl: requireAttachmentWriteAccess(commands.createUploadUrl, true),
  remove: requireAttachmentWriteAccess(commands.remove, true),
  checkHttpOrigin: commands.checkHttpOrigin,
};
