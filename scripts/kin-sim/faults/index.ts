// @effect-diagnostics nodeBuiltinImport:off - scans checkout sources on demand.
import * as NodePath from "node:path";
import { ROOT } from "../../kin-verify/instance.ts";
import { scanClientSites } from "./client-sites.ts";
import { contractMethods, rpcContracts } from "./contracts.ts";
export { faultMatrix, type FaultRule } from "./matrix.ts";

let cached: ReturnType<typeof scanClientSites> | undefined;
export const clientSites = () =>
  (cached ??= scanClientSites(NodePath, ROOT, new Set(rpcContracts.map(({ _tag }) => _tag))));

export function methods() {
  return contractMethods().map((method) => {
    const callSites = clientSites()[method.method] ?? [];
    return {
      ...method,
      surfaces: [...new Set(callSites.map(({ surface }) => surface))],
      callSites,
    };
  });
}
