import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import installedPolicy from "../../../ops/avalon/host/policy.json" with { type: "json" };
import { AVALON_HOST_POLICY } from "./avalonHost.ts";
import { ManagedPolicyDocument } from "./managedPolicy.ts";

const decode = Schema.decodeUnknownSync(ManagedPolicyDocument, { onExcessProperty: "error" });

describe("AVALON_HOST_POLICY", () => {
  it("decodes unchanged as T3's policy", () => {
    expect(decode(AVALON_HOST_POLICY)).toStrictEqual(AVALON_HOST_POLICY);
  });

  it("installs the same restrictions in a form the previous server can read", () => {
    const { linkedEnvironments, ...limits } = AVALON_HOST_POLICY.limits;
    expect(decode(installedPolicy)).toStrictEqual({
      ...AVALON_HOST_POLICY,
      settings: {
        ...AVALON_HOST_POLICY.settings,
        linkedEnvironmentsEnabled: { value: linkedEnvironments, locked: true },
      },
      limits,
    });
  });
});
