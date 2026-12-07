import { describe, expect, it } from "vite-plus/test";
import { methods } from "./methods.ts";
import { decodeRule, decodeRules, delayFor, RuleBook } from "./rules.ts";

describe("simulator rule selection", () => {
  it("matches glob, exact person alias and shallow payload; retires the first hit", () => {
    const book = new RuleBook();
    book.replace(
      decodeRules([
        {
          id: "first",
          match: {
            method: "kin.*.list",
            person: "Owner Name",
            payloadContains: { orgId: "invented" },
          },
          action: { kind: "hang" },
          times: 1,
        },
        { id: "all", match: { method: "*" }, action: { kind: "defect", message: "second" } },
      ]),
    );
    expect(book.take("kin.work.list", ["owner"], { orgId: "invented" })?.rule.id).toBe("all");
    expect(book.take("kin.work.list", ["Owner Name"], { orgId: "other" })?.rule.id).toBe("all");
    expect(book.take("kinXwork.list", ["Owner Name"], { orgId: "invented" })?.rule.id).toBe("all");
    expect(
      book.take("kin.work.list", ["Owner Name"], { orgId: "invented", page: 2 })?.rule.id,
    ).toBe("first");
    expect(book.take("kin.work.list", ["Owner Name"], { orgId: "invented" })?.rule.id).toBe("all");
    expect(book.active.map(({ id }) => id)).toEqual(["all"]);
  });

  it("rejects malformed rules and preserves installed rules on duplicate IDs", () => {
    const decode = (action: unknown) => decodeRule({ id: "first", match: { method: "*" }, action });
    expect(() => decode({ kind: "delay", ms: -1 })).toThrow();
    expect(() => decode({ kind: "delay" })).toThrow();
    expect(() => decode({ kind: "typo" })).toThrow();
    const book = new RuleBook();
    const rule = decode({ kind: "fail", error: { _tag: "KinChatError" } });
    book.append(rule);
    expect(() => book.replace([rule, rule])).toThrow("unique");
    expect(book.active).toEqual([rule]);
  });

  it("uses deterministic bounded jitter", () => {
    expect(delayFor(500, 0, "delay", 2)).toBe(500);
    const jitter = delayFor(500, 50, "delay", 2);
    expect(delayFor(500, 50, "delay", 2)).toBe(jitter);
    expect(jitter).toBeGreaterThanOrEqual(450);
    expect(jitter).toBeLessThanOrEqual(550);
  });

  it("reports unary errors and streaming methods from the live contracts", () => {
    expect(methods.find(({ method }) => method === "kin.work.list")).toEqual({
      method: "kin.work.list",
      stream: false,
      errors: ["EnvironmentAuthorizationError", "KinChatError"],
    });
    expect(methods.some(({ method, stream }) => method.startsWith("kin.") && stream)).toBe(true);
  });
});
