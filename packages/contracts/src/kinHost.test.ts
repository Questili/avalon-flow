import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import installedPolicy from "../../../ops/kin/host/policy.json" with { type: "json" };
import { KIN_HOST_POLICY } from "./kinHost.ts";
import { ManagedPolicyDocument } from "./managedPolicy.ts";

const decode = Schema.decodeUnknownSync(ManagedPolicyDocument, { onExcessProperty: "error" });

describe("KIN_HOST_POLICY", () => {
  it("decodes unchanged as T3's policy", () => {
    expect(decode(KIN_HOST_POLICY)).toStrictEqual(KIN_HOST_POLICY);
  });

  it("installs the same restrictions in a form the previous server can read", () => {
    const { linkedEnvironments, ...limits } = KIN_HOST_POLICY.limits;
    expect(decode(installedPolicy)).toStrictEqual({
      ...KIN_HOST_POLICY,
      settings: {
        ...KIN_HOST_POLICY.settings,
        linkedEnvironmentsEnabled: { value: linkedEnvironments, locked: true },
      },
      limits,
    });
  });
});
