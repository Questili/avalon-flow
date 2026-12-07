import { postAttachments } from "./attachment-fixtures.ts";
import { chatScenario } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

const file = "Collection slip.pdf";
export default nativeOnly(
  chatScenario("phone-file-actions", "Attachment-only phone message has no Copy action", {
    covers: ["phone.message-sheet.no-body"],
    chat: "finance",
    setup: async (sim) => {
      await postAttachments(sim, [file], "");
    },
    settle: "idle",
  }),
  `Long-press the attachment-only message holding ${file}; leave Message actions open.`,
);
