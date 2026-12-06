import { KinCompanyProfile } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import type { SimHandle } from "../../../types.ts";
import { reject, replace } from "../../../scenarios/chat-shell/fixture.ts";
import {
  area,
  company,
  failureFamily,
  malformedHost,
  scrollTo,
  shot,
  tap,
  type,
  unsetCountry,
  unavailable,
} from "./shared.ts";

const decodeProfile = Schema.decodeUnknownSync(KinCompanyProfile);
const route = company + "/company";
const profile = "kin.work.companyProfile";
const country = [tap("Country, Pick a country")];
const countryRules = async (sim: SimHandle) => {
  const live = decodeProfile(await sim.rpc("owner", profile));
  await unsetCountry(sim);
  await sim.addRule(
    replace(profile, {
      ...live,
      legalName: null,
      tradeName: null,
      address: null,
      placeOfSupply: null,
      country: null,
    }),
  );
};

export const companyRecipes = {
  ...area("company", {
    "no-kin": shot(malformedHost + "/company", "No company here"),
    "gate-refused": shot(route, "Company details aren't open to you", {
      rules: [reject(profile, "not_allowed", "Company details are private")],
    }),
    loading: shot(route, "Loading company details"),
    ...failureFamily("profile", (text, kind) => {
      if (kind === "device-refused" || kind === "not-allowed")
        return unavailable(
          "The profile hook maps both refusals to the page-level permission copy; the per-error detail is not rendered.",
        );
      if (kind === "gone")
        return unavailable(
          "The profile hook discards the not-found cause as gone. The page renders the generic connection error instead of the requested gone copy.",
        );
      return shot(route, text);
    }),
    empty: shot(route, "Nothing here yet. Add what goes on your invoices", {
      setup: countryRules,
    }),
    ready: shot(route, "Ambermill Studio LLP"),
    "read-only": shot(route, "Private. Only the owner and co-owners see these", {
      witness: {
        text: "Private. Only the owner and co-owners see these",
        absentText: ["Change these, the brand and the templates"],
      },
    }),
    "country-problem": shot(route, "Country changes were refused for this fixture", {
      setup: countryRules,
      steps: [...country, type("Find a country", "Canada"), tap("Canada")],
      rules: [
        reject(
          "kin.work.setCompanyProfile",
          "invalid_state",
          "Country changes were refused for this fixture.",
        ),
      ],
    }),
    ...failureFamily("timezone", (text, kind) =>
      shot(
        route,
        kind === "offline" || kind === "busy"
          ? "Couldn't load the company's time zone. Try again"
          : text,
        {
          steps: [scrollTo("Time zone")],
        },
      ),
    ),
  }),
  ...area("country-picker", {
    ready: shot(route, "Find a country", {
      setup: countryRules,
      steps: country,
    }),
  }),
  ...area("clear-updates", {
    ready: shot(company + "/agents", "Hide progress updates once the agent replies", {
      steps: [scrollTo("Hide progress updates once the agent replies")],
    }),
  }),
};
