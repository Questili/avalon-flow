import { expect, it } from "vite-plus/test";
import { RpcFailure } from "../../kin-verify/rpc.ts";
import { accessResult, guardedReads } from "./reads.ts";

it("distinguishes admitted-handler, permission, and fixture failures", () => {
  expect(
    accessResult(
      new RpcFailure({
        _tag: "EnvironmentAuthorizationError",
        message: "Only the owner or a co-owner can do that.",
      }),
    ),
  ).toBe("refused");
  expect(accessResult(new RpcFailure({ _tag: "KinChatError", reason: "not_allowed" }))).toBe(
    "refused",
  );
  expect(accessResult(new RpcFailure({ _tag: "KinChatError", reason: "not_found" }))).toBe(
    "handler-error",
  );
  expect(
    accessResult(
      new RpcFailure({
        _tag: "EnvironmentAuthorizationError",
        message: "Avalon Flow couldn't read that request.",
      }),
    ),
  ).toBe("handler-error");
  expect(accessResult(new RpcFailure("Unknown request tag: kin.files.list"))).toBe("unchecked");
  expect(accessResult(new Error("socket closed"))).toBe("unchecked");
});

it("only probes reads, never lookalike commands that write or run an agent", () => {
  expect(guardedReads).toContain("kin.work.cash");
  expect(guardedReads).toContain("kin.work.companyProfile");
  for (const method of [
    "kin.files.trash",
    "kin.docs.file",
    "kin.billSenders.readSince",
    "kin.work.nextNumber",
    "kin.watches.look",
    "kin.social.check",
  ])
    expect(guardedReads).not.toContain(method);
});
