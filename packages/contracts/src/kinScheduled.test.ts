import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";
import { AuthKinChatScope } from "./auth.ts";
import { clientRpcRequiredScopes } from "./clientRpcPermissions.ts";
import { kinRpcAccess } from "./kinRpcs.ts";
import { KinScheduledPause, KinScheduledRpcs } from "./kinScheduled.ts";

const isPause = Schema.is(KinScheduledPause);

it("declares person RPCs behind the chat scope; ownership is decided per item by the service", () => {
  for (const { _tag: method } of KinScheduledRpcs) {
    expect(kinRpcAccess(method), method).toBe("person");
    expect(clientRpcRequiredScopes(method, undefined), method).toEqual([AuthKinChatScope]);
  }
  expect(isPause({ orgId: "org", id: "native:one", note: "n".repeat(241) })).toBe(false);
});
