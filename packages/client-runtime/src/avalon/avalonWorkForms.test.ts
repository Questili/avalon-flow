import { AvalonChatError } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { avalonWorkReadState } from "./avalonWorkForms.ts";

describe("avalonWorkReadState", () => {
  // A deal page or Deals tab read again after the Clients switch went off.
  it("shows nothing it held once a read again is refused; any other failure keeps it, stale", () => {
    const previousSuccess = Option.some(AsyncResult.success("DL-1 Invented pilot"));
    const after = (reason: AvalonChatError["reason"]) =>
      avalonWorkReadState(
        AsyncResult.failure(Cause.fail(new AvalonChatError({ reason, message: "Invented" })), {
          previousSuccess,
        }),
      );
    expect(after("not_allowed")).toEqual({ _tag: "refused" });
    expect(after("not_found")).toEqual({ _tag: "gone" });
    expect(after("unavailable")).toEqual({
      _tag: "ready",
      value: "DL-1 Invented pilot",
      stale: true,
    });
  });
});
