import { at, backlogScene, web } from "./fixtures.ts";

export default backlogScene(
  "withdrawn-teammate",
  "Teammate sees why the agent withdrew a message, not its original words",
  {
    as: "teammate",
    covers: web("message", "withdrawn"),
    messages: [
      {
        body: "",
        status: "deleted",
        withdrawn: { at, why: "The pickup time was wrong." },
      },
    ],
    settle: { text: "withdrew a message: The pickup time was wrong." },
  },
);
