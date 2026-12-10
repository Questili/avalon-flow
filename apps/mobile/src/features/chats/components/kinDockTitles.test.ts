import { mFallback, type M } from "gt-react-native";
import { describe, expect, it } from "vite-plus/test";

import { kinDockNativeTitles } from "./kinDockTitles";

// Stands in for the language on screen: every title that reaches it comes back marked.
const shown = ((message, values) => `«${mFallback(message, values)}»`) as M;

describe("kinDockNativeTitles", () => {
  it("names every place of the dock in the language on screen, so the native bar never falls back to English", () => {
    expect(kinDockNativeTitles(undefined, shown)).toEqual({
      threads: "«Chats»",
      tasks: "«Tasks»",
      money: "«Money»",
      clients: "«Clients»",
      docs: "«Files»",
    });
  });

  it("keeps the company's own names over the built-in ones", () => {
    const titles = kinDockNativeTitles({ clients: "Patients", "list:L-1": "Leads" }, shown);
    expect(titles.clients).toBe("Patients");
    expect(titles["list:L-1"]).toBe("Leads");
    expect(titles.tasks).toBe("«Tasks»");
  });
});
