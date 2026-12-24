import { expect, it } from "vite-plus/test";

import { avalonJoinTyped } from "./avalonJoinTyped";

it("one field tells an invite, a pairing link and either code apart", () => {
  const of = (text: string) => avalonJoinTyped(text)._tag;
  expect(of("Join us: https://flow.example/kin/invite#org.invite.secret")).toBe("invite");
  expect(avalonJoinTyped("https://flow.example/pair#token=AB23CD45EF67")).toEqual({
    _tag: "pairing",
    host: "https://flow.example",
    code: "AB23CD45EF67",
  });
  expect(avalonJoinTyped(" AB23CD45EF67 ")).toEqual({ _tag: "code", code: "AB23CD45EF67" });
  expect(of("0A1B-2C3D-4E5F-6G7H-8J9K-0M1N-2P3Q")).toBe("recovery");
  // An address alone says nothing about who is joining.
  expect(of("https://flow.example")).toBe("problem");
  expect(of("flow.example")).toBe("problem");
  expect(of("http://flow.example/kin/invite#org.invite.secret")).toBe("problem");
});
