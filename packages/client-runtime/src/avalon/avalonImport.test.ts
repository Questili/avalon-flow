import { describe, expect, it } from "vite-plus/test";

import { avalonImportBase64 } from "./avalonImport.ts";

describe("avalonImport", () => {
  it("encodes a file's bytes as base64, padding included", () => {
    for (const text of ["", "a", "ab", "abc", "Invented Ambermill, Ørsta\n"]) {
      const bytes = new TextEncoder().encode(text);
      expect(avalonImportBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });
});
