import { authScopeRequiredResponse, clientRpcRequiredScopes } from "@t3tools/contracts";

export function deviceScopeFailure(method: string) {
  const [scope] = clientRpcRequiredScopes(method, undefined);
  if (scope === undefined) return;
  return {
    _tag: "EnvironmentAuthorizationError",
    message: `The authenticated token is missing required scope: ${scope}.`,
    ...authScopeRequiredResponse(scope),
  };
}

export function deviceScopeError(method: string) {
  const error = deviceScopeFailure(method);
  if (error === undefined) throw new Error(`No guarded RPC scope evidence for ${method}`);
  return error;
}
