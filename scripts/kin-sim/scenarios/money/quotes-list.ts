import { scene, tap } from "./fixtures.ts";

export default scene(
  "quote.list",
  "Quotes section shows the open quote and its state",
  "money?money=more",
  "Quotes",
  {
    phone: "Money → More in Money → Quotes",
    steps: [tap("Quotes")],
    covers: ["phone.money.quotes.many"],
  },
);
