import { describe, expect, it } from "vite-plus/test";

import { kinImportBase64 } from "./kinImport.ts";

describe("kinImport", () => {
  it("encodes a file's bytes as base64, padding included", () => {
    for (const text of ["", "a", "ab", "abc", "Invented Ambermill, Ørsta\n"]) {
      const bytes = new TextEncoder().encode(text);
      expect(kinImportBase64(bytes)).toBe(Buffer.from(bytes).toString("base64"));
    }
  });
});
