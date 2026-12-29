import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  AVALON_COMPANY,
  avalonCompanyCountrySuggestion,
  avalonCompanyDraftOf,
  avalonCompanyEditSections,
  avalonCompanyDraftEdit,
  avalonCompanyGlance,
  avalonCompanyInput,
  avalonCompanyRead,
  avalonCountries,
  avalonCountryChoices,
  avalonCountryCodeOf,
  avalonCountryAskLine,
  avalonCountryCardRegion,
  avalonCountryName,
} from "./avalonCompanyProfile.ts";
import { avalonDatesMonth, avalonMonthWeekdays, avalonWeekStartsOn } from "./avalonDates.ts";
import {
  AVALON_WORKDAYS,
  avalonHolidaysRead,
  avalonWorkdaysDraftOf,
  avalonWorkdaysInput,
  avalonWorkdaysRead,
} from "./avalonWorkdays.ts";
import { avalonMoneyAgent } from "./avalonMoney.ts";

describe("the Money summary", () => {
  it("asks the agent that keeps the books, never a retired one", () => {
    const leads = [
      { name: "Finance", domain: "finance", retired: {} },
      { name: "Chief of staff", domain: "chief-of-staff" },
      { name: "Ledger", domain: "accounts" },
    ];
    expect(avalonMoneyAgent(leads)?.name).toBe("Ledger");
    expect(avalonMoneyAgent(leads.slice(0, 2))?.name).toBe("Chief of staff");
  });
});

describe("dates", () => {
  it.each([
    ["en-GB", "Mon", [26, 27, 28, 29, 30, 31, 1], 6, 3],
    ["en-US", "Sun", [1, 2, 3, 4, 5, 6, 7], 5, 4],
  ] as const)(
    "lays a month out in whole weeks from %s's first day",
    (locale, head, first, count, at) => {
      const names = { people: new Map(), agents: new Map(), me: null, zone: "Asia/Kolkata" };
      const { weeks } = avalonDatesMonth(
        "2026-11",
        [],
        names,
        // oxlint-disable-next-line effecttsgo/global-date -- fixed calendar input, independent of the test clock.
        new Date("2026-11-12T06:00:00.000Z"),
        undefined,
        avalonWeekStartsOn(locale),
      );
      expect(weeks).toHaveLength(count);
      expect(avalonMonthWeekdays(weeks)[0]).toBe(head);
      expect(weeks[0]!.map((cell) => cell.number)).toEqual(first);
      // Thursday 12 November sits under Thursday either way.
      expect(weeks.flat().findIndex((cell) => cell.day === "2026-11-12") % 7).toBe(at);
      expect(avalonMonthWeekdays(weeks)[at]).toBe("Thu");
      expect(
        weeks
          .flat()
          .filter((cell) => cell.today)
          .map((cell) => cell.day),
      ).toEqual(["2026-11-12"]);
    },
  );
});

describe("working days", () => {
  const read = (text: string) => avalonHolidaysRead(text, mSource);
  const profile = {
    rev: 4,
    daysOff: [5, 6],
    holidays: [
      { day: "2026-12-25", name: "Christmas" },
      { day: "2027-01-26", name: "Republic Day" },
    ],
  } as never;

  it("reads holidays however a list or a sheet writes them, in order", () => {
    const pasted = [
      "Christmas Day\tFriday\t25 December 2026",
      "",
      '1,"Friday, April 3, 2026",Good Friday',
      "2026-01-26 Republic Day",
      "15/08/2026 – Independence Day",
      "20th Oct 2026 (Tuesday): Dussehra",
      "Boxing Day, 26-Dec-2026",
    ].join("\r\n");
    expect(read(pasted)).toEqual({
      ok: true,
      holidays: [
        { day: "2026-01-26", name: "Republic Day" },
        { day: "2026-04-03", name: "Good Friday" },
        { day: "2026-08-15", name: "Independence Day" },
        { day: "2026-10-20", name: "Dussehra" },
        { day: "2026-12-25", name: "Christmas Day" },
        { day: "2026-12-26", name: "Boxing Day" },
      ],
    });
  });

  it("never guesses a day, and says which line it can't read", () => {
    const said = (text: string) => {
      const answer = read(text);
      return answer.ok ? answer.holidays : answer.problem;
    };
    expect(said("2026-12-25 Christmas\n04/05/2026 Spring")).toBe(
      "Line 2: 04/05/2026 could be two days. Write 2026-05-04 or 2026-04-05.",
    );
    expect(said("05/05/2026 Spring")).toEqual([{ day: "2026-05-05", name: "Spring" }]);
    for (const text of ["15 August Independence Day", "2026-02-30 Nothing", "Date\tHoliday"])
      expect(said(text), text).toMatch(/^Line 1: write the day with its year/);
    expect(said("2026-12-25")).toBe("Line 1: add the holiday's name after the day.");
    expect(said("2026-12-25 A\n25 Dec 2026 B")).toBe("Line 2: 2026-12-25 is already listed.");
  });

  it("sends only what changed and keeps a day to work", () => {
    const draft = avalonWorkdaysDraftOf(profile);
    const input = (change: Partial<typeof draft>) =>
      avalonWorkdaysInput("org" as never, profile, { ...draft, ...change }, mSource);
    expect(input({})).toEqual({ ok: true, input: null });
    expect(input({ daysOff: [0] })).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, daysOff: [0] },
    });
    expect(input({ holidays: "" })).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, holidays: [] },
    });
    expect(input({ from: "08:30" })).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, openHours: { from: "08:30", to: "17:00" } },
    });
    const parenProfile = {
      ...(profile as object),
      holidays: [
        { day: "2026-05-25", name: "Memorial Day (Monday)" },
        { day: "2026-07-03", name: "Independence Day (Observed)" },
      ],
    } as typeof profile;
    expect(
      avalonWorkdaysInput(
        "org" as never,
        parenProfile,
        { ...avalonWorkdaysDraftOf(parenProfile), from: "08:30" },
        mSource,
      ),
    ).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, openHours: { from: "08:30", to: "17:00" } },
    });
    expect(input({ from: "18:00" })).toEqual({ ok: false, problem: AVALON_WORKDAYS.backwards });
    expect(input({ daysOff: [0, 1, 2, 3, 4, 5, 6] })).toEqual({
      ok: false,
      problem: AVALON_WORKDAYS.noDayLeft,
    });
    // oxlint-disable-next-line effecttsgo/global-date -- A fixed clock for the next holiday.
    const lines = avalonWorkdaysRead(profile, new Date("2026-12-26T12:00Z"), mSource, "en-GB");
    expect(lines.hours).toBe("09:00 to 17:00");
    expect(lines.off).toBe("Friday, Saturday");
    expect(lines.holidays).toMatch(/^2 listed, the last on .*2027.*\. Next: Republic Day, /);
  });
});

describe("company details", () => {
  const profile = {
    legalName: "Invented Studio Private Limited",
    tradeName: null,
    address: null,
    gstin: null,
    pan: null,
    placeOfSupply: null,
    sac: null,
    bank: {
      accountName: null,
      accountNumber: null,
      ifsc: "HDFC0001234",
      bankName: null,
      branch: null,
      upi: null,
    },
    rev: 4,
    updatedAt: null,
  } as never;
  it("sends only what changed, tidies ids, clears with null and names what is wrong", () => {
    const draft = avalonCompanyDraftOf(profile);
    expect(avalonCompanyInput("org" as never, profile, draft)).toEqual({ ok: true, input: null });
    expect(
      avalonCompanyInput("org" as never, profile, {
        ...draft,
        taxNumber: "29abcde1234f1z5 ",
        bankCode: "",
        upi: "invented@hdfcbank",
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId: "org",
        rev: 4,
        gstin: "29ABCDE1234F1Z5",
        bank: { ifsc: null, upi: "invented@hdfcbank" },
      },
    });
    expect(avalonCompanyInput("org" as never, profile, { ...draft, pan: "ABCDE" })).toEqual({
      ok: false,
      problems: { pan: "A PAN is 10 characters, like ABCDE1234F." },
    }); // "Not registered" clears the GSTIN, a GSTIN typed unsays it, and the way back sends null.
    const unregistered = avalonCompanyDraftEdit(
      { ...draft, taxNumber: "29ABCDE1234F1Z5" },
      "notRegistered",
      true,
    );
    expect([unregistered.taxNumber, unregistered.notRegistered]).toEqual(["", "yes"]);
    expect(avalonCompanyInput("org" as never, profile, unregistered)).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, taxRegistered: false },
    });
    expect(avalonCompanyDraftEdit(unregistered, "taxNumber", "29").notRegistered).toBe("");
    const said = { ...(profile as object), taxRegistered: false } as never;
    expect(avalonCompanyDraftOf(said).notRegistered).toBe("yes");
    expect(
      avalonCompanyInput(
        "org" as never,
        said,
        avalonCompanyDraftEdit(avalonCompanyDraftOf(said), "notRegistered", false),
      ),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 4, taxRegistered: null } });
    // It reads as the GSTIN's answer, never as a gap.
    expect(
      avalonCompanyRead(said)
        .flatMap((one) => one.rows)
        .filter((row) => row.id === "taxNumber" || row.id === "notRegistered"),
    ).toEqual([
      { id: "taxNumber", label: "GSTIN", value: "Not registered for GST", missing: false },
    ]);
    // What only a registered company fills is no gap to read and no field to fill.
    const bare = { ...(profile as object), taxRegistered: false, placeOfSupply: null } as never;
    expect(
      avalonCompanyRead(bare)
        .flatMap((one) => one.rows)
        .map((row) => row.id),
    ).not.toContain("placeOfSupply");
    const offered = avalonCompanyEditSections(said, avalonCompanyDraftOf(said)).flatMap((section) =>
      section.fields.map((field) => field.id),
    );
    expect(offered).toContain("pan");
    for (const id of ["placeOfSupply", "sac", "lutNumber", "lutDate"])
      expect(offered).not.toContain(id);
  });

  it("asks in each country's own words, and keeps a second tax only where there is one", () => {
    const at = (country: string) =>
      ({ ...(profile as object), country, tax: null, homeCurrency: "XXX" }) as never;
    const words = (country: string) =>
      avalonCompanyEditSections(at(country), avalonCompanyDraftOf(at(country)))
        .flatMap((section) => section.fields)
        .filter((field) =>
          ["taxNumber", "notRegistered", "bankCode", "accountNumber", "secondTaxName"].includes(
            field.id,
          ),
        )
        .map((field) => field.label);
    expect(words("US")).toEqual([
      "EIN",
      "Not registered for Sales tax",
      "Account number",
      "Routing number",
    ]);
    expect(words("DE")).toEqual(["VAT number", "Not registered for VAT", "IBAN"]);
    expect(words("KW")).toEqual(["Tax number", "IBAN"]);
    expect(words("CA")).toContain("Second tax");
    const save = (country: string, change: object) =>
      avalonCompanyInput("org" as never, at(country), {
        ...avalonCompanyDraftOf(at(country)),
        ...change,
      });
    expect(
      save("CA", { taxRate: "5", secondTaxName: "QST", secondTaxRate: "9.975" }),
    ).toMatchObject({
      input: {
        tax: { name: "GST/HST", rate: "5" },
        secondTax: { name: "QST", rate: "9.975", number: null },
      },
    });
    expect(save("JP", { taxNumber: "T1234567890123" })).toMatchObject({
      input: { taxNumber: "T1234567890123" },
    });
    expect(save("JP", { taxNumber: "1234" })).toMatchObject({ ok: false });
    // Another country's number stays behind when the company moves.
    expect(
      avalonCompanyInput(
        "org" as never,
        { ...(at("IN") as object), gstin: "29ABCDE1234F1Z5" } as never,
        {
          ...avalonCompanyDraftOf({ ...(at("IN") as object), gstin: "29ABCDE1234F1Z5" } as never),
          country: "Germany",
        },
      ),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 4, country: "DE" } });
  });

  it("asks for India's tax ids only in India, and for its own tax anywhere else", () => {
    const fields = (sections: ReturnType<typeof avalonCompanyEditSections>) =>
      sections.flatMap((section) => section.fields.map((field) => field.id));
    const india = ["pan", "placeOfSupply", "sac", "lutNumber", "lutDate", "upi"];
    const uk = {
      ...(profile as object),
      country: "GB",
      financialYearStartMonth: 4,
      tax: { name: "VAT", rate: "20", pricesInclude: null },
      homeCurrency: "GBP",
    } as never;
    const ukDraft = avalonCompanyDraftOf(uk);
    expect(fields(avalonCompanyEditSections(uk, ukDraft))).toContain("taxRate");
    for (const id of india)
      expect(fields(avalonCompanyEditSections(uk, ukDraft))).not.toContain(id);
    // The LUT's day reads as a day, as it does everywhere else, and is still edited as stored.
    const filed = { ...(profile as object), lutDate: "2026-04-01" } as never;
    expect(
      avalonCompanyRead(filed)
        .flatMap((one) => one.rows)
        .find((row) => row.id === "lutDate")?.value,
    ).toBe("Apr 1, 2026");
    expect(avalonCompanyDraftOf(filed).lutDate).toBe("2026-04-01");
    // What an invoice needs reads "Not set" while empty, so a missing GSTIN is seen; the rest
    // is left out. A UPI id is a way to be paid, so the account is then no gap.
    const read = (company: unknown) =>
      avalonCompanyRead(company as never)
        .flatMap((one) => one.rows)
        .filter((row) => row.missing)
        .map((row) => row.id);
    expect(read(profile)).toEqual([
      "address",
      "country",
      "taxNumber",
      "placeOfSupply",
      "accountName",
      "accountNumber",
      "bankName",
    ]);
    const upi = {
      ...(profile as { bank: object }),
      bank: { ...(profile as { bank: object }).bank, upi: "invented@hdfcbank" },
    };
    expect(read(upi)).toEqual(["address", "country", "taxNumber", "placeOfSupply"]);
    expect(
      avalonCompanyRead(profile)
        .flatMap((one) => one.rows)
        .find((row) => row.id === "taxNumber")?.value,
    ).toBe(AVALON_COMPANY.notSet);
    // An IFSC kept from before shows only while the company is in India.
    expect(
      avalonCompanyRead(uk)
        .flatMap((one) => one.rows)
        .find((row) => row.id === "bankCode"),
    ).toMatchObject({ label: "Sort code", missing: true });
    // Typing India brings its ids back; a host too old to say keeps them, as before.
    expect(fields(avalonCompanyEditSections(uk, { ...ukDraft, country: "in" }))).toContain("pan");
    expect(fields(avalonCompanyEditSections(profile, avalonCompanyDraftOf(profile)))).toContain(
      "pan",
    );
    expect(fields(avalonCompanyEditSections(profile, avalonCompanyDraftOf(profile)))).not.toContain(
      "taxRate",
    );
    expect(
      avalonCompanyInput("org" as never, uk, {
        ...ukDraft,
        taxRate: "17.5",
        financialYearStartMonth: "jan",
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId: "org",
        rev: 4,
        financialYearStartMonth: 1,
        tax: { name: "VAT", rate: "17.5", pricesInclude: null },
      },
    });
    expect(avalonCompanyInput("org" as never, uk, { ...ukDraft, taxName: "" })).toMatchObject({
      input: { tax: { name: "VAT", rate: "20" } },
    });
    // A company that never saved its details (with no country set) is offered this device's country, and only it.
    const unsaved = { ...(uk as object), country: null, rev: 0 } as never;
    expect(avalonCompanyDraftOf(unsaved, "US").country).toBe("United States");
    expect(avalonCompanyDraftOf(uk, "US").country).toBe("United Kingdom");
    expect(
      avalonCompanyInput("org" as never, unsaved, avalonCompanyDraftOf(unsaved, "US")),
    ).toEqual({
      ok: true,
      input: { orgId: "org", rev: 0, country: "US" },
    });
    // Any real country works by name (ignoring case and accents) or code; non-countries are refused.
    expect(
      avalonCompanyInput("org" as never, profile, {
        ...avalonCompanyDraftOf(profile),
        country: "United Kingdom",
      }),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 4, country: "GB" } });
    expect(avalonCompanyInput("org" as never, uk, { ...ukDraft, country: "Japan" })).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, country: "JP" },
    });
    expect(avalonCompanyInput("org" as never, uk, { ...ukDraft, country: "reunion" })).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, country: "RE" },
    });
    expect(
      avalonCompanyInput("org" as never, uk, { ...ukDraft, country: "cote d'ivoire" }),
    ).toEqual({
      ok: true,
      input: { orgId: "org", rev: 4, country: "CI" },
    });
    expect(fields(avalonCompanyEditSections(uk, { ...ukDraft, country: "India" }))).toContain(
      "pan",
    );
    for (const bad of ["ZZ", "EU", "UN", "XA", "XB", "Atlantis"])
      expect(avalonCompanyInput("org" as never, uk, { ...ukDraft, country: bad })).toEqual({
        ok: false,
        problems: { country: "Pick a country from the list, or type its name or code." },
      });
    const codes = new Set(avalonCountries().map((one) => one.code));
    expect(["IN", "GB", "US", "JP", "RE"].every((code) => codes.has(code))).toBe(true);
    expect(["ZZ", "EU", "EZ", "UN", "XA", "XB", "QO"].some((code) => codes.has(code))).toBe(false);
    expect(avalonCountryChoices("gb")[0]?.code).toBe("GB");
    expect(avalonCountryChoices("United Kingdom").map((one) => one.code)).toEqual(["GB"]);
    expect(avalonCountryChoices("reunion")[0]?.code).toBe("RE");
    expect(avalonCountryCodeOf("UK")).toBe("GB");
    // A new company still waiting on its country only takes the device's with a tap: saving just
    // an address saves the address and leaves it waiting.
    const waiting = { ...(profile as object), country: null, rev: 0 } as never;
    const fresh = avalonCompanyDraftOf(waiting, "IN", true);
    expect(fresh.country).toBe("");
    expect(
      avalonCompanyInput("org" as never, waiting, { ...fresh, address: "1 Invented Road" }),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 0, address: "1 Invented Road" } });
    const offer = avalonCompanyCountrySuggestion(fresh, "IN", true);
    expect(offer?.label).toBe("Use India?");
    // Settings reads the country by its name, and keeps a code no device can name.
    expect([avalonCountryName("GB"), avalonCountryName("QQ")]).toEqual(["United Kingdom", "QQ"]);
    // A country card closes with one line per answer, the country named as Settings names it.
    for (const [answered, line] of [
      [{ _tag: "chose", by: "Meera", country: "US" }, "Meera chose United States."],
      [
        { _tag: "not_now", by: "Rhea", round: 1 },
        "Rhea said not now. Avalon Flow asks again in 30 days.",
      ],
      [
        { _tag: "not_now", by: "Meera", round: 2 },
        "Meera said not now. Avalon Flow won't ask again; Settings, Company details has it.",
      ],
      [{ _tag: "set", country: "GB" }, "Set to United Kingdom in Settings."],
    ] as const)
      expect(avalonCountryAskLine(answered)).toBe(line);
    // The card offers what the company's records say, then the device's only where they allow it.
    for (const [fits, device, offered] of [
      [null, "US", "US"],
      [["IN"], "US", "IN"],
      [["US", "EC", "SV"], "SV", "SV"],
      [["US", "EC", "SV"], "IN", null],
      [["IN"], null, "IN"],
    ] as const)
      expect(avalonCountryCardRegion(fits, device)).toBe(offered);
    expect(avalonCompanyInput("org" as never, waiting, offer!.accept())).toEqual({
      ok: true,
      input: { orgId: "org", rev: 0, country: "IN" },
    });
    expect(avalonCompanyCountrySuggestion({ ...fresh, country: "GB" }, "IN", true)).toBeNull();
    expect(
      avalonCompanyCountrySuggestion(avalonCompanyDraftOf(unsaved, "IN"), "IN", false),
    ).toBeNull();
    // A legacy rev-0 profile that already has a stored country never adopts the device region.
    const legacy = { ...(unsaved as object), country: "IN" } as typeof profile;
    const legacyDraft = avalonCompanyDraftOf(legacy, "US", false);
    expect(legacyDraft.country).toBe("India");
    expect(
      avalonCompanyInput("org" as never, legacy, { ...legacyDraft, legalName: "Firm" }),
    ).toEqual({
      ok: true,
      input: { orgId: "org", rev: 0, legalName: "Firm" },
    });
    // Fields hidden for the form's current country are dropped rather than sent or blocking Save.
    const de = { ...(profile as object), country: "DE", rev: 5 } as typeof profile;
    expect(
      avalonCompanyInput("org" as never, de, {
        ...avalonCompanyDraftOf(de),
        bankCode: "02",
        secondTaxName: "QST",
      }),
    ).toEqual({ ok: true, input: null });
  });

  it("reads on the phone as one screen: the country in words, the company's own tax", () => {
    const glance = (company: unknown) =>
      avalonCompanyGlance(company as never).map((section) => ({
        title: section.title,
        rows: section.rows.map((row) => `${row.label}: ${row.value}`),
      }));
    const india = { ...(profile as object), country: "IN", gstin: "29ABCDE1234F1Z5" };
    expect(glance(india)).toEqual([
      {
        title: "Company",
        rows: ["Legal name: Invented Studio Private Limited", "Registered address: Not set"],
      },
      {
        title: "Tax",
        rows: ["Country: India", "GSTIN: 29ABCDE1234F1Z5", "Place of supply: Not set"],
      },
      {
        title: "Bank",
        rows: [
          "Account name: Not set",
          "Account number: Not set",
          "IFSC: HDFC0001234",
          "Bank: Not set",
        ],
      },
    ]);
    const nz = {
      ...(profile as object),
      country: "NZ",
      tax: { name: "Invented levy", rate: "15", pricesInclude: null },
      bank: { ...(profile as { bank: object }).bank, accountNumber: "0212340123456700" },
    };
    const tax = glance(nz).find((section) => section.title === "Tax")?.rows;
    expect(tax).toEqual(["Country: New Zealand", "Tax charged: Invented levy at 15%"]);
    expect(JSON.stringify(glance(nz))).not.toMatch(/GST|IFSC/);
  });
  it("preserves hyphens in unrestricted tax numbers and accepts single decimal-comma tax rates", () => {
    const at = (country: string, extra: Record<string, unknown> = {}) =>
      ({
        ...(profile as object),
        country,
        taxNumber: null,
        tax: null,
        secondTax: null,
        ...extra,
      }) as never;

    // BR CNPJ and US EIN keep official hyphens (and unrelated edits do not rewrite them).
    const br = at("BR");
    expect(
      avalonCompanyInput("org" as never, br, {
        ...avalonCompanyDraftOf(br),
        taxNumber: "12.345.678/0001-95 ",
        taxName: "ISS",
        taxRate: "2,5",
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId: "org",
        rev: 4,
        taxNumber: "12.345.678/0001-95",
        tax: { name: "ISS", rate: "2.5", pricesInclude: null },
      },
    });
    const brSaved = at("BR", { taxNumber: "12.345.678/0001-95" });
    expect(
      avalonCompanyInput("org" as never, brSaved, {
        ...avalonCompanyDraftOf(brSaved),
        legalName: "Studio Ltda",
      }),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 4, legalName: "Studio Ltda" } });

    const us = at("US");
    expect(
      avalonCompanyInput("org" as never, us, {
        ...avalonCompanyDraftOf(us),
        taxNumber: "12-3456789",
      }),
    ).toEqual({ ok: true, input: { orgId: "org", rev: 4, taxNumber: "12-3456789" } });

    // Strict primary patterns (DE, JP) and bank codes still normalize compactly.
    const de = at("DE");
    expect(
      avalonCompanyInput("org" as never, de, {
        ...avalonCompanyDraftOf(de),
        taxNumber: "de 123-456-789",
        taxName: "VAT",
        taxRate: "19,5",
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId: "org",
        rev: 4,
        taxNumber: "DE123456789",
        tax: { name: "VAT", rate: "19.5", pricesInclude: null },
      },
    });

    // CA second tax keeps hyphens in secondTaxNumber and accepts comma decimals in secondTaxRate.
    const ca = at("CA");
    expect(
      avalonCompanyInput("org" as never, ca, {
        ...avalonCompanyDraftOf(ca),
        secondTaxName: "QST",
        secondTaxRate: "9,975",
        secondTaxNumber: "99-123",
      }),
    ).toEqual({
      ok: true,
      input: {
        orgId: "org",
        rev: 4,
        secondTax: { name: "QST", rate: "9.975", number: "99-123" },
      },
    });

    // Mixed or repeated decimal separators are rejected.
    for (const bad of ["1,2.3", "1.2,3", "1,2,3"]) {
      expect(
        avalonCompanyInput("org" as never, de, {
          ...avalonCompanyDraftOf(de),
          taxName: "VAT",
          taxRate: bad,
        }).ok,
        bad,
      ).toBe(false);
    }
  });
});
