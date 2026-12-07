import { backlogScene, phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

export default nativeOnly(
  backlogScene("phone-attachments-offline", "Phone draft has a file while the host is offline", {
    covers: phone("composer.attachments-offline"),
    messages: [{ body: "You can add a copy of the studio's cover notes." }],
    settle: { text: "Attachments send once the server is connected." },
  }),
  "Attach an invented document and wait for its upload to finish. Before sending it, run kin-sim --instance scchatmsg offline 60000 on the isolated host. Leave the draft open once the phone sees the disconnect.",
);
