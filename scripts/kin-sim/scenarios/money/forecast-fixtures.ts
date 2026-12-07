import { KIN_DEFAULT_HOME_CURRENCY, KIN_MONEY_PARTS, type KinOutlook } from "@t3tools/contracts";

import { plainMoney, replace, scene, tap } from "./fixtures.ts";

const [, , forecast] = KIN_MONEY_PARTS;
export const forecastPage = `money?money=${forecast}`;
export const forecastPhone = "Money → Next 30 days";
export const partnerCatalogue = (suffix: string) => `web.money-owed-back.${suffix}`;
export const namedForecastState = (verb: string, branch: string) =>
  partnerCatalogue(`${verb}-kin-${forecast}-${branch}`);
export const matchPartner = "kin.work.matchPartner";

const amount = (minor: number) => ({ currency: KIN_DEFAULT_HOME_CURRENCY, minor });
const partnerAddress = "printing-reimbursements@moss-paperworks.example";
export const unsaidAddress =
  "personally-paid-for-paper-stock@north-orchard-printing-workshop.example";
export const teamMate = "Meera Iyer";
const day = "2026-12-07";

const base = {
  today: day,
  through: "2027-01-06",
  days: 30,
  expectedIn: [],
  expectedOut: [],
  net: [],
  comingIn: [],
  moreComingIn: 0,
  goingOut: [],
  moreGoingOut: 0,
  pastDueOut: [],
  overdueIn: [],
  incomplete: [],
  runway: [],
} satisfies typeof KinOutlook.Encoded;

const incoming = (index: number) => ({
  key: `INV-${index + 110}`,
  title: `Sample production run ${index + 1}`,
  list: "Invoices",
  on: `2026-12-${String(10 + index).padStart(2, "0")}`,
  money: amount(480_000),
  repeats: index > 1,
});

export function forecastRules(mode: "empty" | "one" | "many" | "partners") {
  const count = mode === "one" ? 1 : mode === "many" ? 6 : 0;
  const more = mode === "many" ? 15 : 0;
  const incomingTotal = count === 0 ? [] : [amount(480_000 * (count + more))];
  const value = {
    ...base,
    comingIn: Array.from({ length: count }, (_, index) => incoming(index)),
    expectedIn: incomingTotal,
    net: incomingTotal,
    moreComingIn: more,
    ...(mode === "partners"
      ? {
          owedToPartners: [
            {
              personId: null,
              name: partnerAddress,
              address: partnerAddress,
              owed: [amount(564_100)],
              expenses: 2,
              oldest: "2026-12-01",
              entries: [
                { key: "E-81", rev: 1 },
                { key: "E-82", rev: 2 },
              ],
            },
          ],
          partnersUnsaid: [
            {
              address: unsaidAddress,
              expenses: 1,
              total: [amount(112_500)],
              oldest: "2026-12-02",
              entries: [{ key: "E-83", rev: 1 }],
            },
          ],
          expectedOut: [amount(564_100)],
          net: [amount(-564_100)],
        }
      : {}),
  } satisfies typeof KinOutlook.Encoded;
  return [plainMoney, replace(`kin.work.${forecast}`, value)] as const;
}

export const sayPartner = [tap("Say who paid")];
export const choosePartner = [...sayPartner, tap("Teammate")];
export const submitPartner = [...choosePartner, tap(teamMate), tap("Still owed"), tap("Confirm")];

export function forecastFigure(mode: "empty" | "one" | "many") {
  return scene(
    `${forecast}.figures-${mode}`,
    `Next 30 days: ${mode} forecast rows`,
    forecastPage,
    mode === "empty"
      ? "Nothing is due in or out in the next 30 days."
      : mode === "one"
        ? "Sample production run 1"
        : "15 more",
    {
      rules: [...forecastRules(mode)],
      phone: forecastPhone,
      ...(mode !== "empty" ? { steps: [tap("See all")] } : {}),
      covers:
        mode === "empty"
          ? ["web.money-owed-back.empty-view-empty"]
          : mode === "one"
            ? [
                "web.money-owed-back.empty-view-empty.one",
                "web.money-owed-back.variant-longer",
                `phone.money.${forecast}.shown`,
              ]
            : ["web.money-owed-back.many-props-all-props-more-0"],
    },
  );
}
