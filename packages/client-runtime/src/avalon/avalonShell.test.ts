import type { AvalonShell } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { avalonSearchHint, avalonSearchPlaceholder } from "./avalonDocs.ts";
import {
  AVALON_SECTION_SWITCHES,
  avalonPickerNamed,
  avalonSectionHeldOffLine,
  avalonSectionName,
  avalonSectionNamed,
  avalonSectionNamedWords,
  avalonSectionNameProblem,
  avalonSectionListed,
  avalonSectionOf,
  avalonSectionOffLine,
  avalonSectionOn,
  avalonListCanBeSection,
  avalonListSectionOf,
  avalonShellChanged,
  avalonShellSwitched,
} from "./avalonShell.ts";
import { avalonListCanOpenToTeam } from "./avalonLists.ts";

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

  it("says why a section whose own switch is on reads as off", () => {
    expect(avalonSectionHeldOffLine(off("money"), "invoices")).toBe("Off because Money is off.");
    expect(avalonSectionHeldOffLine(off("clients", "money"), "invoices")).toBe(
      "Off because Money is off.",
    );
    expect(avalonSectionHeldOffLine(off("clients"), "invoices")).toBeNull();
    expect(avalonSectionHeldOffLine(off("clients"), "deals")).toBe("Off because Clients is off.");
    expect(avalonSectionHeldOffLine(defaults, "deals")).toBeNull();
    // Its own switch is off too: turning Money on would not bring it back.
    expect(avalonSectionHeldOffLine(off("money", "invoices"), "invoices")).toBeNull();
    // Named as the company names it.
    const named: AvalonShell = {
      rev: 7,
      sections: patients.sections.map((one) =>
        one.id === "clients" ? { ...one, on: false } : one,
      ),
    };
    expect(avalonSectionHeldOffLine(named, "deals")).toBe("Off because Patients is off.");
  });
});

describe("avalonSectionOffLine", () => {
  it.each([
    ["clients", off("clients", "invoices"), "Clients is turned off for this company."],
    ["money", off("money"), "Money is turned off for this company."],
    ["invoices", off("invoices"), "Invoices and quotes is turned off for this company."],
    // Held off by another section: the line names the one to turn on.
    ["invoices", off("money"), "Money is turned off for this company."],
    ["deals", off("clients"), "Clients is turned off for this company."],
  ] as const)("%s in %#", (id, shell, line) => {
    expect(avalonSectionOffLine(shell, id, true)).toBe(
      `${line} You can turn it on in Settings › Spaces.`,
    );
    expect(avalonSectionOffLine(shell, id, false)).toBe(
      `${line} An owner can turn it on in Settings › Spaces.`,
    );
  });

  it("says the company's own name, as the host's refusal does", () => {
    const named: AvalonShell = {
      rev: 8,
      sections: patients.sections.map((one) =>
        one.id === "clients" ? { ...one, on: false } : one,
      ),
    };
    expect(avalonSectionOffLine(named, "clients", false)).toBe(
      "Patients is turned off for this company. An owner can turn it on in Settings › Spaces.",
    );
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

  it("changes nothing with Avalon's name, or from a host older than sections", () => {
    expect(avalonSectionNamed(defaults, "Search clients")).toBe("Search clients");
    expect(avalonSectionNamed(undefined, "Search clients")).toBe("Search clients");
    const words = { title: "Clients", add: (name: string) => `Add ${name} as a client` };
    expect(avalonSectionNamedWords(defaults, words)).toBe(words);
    const named = avalonSectionNamedWords(patients, words);
    expect(named.title).toBe("Patients");
    expect(named.add("Acme")).toBe("Add Acme as a patient");
    // Built once per name.
    expect(avalonSectionNamedWords(patients, words)).toBe(named);
  });

  it("names a client picker's own words and never a record's", () => {
    const picker = {
      noun: "client" as const,
      label: "Client",
      placeholder: "No client",
      extra: { key: "none", title: "No client" },
      choices: [{ key: "C-1", title: "Client Partners Ltd" }],
    };
    const named = avalonPickerNamed(patients, picker);
    expect([named.label, named.placeholder, named.extra.title]).toEqual([
      "Patient",
      "No patient",
      "No patient",
    ]);
    expect(named.choices).toBe(picker.choices);
    expect(avalonPickerNamed(patients, { ...picker, noun: "project" as const }).label).toBe(
      "Client",
    );
  });

  it("searches only the sections that are on, in the company's words", () => {
    expect(avalonSearchPlaceholder(defaults)).toBe("Search tasks, clients, docs and money");
    expect(avalonSearchPlaceholder(patients)).toBe("Search tasks, patients, docs and money");
    expect(avalonSearchPlaceholder(off("clients", "invoices"))).toBe(
      "Search tasks, docs and money",
    );
    expect(avalonSearchPlaceholder(off("money"))).toBe("Search tasks, clients and docs");
    expect(avalonSearchHint({ all: false, money: true }, defaults).detail).toBe(
      "Tasks, clients, contacts, projects, docs and money you can see, by any words in them. Messages in your chats too.",
    );
    expect(avalonSearchHint({ all: true, money: true }, defaults).detail).toBe(
      "Tasks, clients, contacts, projects, docs, money, and the decisions your agents remember, by any words in them. Messages in your chats too.",
    );
  });

  it("names money only to someone who can open it", () => {
    expect(avalonSearchPlaceholder(defaults, false)).toBe("Search tasks, clients and docs");
    expect(avalonSearchHint({ all: false, money: true }, defaults, false).detail).toBe(
      "Tasks, clients, contacts, projects and docs you can see, by any words in them. Messages in your chats too.",
    );
  });
});

describe("avalonShellChanged renames Clients, and back", () => {
  it("sends the name and the singular with every section as held", () => {
    expect(
      avalonShellChanged(defaults, { id: "clients", name: " Patients ", noun: "patient" }).shell
        .sections[0],
    ).toEqual({ id: "clients", on: true, name: "Patients", noun: "patient" });
    // Use Avalon's name: the labels leave, the switch stays as it was.
    expect(avalonShellChanged(patients, { id: "clients", name: "", noun: "" })).toEqual({
      rev: 6,
      shell: { sections: defaults.sections },
    });
  });

  it("asks for the singular with the name, one line and 40 characters at most", () => {
    expect(avalonSectionNameProblem("Patients", "patient")).toBeNull();
    expect(avalonSectionNameProblem("", "")).toBeNull();
    expect(avalonSectionNameProblem("Patients", " ")).toBe(
      "Add the singular too, such as patient.",
    );
    expect(avalonSectionNameProblem("P".repeat(41), "patient")).toBe(
      "A name can be at most 40 characters.",
    );
    expect(avalonSectionNameProblem("Pati\nents", "patient")).toBe(
      "A name is one line of plain text.",
    );
  });
});

describe("avalonSectionOf", () => {
  it("places a built-in list or a record in its section, as the host's tables do", () => {
    expect(
      [
        { list: "projects" },
        { list: "quotes" },
        { list: "expenses" },
        { list: "work" },
        { key: "INV-12" },
        { key: "P-3" },
        { key: "EXP-1" },
        { key: "W-4" },
        { key: "constructor-1" },
      ].map(avalonSectionOf),
    ).toEqual(["clients", "invoices", "money", null, "invoices", "clients", "money", null, null]);
  });

  it("keeps a page's lists only while their section is on", () => {
    const lists = ["quotes", "expenses", "leads"];
    expect(lists.filter((list) => avalonSectionListed(off("money"), list))).toEqual(["leads"]);
    expect(lists.filter((list) => avalonSectionListed(off("invoices"), list))).toEqual([
      "expenses",
      "leads",
    ]);
    expect(lists.filter((list) => avalonSectionListed(defaults, list))).toEqual(lists);
  });
});

describe("avalonShellSwitched", () => {
  it("sends every section as held, at the read revision, with only the one switched", () => {
    expect(avalonShellSwitched(defaults, "deals", false)).toEqual({
      rev: 0,
      shell: { sections: dealsOff.sections },
    });
    expect(avalonShellSwitched(dealsOff, "deals", true)).toEqual({
      rev: 1,
      shell: { sections: defaults.sections },
    });
  });

  it("keeps a section's name and dock, and adds one the shell didn't name", () => {
    const named: AvalonShell = {
      rev: 4,
      sections: [{ id: "clients", on: true, name: "Patients" }],
    };
    expect(avalonShellSwitched(named, "deals", false).shell.sections).toEqual([
      { id: "clients", on: true, name: "Patients" },
      { id: "deals", on: false },
    ]);
  });
});

describe("avalonSectionOffLine", () => {
  it("says nothing while Prospects is on, and where to turn it on once off", () => {
    expect(avalonSectionName(defaults, "deals")).toBe("Prospects");
    expect(AVALON_SECTION_SWITCHES.deals.title).toBe("Prospects");
    expect(avalonSectionOffLine(defaults, "deals", true)).toBeNull();
    expect(avalonSectionOffLine(undefined, "deals", false)).toBeNull();
    expect(avalonSectionOffLine(dealsOff, "deals", true)).toBe(
      "Prospects is turned off for this company. You can turn it on in Settings › Spaces.",
    );
    expect(avalonSectionOffLine(dealsOff, "deals", false)).toBe(
      "Prospects is turned off for this company. An owner can turn it on in Settings › Spaces.",
    );
  });
});

describe("list section classification", () => {
  it("offers only a company's own live lists, as the host takes them", () => {
    const def = { list: "stock", name: "Stock", builtIn: false, archivedAt: null };
    expect(avalonListCanBeSection(def)).toBe(true);
    expect(avalonListCanBeSection({ ...def, archivedAt: "2026-11-20T00:00:00.000Z" })).toBe(false);
    expect(avalonListCanBeSection({ ...def, payments: true })).toBe(false);
    expect(avalonListCanBeSection({ ...def, list: "expenses" })).toBe(false);
    expect(avalonListCanBeSection({ ...def, list: "subscriptions" })).toBe(false);
    expect(avalonListCanBeSection({ ...def, list: "work", builtIn: true })).toBe(false);
  });

  it("places a directly linked list by its definition once the page has it, else by its id", () => {
    const defs = [{ list: "ledger", bankRegister: true as const }];
    expect([
      avalonListSectionOf("ledger", defs),
      avalonListSectionOf("ledger", []),
      avalonListSectionOf("bank_transactions", []),
    ]).toEqual(["money", null, "money"]);
  });

  it("knows the bank register by the host's mark, never by its name", () => {
    const custom = { builtIn: false, sensitive: false, archivedAt: null };
    const ordinary = { ...custom, list: "ordinary_ledger", name: "Bank transactions" };
    const adopted = {
      ...custom,
      list: "adopted_ledger",
      name: "Prior ledger",
      bankRegister: true as const,
    };
    expect(
      [ordinary, adopted].map((def) => [
        avalonListCanOpenToTeam(def),
        avalonListCanBeSection(def),
        avalonSectionOf(def),
        avalonSectionListed(off("money"), def),
      ]),
    ).toEqual([
      [true, true, null, true],
      [false, false, "money", false],
    ]);
  });
});
