import { types, zip } from "../../apps/server/src/avalon/gendocs/zip.testkit.ts";
import { pdf } from "../../apps/server/src/avalon/work/statements/statementPdf.testkit.ts";
import { MAIL_SEED } from "./scenarios/connectors.ts";

const WORDS = "Approved for print";
const OPEN_XML = "application/vnd.openxmlformats-officedocument";
const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const SHEET = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELATIONS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const base64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString("base64");
const relations = (type: string, target: string) =>
  `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${RELATIONS}/${type}" Target="${target}"/></Relationships>`;

const FILES: Readonly<Record<string, { readonly mimeType: string; readonly data: string }>> = {
  pdf: { mimeType: "application/pdf", data: base64(pdf([[[{ x: 72, text: WORDS }]]])) },
  png: { mimeType: "image/png", data: PIXEL },
  txt: { mimeType: "text/plain", data: base64(WORDS) },
  docx: {
    mimeType: `${OPEN_XML}.wordprocessingml.document`,
    data: base64(
      zip([
        [
          "[Content_Types].xml",
          types("word/document.xml", `${OPEN_XML}.wordprocessingml.document.main+xml`),
        ],
        ["_rels/.rels", relations("officeDocument", "word/document.xml")],
        [
          "word/document.xml",
          `<w:document xmlns:w="${WORD}"><w:body><w:p><w:r><w:t>${WORDS}</w:t></w:r></w:p></w:body></w:document>`,
        ],
      ]),
    ),
  },
  xlsx: {
    mimeType: `${OPEN_XML}.spreadsheetml.sheet`,
    data: base64(
      zip([
        [
          "[Content_Types].xml",
          types(
            "xl/workbook.xml",
            `${OPEN_XML}.spreadsheetml.sheet.main+xml`,
            `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="${OPEN_XML}.spreadsheetml.worksheet+xml"/>`,
          ),
        ],
        ["_rels/.rels", relations("officeDocument", "xl/workbook.xml")],
        ["xl/_rels/workbook.xml.rels", relations("worksheet", "worksheets/sheet1.xml")],
        [
          "xl/workbook.xml",
          `<workbook xmlns="${SHEET}" xmlns:r="${RELATIONS}"><sheets><sheet name="Prices" sheetId="1" r:id="rId1"/></sheets></workbook>`,
        ],
        [
          "xl/worksheets/sheet1.xml",
          `<worksheet xmlns="${SHEET}"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>${WORDS}</t></is></c></row></sheetData></worksheet>`,
        ],
      ]),
    ),
  },
};

/** A real file of the kind its name says, saying the same few words where it can hold any. */
export const attached = (name: string) => {
  const extension = name.split(".").at(-1)!;
  if (extension === "eml")
    return {
      name,
      mimeType: "message/rfc822",
      data: "",
      forwarded: { from: "guest@harbourlight.example", subject: "Proof", body: WORDS, files: [] },
    };
  if (name === "proof.pdf")
    return { name, ...FILES.pdf!, data: base64(pdf([[[{ x: 72, text: MAIL_SEED.pdf }]]])) };
  return { name, ...FILES[extension]! };
};
