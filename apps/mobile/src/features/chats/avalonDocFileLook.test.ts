import {
  avalonDocCanRestore,
  avalonDocIsGeneratedFile,
} from "@t3tools/client-runtime/avalon/avalonDocs";
import type {
  AvalonDocDetail,
  AvalonDocFile,
  AvalonDocVersion,
} from "@t3tools/contracts/avalonDocs";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import { avalonDocFilePreview, avalonDocVersionOffers } from "./avalonDocFileLook";

const pdf = (attachmentId: string) =>
  ({
    attachmentId,
    name: `${attachmentId}.pdf`,
    mimeType: "application/pdf",
    bytes: 2048,
    sha256: "abc",
    pages: 1,
  }) as AvalonDocFile;

const doc = (file?: AvalonDocFile) => {
  const latest = { version: 3, ...(file === undefined ? {} : { file }) } as AvalonDocVersion;
  return { editable: true, kind: "other", version: latest, latest } as unknown as AvalonDocDetail;
};

/** A history row as the screen builds it, from the doc the screen holds. */
const offers = (held: AvalonDocDetail, version: number, file: AvalonDocFile | undefined) =>
  avalonDocVersionOffers({
    current: version === held.latest.version,
    previous: version > 1 ? version - 1 : null,
    file: avalonDocIsGeneratedFile(held) || file !== undefined,
    restorable: avalonDocCanRestore(held, true, true),
  });

describe("a generated PDF's history", () => {
  it("only opens each version: no compare, changes or restore, even for the owner", () => {
    const held = doc(pdf("v3"));
    for (const version of [3, 2, 1]) {
      expect(offers(held, version, pdf(`v${version}`))).toEqual({ side: null, more: [] });
    }
  });

  it("a text doc's older versions keep Compare, Changes and Restore", () => {
    const held = doc();
    expect(offers(held, 3, undefined)).toEqual({ side: "changes", more: [] });
    expect(offers(held, 2, undefined)).toEqual({ side: "compare", more: ["changes", "restore"] });
    expect(offers(held, 1, undefined)).toEqual({ side: "compare", more: ["restore"] });
  });
});

it("a card's file opens that version's own attachment, as a PDF when it is one", () => {
  const env = "env-1" as EnvironmentId;
  expect(avalonDocFilePreview(env, pdf("draft-v1"))).toMatchObject({
    kind: "pdf",
    environmentId: env,
    resource: { _tag: "attachment", attachmentId: "draft-v1", fileName: "draft-v1.pdf" },
  });
  expect(
    avalonDocFilePreview(env, { ...pdf("sheet"), mimeType: "application/vnd.ms-excel" }).kind,
  ).toBe("document");
});
