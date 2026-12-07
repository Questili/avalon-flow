import { scenario } from "./support.ts";

export default scenario({
  id: "docs-files.import-pick",
  title: "Import a file asks the owner to choose a CSV",
  covers: ["phone.import.pick"],
  open: { web: "clients?open=import", phone: "Clients → Import a file" },
  settle: { text: "Bring in your clients and deals" },
});
