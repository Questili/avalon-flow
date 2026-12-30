import type { AvalonShell } from "@t3tools/contracts/avalonShell";
import { describe, expect, it } from "vite-plus/test";

import { avalonSectionNamed, avalonSectionOn } from "./avalonShell.ts";

const defaults: AvalonShell = {
  rev: 0,
  sections: [
    { id: "clients", on: true },
    { id: "deals", on: true },
    { id: "money", on: true },
    { id: "invoices", on: true },
    { id: "docs", on: true },
  ],
};
const dealsOff: AvalonShell = {
  rev: 1,
  sections: defaults.sections.map((one) => (one.id === "deals" ? { ...one, on: false } : one)),
};

describe("avalonSectionOn", () => {
  it.each([
    ["an older host that sends no shell", undefined, true],
    ["a viewer the host hasn't answered yet", null, true],
    ["the default shell", defaults, true],
    ["a shell that doesn't name deals", { rev: 2, sections: [{ id: "money", on: false }] }, true],
    ["Deals switched off", dealsOff, false],
  ] as const)("deals for %s: %s", (_, shell, on) => {
    expect(avalonSectionOn(shell, "deals")).toBe(on);
  });

  it("keeps every other section on while Deals is off", () => {
    expect(
      (["clients", "money", "invoices", "docs"] as const).map((id) =>
        avalonSectionOn(dealsOff, id),
      ),
    ).toEqual([true, true, true, true]);
  });
});

const off = (...ids: ReadonlyArray<string>): AvalonShell => ({
  rev: 5,
  sections: defaults.sections.map((one) => (ids.includes(one.id) ? { ...one, on: false } : one)),
});
const patients: AvalonShell = {
  rev: 6,
  sections: defaults.sections.map((one) =>
    one.id === "clients" ? { ...one, name: "Patients", noun: "patient" } : one,
  ),
};

describe("avalonSectionOn follows what each section needs, as the host's sectionOn", () => {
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
      (["clients", "deals", "money", "invoices"] as const).map((id) => avalonSectionOn(shell, id)),
    ).toEqual([clients, deals, money, invoices]);
    expect(avalonSectionOn(shell, "docs")).toBe(true);
  });
});

describe("avalonSectionNamed", () => {
  it("says Avalon's words about Clients in the company's name, capitals kept", () => {
    expect(avalonSectionNamed(patients, "Clients")).toBe("Patients");
    expect(avalonSectionNamed(patients, "Search clients")).toBe("Search patients");
    expect(avalonSectionNamed(patients, "New client")).toBe("New patient");
    expect(avalonSectionNamed(patients, "Client stays Kestrel")).toBe("Patient stays Kestrel");
    expect(avalonSectionNamed(patients, "Add the client in Clients first.")).toBe(
      "Add the patient in Patients first.",
    );
    expect(avalonSectionNamed(patients, "its client's contacts")).toBe("its patient's contacts");
    // Only whole words: a word that merely contains it is left alone.
    expect(avalonSectionNamed(patients, "clientele")).toBe("clientele");
    // An acronym keeps its capitals in a sentence.
    const ngos: AvalonShell = {
      rev: 1,
      sections: [{ id: "clients", on: true, name: "NGOs", noun: "NGO" }],
    };
    expect(avalonSectionNamed(ngos, "Search clients")).toBe("Search NGOs");
    expect(avalonSectionNamed(ngos, "New client")).toBe("New NGO");
    // A singular stored as typed ("Patient") still reads lower case inside a sentence.
    const typed: AvalonShell = {
      rev: 2,
      sections: [{ id: "clients", on: true, name: "Patients", noun: "Patient" }],
    };
    expect(avalonSectionNamed(typed, "Pick a client")).toBe("Pick a patient");
    expect(avalonSectionNamed(typed, "Client")).toBe("Patient");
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
    "says %j with the company's singular, reworded without one, and as Avalon's",
    (text, one, none, kins) => {
      const noSingular: AvalonShell = {
        rev: 3,
        sections: [{ id: "clients", on: true, name: "Patients" }],
      };
      expect(avalonSectionNamed(patients, text)).toBe(one);
      expect(avalonSectionNamed(noSingular, text)).toBe(none);
      expect(avalonSectionNamed(defaults, text)).toBe(kins);
    },
  );
});
