// oxlint-disable effecttsgo/node-builtin-import -- scans checkout sources on demand.
import * as NodePath from "node:path";
import { ROOT } from "../../kin-verify/instance.ts";
import { scanClientSites } from "./client-sites.ts";
import { contractMethods, rpcContracts } from "./contracts.ts";
export { faultMatrix, type FaultRule } from "./matrix.ts";

let cached: ReturnType<typeof scanClientSites> | undefined;
export const clientSiteIndex = () =>
  (cached ??= scanClientSites(NodePath, ROOT, new Set(rpcContracts.map(({ _tag }) => _tag))));

export const clientSites = () => {
  const { methods, read } = clientSiteIndex();
  return Object.fromEntries(methods.map((method) => [method, read(method)]));
};

export function methods() {
  const sites = clientSiteIndex();
  return contractMethods().map((method) => {
    const callSites = sites.read(method.method);
    return {
      ...method,
      surfaces: [...new Set(callSites.map(({ surface }) => surface))],
      callSites,
    };
  });
}
