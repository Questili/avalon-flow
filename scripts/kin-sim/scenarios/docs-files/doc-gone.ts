import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.doc-gone",
  title: "A document link outlives the document",
  covers: ["phone.doc.gone"],
  open: { web: "docs?doc=D-99999", phone: "Kin doc link for D-99999" },
  settle: { text: "This doc doesn't exist or isn't shared with you." },
});
