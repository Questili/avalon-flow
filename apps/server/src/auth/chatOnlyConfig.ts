import { AssetCreateUrlInput } from "@t3tools/contracts/assets";
import type { AuthEnvironmentScope } from "@t3tools/contracts/auth";
import { AuthAvalonChatScope } from "@t3tools/contracts/avalonAuth";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { SecretRequestAnswerInput } from "@t3tools/contracts/secretRequest";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const isChatScope = (scope: AuthEnvironmentScope) => scope === AuthAvalonChatScope;

/** A teammate's session: it holds the chat permission and nothing else. */
export const isChatOnly = (scopes: ReadonlyArray<AuthEnvironmentScope>) =>
  scopes.length > 0 && scopes.every(isChatScope);

const decodeAssetCreateUrl = Schema.decodeUnknownOption(AssetCreateUrlInput);
const requestsStoredAttachment = (payload: unknown) =>
  Option.exists(decodeAssetCreateUrl(payload), ({ resource }) => resource._tag === "attachment");
const decodeSecretAnswer = Schema.decodeUnknownOption(SecretRequestAnswerInput);
/** A typed answer or a decline; a reference would have the server read a saved secret. */
const answersTyped = (payload: unknown) =>
  Option.exists(decodeSecretAnswer(payload), ({ answer }) => answer.type !== "reference");

/** No override for chat RPCs or sessions with other grants. Empty grants get no exceptions. */
export const chatOnlyRpcDecision = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  requiredScope: AuthEnvironmentScope,
  method: string,
  payload: unknown,
) => {
  if (!scopes.every(isChatScope) || isChatScope(requiredScope)) return undefined;
  if (scopes.length === 0) return false;
  return (
    method === WS_METHODS.subscribeServerConfig ||
    method === WS_METHODS.serverProbe ||
    method === WS_METHODS.serverReportClientActivity ||
    method === WS_METHODS.attachmentsCreateUploadUrl ||
    method === WS_METHODS.attachmentsDelete ||
    // Uploads remain pending until claimed; authorizeAttachmentRead checks chat membership.
    (method === WS_METHODS.assetsCreateUrl && requestsStoredAttachment(payload)) ||
    // A card waiting on this person; avalon/chat/secretAnswer.ts admits only the one it waits on.
    (method === WS_METHODS.secretsAnswerRequest && answersTyped(payload))
  );
};

/**
 * The config a chat-only session connects with. Clients need a snapshot to count as connected,
 * so this one names the environment, which is public anyway, and carries nothing of the host:
 * no paths, providers, keybindings, settings or policy. Built from constants, never redacted.
 */
export const chatOnlyServerConfig = (
  environment: ServerConfig["environment"],
  auth: ServerConfig["auth"],
): ServerConfig => ({
  environment,
  auth,
  cwd: "/",
  keybindingsConfigPath: "/",
  keybindings: [],
  issues: [],
  providers: [],
  availableEditors: [],
  observability: {
    logsDirectoryPath: "/",
    localTracingEnabled: false,
    otlpTracesEnabled: false,
    otlpMetricsEnabled: false,
    otlpLogsEnabled: false,
  },
  settings: DEFAULT_SERVER_SETTINGS,
});
