import { backlogScene, phone } from "./fixtures.ts";
import { nativeOnly } from "./phone-fixtures.ts";

export default nativeOnly(
  backlogScene("phone-dictation", "Phone composer has an active dictation toolbar", {
    covers: phone("composer.dictation"),
    messages: [{ body: "The studio can take a short note about the new cover." }],
    settle: "idle",
  }),
  "On a test phone with dictation available, tap Start dictation and permit microphone use. Leave the recording toolbar open without speaking or submitting a draft.",
);
