import { backlogScene, phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

export default nativeOnly(
  backlogScene("phone-dictation-denied", "Phone dictation cannot get microphone permission", {
    covers: phone("composer.dictation-error"),
    messages: [{ body: "Add a note for the print pickup." }],
    settle: "idle",
  }),
  "On a test install where microphone permission is unset, tap Start dictation. Decline the permission prompt and leave the error in the composer visible.",
);
