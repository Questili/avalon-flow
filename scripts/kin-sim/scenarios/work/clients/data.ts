import { fixture } from "../read-states.ts";
import { shapedAnswer, rows } from "../shaped-answers.ts";
import { clients } from "../surfaces.ts";

const testName =
  "Mossbank Community Health and the Northshore Outpatient Intake Improvement Partnership";
export function clientData(mode: "empty" | "one" | "many" | "huge") {
  const shape = (value: Readonly<Record<string, unknown>>) => {
    const seeded = rows(value.parties);
    const first = seeded.find(({ key }) => key === "C-1");
    if (first === undefined) throw new Error("Expected the Lumen Grove lifecycle client C-1");
    const parties =
      mode === "empty"
        ? []
        : mode === "one"
          ? [first]
          : Array.from({ length: 220 }, (_, i) => ({
              ...first,
              recordId: `rec_sim_work_client_${i + 1}`,
              key: `C-${1000 + i}`,
              name: `${testName} ${i + 1}`,
            }));
    return { ...value, parties, total: parties.length, nextCursor: null };
  };
  return fixture({
    id: `work.clients.${mode}`,
    title: `Clients: ${mode}`,
    as: "owner",
    covers:
      mode === "empty"
        ? ["web.clients.notice-notice-2", "phone.clients.nothing"]
        : [`phone.clients.${mode}`],
    open: clients.open,
    ...(mode === "many" ? {} : { setup: shapedAnswer("owner", clients.method, {}, {}, shape) }),
    marker: {
      text:
        mode === "empty"
          ? "No clients or prospects yet"
          : mode === "one"
            ? "Lumen Grove Clinics"
            : mode === "many"
              ? "Orbit Dental Care"
              : `${testName} 1`,
    },
  });
}
