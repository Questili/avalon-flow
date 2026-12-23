import type { KinShell } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { kinSectionNamed, kinSectionOn } from "./kinShell.ts";

const defaults: KinShell = {
  rev: 0,
  sections: [
    { id: "clients", on: true },
    { id: "deals", on: true },
    { id: "money", on: true },
    { id: "invoices", on: true },
    { id: "docs", on: true },
  ],
};
const dealsOff: KinShell = {
  rev: 1,
  sections: defaults.sections.map((one) => (one.id === "deals" ? { ...one, on: false } : one)),
};

describe("kinSectionOn", () => {
  it.each([
    ["an older host that sends no shell", undefined, true],
    ["a viewer the host hasn't answered yet", null, true],
    ["the default shell", defaults, true],
    ["a shell that doesn't name deals", { rev: 2, sections: [{ id: "money", on: false }] }, true],
    ["Deals switched off", dealsOff, false],
  ] as const)("deals for %s: %s", (_, shell, on) => {
    expect(kinSectionOn(shell, "deals")).toBe(on);
  });

  it("keeps every other section on while Deals is off", () => {
    expect(
      (["clients", "money", "invoices", "docs"] as const).map((id) => kinSectionOn(dealsOff, id)),
    ).toEqual([true, true, true, true]);
  });
});

const off = (...ids: ReadonlyArray<string>): KinShell => ({
  rev: 5,
  sections: defaults.sections.map((one) => (ids.includes(one.id) ? { ...one, on: false } : one)),
});
const patients: KinShell = {
  rev: 6,
  sections: defaults.sections.map((one) =>
    one.id === "clients" ? { ...one, name: "Patients", noun: "patient" } : one,
  ),
};

describe("kinSectionOn follows what each section needs, as the host's sectionOn", () => {
  it.each([
    // shell, clients, deals, money, invoices
    ["all on", defaults, [true, true, true, true]],
    ["Clients off: Deals goes with it, Invoices stays", off("clients"), [false, false, true, true]],
    ["Clients and Invoices off", off("clients", "invoices"), [false, false, true, false]],
    [
      "Money off: Invoices goes with it, though stored on",
      off("money"),
      [true, true, false, false],
    ],
    ["Invoices off alone", off("invoices"), [true, true, true, false]],
  ] as const)("%s", (_, shell, [clients, deals, money, invoices]) => {
    expect(
      (["clients", "deals", "money", "invoices"] as const).map((id) => kinSectionOn(shell, id)),
    ).toEqual([clients, deals, money, invoices]);
    expect(kinSectionOn(shell, "docs")).toBe(true);
  });
});

describe("kinSectionNamed", () => {
  it("says Kin's words about Clients in the company's name, capitals kept", () => {
    expect(kinSectionNamed(patients, "Clients")).toBe("Patients");
    expect(kinSectionNamed(patients, "Search clients")).toBe("Search patients");
    expect(kinSectionNamed(patients, "New client")).toBe("New patient");
    expect(kinSectionNamed(patients, "Client stays Kestrel")).toBe("Patient stays Kestrel");
    expect(kinSectionNamed(patients, "Add the client in Clients first.")).toBe(
      "Add the patient in Patients first.",
    );
    expect(kinSectionNamed(patients, "its client's contacts")).toBe("its patient's contacts");
    // Only whole words: a word that merely contains it is left alone.
    expect(kinSectionNamed(patients, "clientele")).toBe("clientele");
    // An acronym keeps its capitals in a sentence.
    const ngos: KinShell = {
      rev: 1,
      sections: [{ id: "clients", on: true, name: "NGOs", noun: "NGO" }],
    };
    expect(kinSectionNamed(ngos, "Search clients")).toBe("Search NGOs");
    expect(kinSectionNamed(ngos, "New client")).toBe("New NGO");
    // A singular stored as typed ("Patient") still reads lower case inside a sentence.
    const typed: KinShell = {
      rev: 2,
      sections: [{ id: "clients", on: true, name: "Patients", noun: "Patient" }],
    };
    expect(kinSectionNamed(typed, "Pick a client")).toBe("Pick a patient");
    expect(kinSectionNamed(typed, "Client")).toBe("Patient");
  });

  it.each([
    ["Client", "Patient", "From Patients", "Client"],
    ["Pick a client", "Pick a patient", "Pick who it is for", "Pick a client"],
    [
      "Bill a client instead",
      "Bill a patient instead",
      "Pick from Patients instead",
      "Bill a client instead",
    ],
    [
      "Use a client instead",
      "Use a patient instead",
      "Pick from Patients instead",
      "Use a client instead",
    ],
    ["No client", "No patient", "None", "No client"],
    ["Any client", "Any patient", "Any", "Any client"],
    [
      "Add the client in Clients first.",
      "Add the patient in Patients first.",
      "Add them in Patients first.",
      "Add the client in Clients first.",
    ],
  ])(
    "says %j with the company's singular, reworded without one, and as Kin's",
    (text, one, none, kins) => {
      const noSingular: KinShell = {
        rev: 3,
        sections: [{ id: "clients", on: true, name: "Patients" }],
      };
      expect(kinSectionNamed(patients, text)).toBe(one);
      expect(kinSectionNamed(noSingular, text)).toBe(none);
      expect(kinSectionNamed(defaults, text)).toBe(kins);
    },
  );
});
