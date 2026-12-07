import { at, backlogScene, phone, web } from "./fixtures.ts";

export default backlogScene("withdrawn-owner", "Owner can read what a withdrawn message said", {
  covers: [
    ...web("message", "withdrawn:show-what-it-said"),
    "web.message-rows.variant-open-props-said-null",
    ...phone("message.withdrawn"),
  ],
  messages: [
    {
      body: "",
      status: "deleted",
      withdrawn: {
        at,
        why: "The pickup time was wrong.",
        said: "Pick up the mockups at nine.",
      },
    },
  ],
  steps: [{ do: "tap", target: "Show what it said" }],
  settle: { text: "Pick up the mockups at nine." },
});
