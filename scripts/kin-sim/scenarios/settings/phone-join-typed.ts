import type { SimScenario } from "../../types.ts";

export default {
  id: "settings.phone-join-typed",
  title: "Phone: an invented join link is typed, not used",
  as: "teammate",
  open: {
    phone:
      "Welcome → I have a join link → type https://paper.example/kin/invite#settings-proof-not-a-real-invite (do not submit)",
  },
  covers: ["phone.join.typed"],
  settle: "idle",
} satisfies SimScenario;
