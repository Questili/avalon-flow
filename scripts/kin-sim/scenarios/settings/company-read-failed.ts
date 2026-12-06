import { failed, settings } from "./fixtures.ts";

export default settings({
  name: "company-read-failed",
  title: "Company details: account fields fail to load",
  page: "company",
  covers: [],
  rules: [failed("kin.work.companyProfile")],
  text: "Couldn't load your company details. Avalon Flow isn't answering right now. Try again in a moment.",
});
