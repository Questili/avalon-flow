import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { AuthAvalonChatScope } from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES } from "./clientRpcPermissions.ts";
import { AvalonCompanySettingsRpcs, AvalonCompanySettingsValues } from "./avalonCompanySettings.ts";
import { avalonRpcAccess } from "./avalonRpcs.ts";

it("fills omitted warning settings and exposes only this build's keys", () => {
  const decode = Schema.decodeUnknownSync(AvalonCompanySettingsValues);
  expect(decode({})).toEqual({ planWarnAtPercent: 80, dailyLimitWarnAtPercent: 80 });
  expect(decode({ planWarnAtPercent: 51, dailyLimitWarnAtPercent: "off", future: true })).toEqual({
    planWarnAtPercent: 51,
    dailyLimitWarnAtPercent: "off",
  });
});

it("declares both settings calls for Company holders with the Avalon Chat scope", () => {
  for (const { _tag } of AvalonCompanySettingsRpcs) {
    expect(CLIENT_GUARDED_RPC_SCOPES[_tag]).toBe(AuthAvalonChatScope);
    expect(avalonRpcAccess(_tag)).toBe("handover:company");
  }
});
