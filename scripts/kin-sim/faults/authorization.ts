import { authScopeRequiredResponse, clientRpcRequiredScopes } from "@t3tools/contracts";

export function deviceScopeError(method: string) {
  const [scope] = clientRpcRequiredScopes(method, undefined);
  if (scope === undefined) return;
  return {
    _tag: "EnvironmentAuthorizationError",
    message: `The authenticated token is missing required scope: ${scope}.`,
    ...authScopeRequiredResponse(scope),
  };
}
