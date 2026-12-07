import { expect, it } from "vite-plus/test";
import { AuthKinChatScope } from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES } from "./clientRpcPermissions.ts";
import { KinCompanySettingsRpcs } from "./kinCompanySettings.ts";
import { kinRpcAccess } from "./kinRpcs.ts";

it("declares both settings calls owner level with the Kin Chat scope", () => {
  for (const { _tag } of KinCompanySettingsRpcs) {
    expect(CLIENT_GUARDED_RPC_SCOPES[_tag]).toBe(AuthKinChatScope);
    expect(kinRpcAccess(_tag)).toBe("owner_level");
  }
});
