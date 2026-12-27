import { expect, it } from "vite-plus/test";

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
  expect(of("0A1B-2C3D-4E5F-6G7H-8J9K-0M1N-2P3Q")).toBe("recovery");
  // An address alone says nothing about who is joining.
  expect(of("https://flow.example")).toBe("problem");
  expect(of("flow.example")).toBe("problem");
  expect(of("http://flow.example/kin/invite#org.invite.secret")).toBe("problem");
});
