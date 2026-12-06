import { replace } from "./list-variants.ts";
import { templateDetail } from "./templates.ts";
import type { SimScenario } from "./types.local.ts";

function letterheadPreview() {
  const content =
    "BT /F1 24 Tf 50 710 Td (Ambermill Studio) Tj 0 -38 Td (Winter catalogue invoice) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset.toString().padStart(10, "0") + " 00000 n \n";
  });
  const xref = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return btoa(pdf);
}

export default {
  ...templateDetail,
  id: "other.templates.preview",
  title: "Company templates: a completed, downloadable invoice preview",
  covers: ["web.templates.dialog"],
  rules: [
    ...templateDetail.rules,
    replace("kin.docs.render", {
      documents: [],
      number: null,
      draft: true,
      sensitive: true,
      preview: [
        {
          name: "winter-catalogue-invoice.pdf",
          mimeType: "application/pdf",
          base64: letterheadPreview(),
        },
      ],
    }),
  ],
  steps: [...templateDetail.steps, { do: "tap", target: "Preview" }],
  settle: { text: "Download preview" },
} satisfies SimScenario;
