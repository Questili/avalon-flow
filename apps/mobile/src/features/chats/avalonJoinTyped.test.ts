import { expect, it } from "vite-plus/test";

import { avalonJoinReadProblem } from "@t3tools/client-runtime/avalon/avalonJoin";
import { avalonRecoverySaved } from "@t3tools/client-runtime/avalon/avalonRecovery";

import { avalonJoinTyped } from "./avalonJoinTyped";

it("one field tells an invite, a pairing link and either code apart", () => {
  const of = (text: string) => avalonJoinTyped(text)._tag;
  expect(of("Join us: https://flow.example/kin/invite#org.invite.secret")).toBe("invite");
  expect(avalonJoinTyped("https://flow.example/pair#token=AAAABBBB2222")).toEqual({
    _tag: "pairing",
    host: "https://flow.example",
    code: "AAAABBBB2222",
  });
  // The app link the pairing page makes, copied instead of opened.
  expect(
    avalonJoinTyped(
      "https://app.avalonflow.app/kin/join#link=https%3A%2F%2Fflow.example%2Fpair%23token%3DAAAABBBB2222",
    ),
  ).toEqual({ _tag: "pairing", host: "https://flow.example", code: "AAAABBBB2222" });
  expect(avalonJoinTyped(" AAAABBBB2222 ")).toEqual({ _tag: "code", code: "AAAABBBB2222" });
  const code = "0A1B-2C3D-4E5F-6G7H-8J9K-0M1N-2P3Q";
  expect(of(code)).toBe("recovery");
  expect(of(code.replaceAll("-", " "))).toBe("recovery");
  // The whole of what was saved, address and all.
  expect(avalonJoinTyped(avalonRecoverySaved(code, "https://flow.example/pair"))).toEqual({
    _tag: "recovery",
    code,
    address: "https://flow.example",
  });
  // An address alone says nothing about who is joining.
  expect(of("https://flow.example")).toBe("problem");
  expect(of("flow.example")).toBe("problem");
  expect(of("http://flow.example/kin/invite#org.invite.secret")).toBe("problem");
});

it("reads the computer a hosted pairing link names, on https or its own network", () => {
  const hosted = (host: string) =>
    avalonJoinTyped(`https://app.avalonflow.app/pair?host=${encodeURIComponent(host)}#token=abc`);
  expect(hosted("https://flow.example")).toEqual({
    _tag: "pairing",
    host: "https://flow.example",
    code: "abc",
  });
  expect(hosted("192.168.1.20:3773")).toMatchObject({ host: "http://192.168.1.20:3773" });
  expect(hosted("http://team.example")).toEqual({
    _tag: "problem",
    problem: avalonJoinReadProblem("Insecure"),
  });
  expect(avalonJoinTyped("http://192.168.1.20:3773/pair#token=abc")).toMatchObject({
    _tag: "pairing",
    host: "http://192.168.1.20:3773",
  });
});

it.each([
  ["Insecure", "http://team.example/pair#token=abc"],
  ["Insecure", "http://team.example/#token=abc"],
  [
    "Insecure",
    `https://app.avalonflow.app/kin/join#${new URLSearchParams({ link: "http://team.example/pair#token=abc" })}`,
  ],
  ["Invalid", "https://user@team.example/pair#token=abc"],
  ["Invalid", "https://user@team.example/#token=abc"],
  ["Invalid", "https://team.example/x/../pair#token=abc"],
  ["Invalid", "https://team.example/pair#token=a\tbc"],
  ["Invalid", "https://team.example/pair#token=abc\u0085"],
  ["Invalid", "https://team.example/pair#token=abc&next=x"],
  ["Invalid", "https://team.example/pair#token="],
  ["Invalid", "https://app.avalonflow.app/pair?host=https%3A%2F%2Fflow.example#token=abc&next=x"],
  [
    "Invalid",
    "https://app.avalonflow.app/pair?host=https%3A%2F%2Fflow.example#token=abc&token=def",
  ],
  ["Invalid", "https://app.avalonflow.app/pair?host=https%3A%2F%2Fflow.example&extra=1#token=abc"],
  ["Invalid", "https://one.example/pair#token=a https://two.example/pair#token=b"],
] as const)("refuses a pairing link that is %s: %s", (tag, link) => {
  expect(avalonJoinTyped(link)).toEqual({ _tag: "problem", problem: avalonJoinReadProblem(tag) });
});
